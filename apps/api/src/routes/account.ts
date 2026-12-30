import { Prisma } from '@prepvox/db';
import { Credentials, NewPassword, PasswordReset, type Me } from '@prepvox/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { currentUserId, ensureUser, requireUserId, signIn, signOut } from '../auth';
import { AppError, tooMany } from '../errors';
import { hashPassword, verifyPassword } from '../password';
import { RESET_TTL_MIN, isResetTokenValid, mintResetToken, resetTokenUserId } from '../reset-token';

const emailOf = (request: FastifyRequest) =>
  z.object({ email: z.string() }).safeParse(request.body).data?.email.trim().toLowerCase();

/** Counts attempts per email, so changing cookies does not buy more guesses. */
const GUESSABLE = {
  rateLimit: {
    max: 10,
    timeWindow: '1 minute',
    keyGenerator: (request: FastifyRequest) => `auth:${emailOf(request) ?? currentUserId(request) ?? request.ip}`,
  },
};

/** Few enough that nobody's inbox can be flooded. */
const RESETS = {
  rateLimit: { ...GUESSABLE.rateLimit, max: 3, timeWindow: '15 minutes', keyGenerator: (request: FastifyRequest) => `reset:${emailOf(request) ?? request.ip}` },
};

export async function accountRoutes(app: FastifyInstance, { db, config, mailer }: Deps) {
  /** Also counts attempts per address, so trying many emails does not buy more guesses. */
  const checkAddress = app.createRateLimit({ max: 30, timeWindow: '1 minute', keyGenerator: (request) => `auth-ip:${request.ip}` });
  const limitAddress = async (request: FastifyRequest) => {
    const result = await checkAddress(request);
    if (!result.isAllowed && result.isExceeded) throw tooMany();
  };
  app.get('/me', async (request): Promise<Me> => {
    const id = currentUserId(request);
    const user = id ? await db.user.findUnique({ where: { id }, select: { email: true } }) : null;
    return { email: user?.email ?? null };
  });

  /** Turns the current guest into an account, keeping everything they have done. */
  app.post('/auth/register', { config: GUESSABLE, preHandler: limitAddress }, async (request, reply): Promise<Me> => {
    const { email, password } = Credentials.parse(request.body);
    const taken = () => new AppError(409, 'EMAIL_TAKEN', 'There is already an account with that email. Sign in instead.');
    // Checked first so a failed attempt does not leave an empty guest behind.
    if (await db.user.findUnique({ where: { email }, select: { id: true } })) throw taken();
    const passwordHash = await hashPassword(password);
    const id = await ensureUser(db, config, request, reply);
    try {
      const { count } = await db.user.updateMany({ where: { id, email: null }, data: { email, passwordHash } });
      if (!count) throw new AppError(409, 'SIGNED_IN', 'You already have an account. Sign out first to create another.');
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw taken();
      }
      throw error;
    }
    return { email };
  });

  /** Signs in, bringing along anything done as a guest in this browser. */
  app.post('/auth/login', { config: GUESSABLE, preHandler: limitAddress }, async (request, reply): Promise<Me> => {
    const { email, password } = z.object({ email: Credentials.shape.email, password: z.string().max(200) }).parse(request.body);
    const user = await db.user.findUnique({ where: { email } });
    if (!(await verifyPassword(password, user?.passwordHash)) || !user) {
      throw new AppError(401, 'WRONG_CREDENTIALS', 'That email and password do not match an account.');
    }
    const guestId = currentUserId(request);
    if (guestId && guestId !== user.id) {
      await db.$transaction([
        db.resume.updateMany({ where: { userId: guestId, user: { email: null } }, data: { userId: user.id } }),
        db.user.deleteMany({ where: { id: guestId, email: null } }),
      ]);
    }
    signIn(config, reply, user);
    return { email };
  });

  app.post('/auth/logout', async (request, reply) => {
    const { everywhere } = z.object({ everywhere: z.boolean().default(false) }).parse(request.body ?? {});
    if (everywhere) await db.user.updateMany({ where: { id: requireUserId(request) }, data: { authVersion: { increment: 1 } } });
    signOut(reply);
    return reply.code(204).send();
  });

  /** Sets the password and signs out every other browser. False if the account changed in the meantime. */
  async function setPassword(user: { id: string; authVersion: number }, password: string, reply: FastifyReply): Promise<boolean> {
    const authVersion = user.authVersion + 1;
    const { count } = await db.user.updateMany({
      where: { id: user.id, authVersion: user.authVersion },
      data: { passwordHash: await hashPassword(password), authVersion },
    });
    if (count) signIn(config, reply, { id: user.id, authVersion });
    return count === 1;
  }

  app.post('/auth/password', { config: GUESSABLE }, async (request, reply) => {
    const { current, password } = NewPassword.parse(request.body);
    const user = await db.user.findUnique({ where: { id: requireUserId(request) } });
    if (!user?.passwordHash) throw new AppError(409, 'NO_ACCOUNT', 'Create an account first.');
    if (!(await verifyPassword(current, user.passwordHash))) {
      throw new AppError(403, 'WRONG_PASSWORD', 'Your current password is not right, so nothing was changed.');
    }
    if (!(await setPassword(user, password, reply))) throw new AppError(409, 'CHANGED', 'Your account changed just now. Try again.');
    return reply.code(204).send();
  });

  /** Always gives the same answer, straight away, so it does not reveal which emails have accounts. */
  app.post('/auth/forgot', { config: RESETS, preHandler: limitAddress }, async (request, reply) => {
    const { email } = z.object({ email: Credentials.shape.email }).parse(request.body);
    if (!mailer) throw new AppError(404, 'MAIL_NOT_CONFIGURED', 'Password reset is not available on this server.');
    const send = async () => {
      const user = await db.user.findUnique({ where: { email } });
      if (!user?.passwordHash) return;
      // The part after # is never sent to a server, so the token stays out of logs.
      const link = `${config.WEB_ORIGIN}/reset#${mintResetToken(user, config.SESSION_SECRET)}`;
      await mailer.send({
        to: email,
        subject: 'Choose a new PrepVox password',
        text: `Open this link to choose a new password. It works once, for ${RESET_TTL_MIN} minutes:\n\n${link}\n\nIf you did not ask for this, you can ignore it. Your password has not changed.\n`,
      });
    };
    void send().catch((err: unknown) => request.log.error({ err }, 'could not send a password reset email'));
    return reply.code(204).send();
  });

  app.post('/auth/reset', { preHandler: limitAddress }, async (request, reply): Promise<Me> => {
    const { token, password } = PasswordReset.parse(request.body);
    const id = z.uuid().safeParse(resetTokenUserId(token)).data;
    const user = id ? await db.user.findUnique({ where: { id } }) : null;
    if (!user || !isResetTokenValid(token, user, config.SESSION_SECRET) || !(await setPassword(user, password, reply))) {
      throw new AppError(400, 'BAD_RESET_LINK', 'This link has expired or was already used. Ask for a new one.');
    }
    return { email: user.email };
  });

  /** Everything stored about the user, for them to keep. */
  app.get('/me/export', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const user = await db.user.findUniqueOrThrow({
      where: { id: requireUserId(request) },
      select: {
        email: true,
        name: true,
        createdAt: true,
        resumes: {
          orderBy: { createdAt: 'asc' },
          include: {
            blueprints: {
              orderBy: { createdAt: 'asc' },
              include: { sessions: { orderBy: { createdAt: 'asc' }, include: { turns: { orderBy: { timestampMs: 'asc' } }, report: true } } },
            },
          },
        },
      },
    });
    reply.header('content-disposition', `attachment; filename="prepvox-data-${new Date().toISOString().slice(0, 10)}.json"`);
    return { exportedAt: new Date().toISOString(), ...user };
  });

  /** Deletes the user and everything they uploaded or recorded. */
  app.delete('/me', { config: GUESSABLE }, async (request, reply) => {
    const { password = '' } = z.object({ password: z.string().max(200).optional() }).parse(request.body ?? {});
    const id = requireUserId(request);
    const user = await db.user.findUnique({ where: { id } });
    if (user?.passwordHash && !(await verifyPassword(password, user.passwordHash))) {
      throw new AppError(403, 'WRONG_PASSWORD', 'That password is not right, so nothing was deleted.');
    }
    await db.user.deleteMany({ where: { id } });
    signOut(reply);
    return reply.code(204).send();
  });
}
