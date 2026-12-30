import { createHmac, timingSafeEqual } from 'node:crypto';

export const RESET_TTL_MIN = 30;

type Account = { id: string; authVersion: number; passwordHash: string | null };

/**
 * A signed link to choose a new password. The signature covers the current password and version,
 * so using it once, or changing the password another way, makes it worthless. Nothing is stored.
 */
export function mintResetToken(user: Account, secret: string, now = Date.now()): string {
  const expires = now + RESET_TTL_MIN * 60_000;
  return `${user.id}.${expires}.${sign(user, expires, secret)}`;
}

/** The account a token claims to be for. Not proof of anything until `isResetTokenValid`. */
export const resetTokenUserId = (token: string): string => token.split('.')[0] ?? '';

export function isResetTokenValid(token: string, user: Account, secret: string, now = Date.now()): boolean {
  const [id, expires, signature = ''] = token.split('.');
  const expected = Buffer.from(sign(user, Number(expires), secret));
  const given = Buffer.from(signature);
  return id === user.id && expected.length === given.length && timingSafeEqual(expected, given) && Number(expires) > now;
}

const sign = ({ id, authVersion, passwordHash }: Account, expires: number, secret: string) =>
  createHmac('sha256', secret).update(`password-reset:${id}.${expires}.${authVersion}.${passwordHash}`).digest('base64url');
