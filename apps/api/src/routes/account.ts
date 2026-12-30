import { Prisma } from '@prepvox/db';
import { Credentials, type Me } from '@prepvox/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app';
import { currentUserId, ensureUser, requireUserId, signIn, signOut } from '../auth';
import { AppError, tooMany } from '../errors';
import { hashPassword, verifyPassword } from '../password';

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

export async function accountRoutes(app: FastifyInstance, { db, config }: Deps) {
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
    signIn(config, reply, user.id);
    return { email };
  });

  app.post('/auth/logout', async (_request, reply) => {
    signOut(reply);
    return reply.code(204).send();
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
