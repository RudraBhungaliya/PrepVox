import type { PrismaClient } from '@prepvox/db';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';
import { AppError } from './errors';

const COOKIE = 'prepvox_uid';
const ONE_YEAR = 60 * 60 * 24 * 365;

/** Guest accounts: a signed cookie identifies the user, so no sign-up is needed to practise. */
export function currentUserId(request: FastifyRequest): string | null {
  const raw = request.cookies[COOKIE];
  if (!raw) return null;
  const { valid, value } = request.unsignCookie(raw);
  return valid && z.uuid().safeParse(value).success ? value : null;
}

export function requireUserId(request: FastifyRequest): string {
  const id = currentUserId(request);
  if (!id) throw new AppError(401, 'NO_SESSION', 'Upload a resume to get started.');
  return id;
}

export async function ensureUser(
  db: PrismaClient,
  config: Config,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<string> {
  const existing = currentUserId(request);
  if (existing && (await db.user.findUnique({ where: { id: existing }, select: { id: true } }))) {
    return existing;
  }
  const { id } = await db.user.create({ data: {} });
  signIn(config, reply, id);
  return id;
}

export function signIn(config: Config, reply: FastifyReply, id: string): void {
  reply.setCookie(COOKIE, id, {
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
