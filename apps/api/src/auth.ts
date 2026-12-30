import type { PrismaClient } from '@prepvox/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';
import { AppError } from './errors';

const COOKIE = 'prepvox_uid';
const ONE_YEAR = 60 * 60 * 24 * 365;

declare module 'fastify' {
  interface FastifyRequest {
    /** Set for every request from a cookie that is signed, current and belongs to someone. */
    userId: string | null;
  }
}

/**
 * Guest accounts: a signed cookie identifies the user, so no sign-up is needed to practise.
 * It holds `id.authVersion`. Cookies from before versions hold only the id, which counts as version 0.
 */
export function identifyUsers(app: FastifyInstance, db: PrismaClient): void {
  app.decorateRequest('userId', null);
  app.addHook('onRequest', async (request) => {
    const raw = request.cookies[COOKIE];
    if (!raw) return;
    const { valid, value } = request.unsignCookie(raw);
    const [id, version = '0'] = (valid && value ? value : '').split('.');
    if (!z.uuid().safeParse(id).success) return;
    const user = await db.user.findUnique({ where: { id }, select: { authVersion: true } });
    if (user && String(user.authVersion) === version) request.userId = id!;
  });
}

export const currentUserId = (request: FastifyRequest): string | null => request.userId;

export function requireUserId(request: FastifyRequest): string {
  if (!request.userId) throw new AppError(401, 'NO_SESSION', 'Upload a resume to get started, or sign in to your account.');
  return request.userId;
}

export async function ensureUser(
  db: PrismaClient,
  config: Config,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<string> {
  if (request.userId) return request.userId;
  const user = await db.user.create({ data: {} });
  signIn(config, reply, user);
  return user.id;
}

export function signIn(config: Config, reply: FastifyReply, user: { id: string; authVersion: number }): void {
  reply.setCookie(COOKIE, `${user.id}.${user.authVersion}`, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.COOKIE_SECURE,
    signed: true,
    maxAge: ONE_YEAR,
  });
}

export function signOut(reply: FastifyReply): void {
  reply.clearCookie(COOKIE, { path: '/' });
}
