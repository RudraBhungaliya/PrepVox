import { createHmac, timingSafeEqual } from 'node:crypto';

export const RESET_TTL_MIN = 30;
const VERIFY_TTL_MIN = 24 * 60;

type Account = { id: string; email: string | null; authVersion: number; passwordHash: string | null };

/** Signed links to email. Nothing is stored: a link dies when what it was signed over changes. */
function emailToken(purpose: string, ttlMin: number, bindTo: (user: Account) => string) {
  const sign = (user: Account, expires: number, secret: string) =>
    createHmac('sha256', secret).update(`${purpose}:${user.id}.${expires}.${bindTo(user)}`).digest('base64url');
  return {
    mint(user: Account, secret: string, now = Date.now()): string {
      const expires = now + ttlMin * 60_000;
      return `${user.id}.${expires}.${sign(user, expires, secret)}`;
    },
    isValid(token: string, user: Account, secret: string, now = Date.now()): boolean {
      const [id, expires, signature = ''] = token.split('.');
      const expected = Buffer.from(sign(user, Number(expires), secret));
      const given = Buffer.from(signature);
      return id === user.id && expected.length === given.length && timingSafeEqual(expected, given) && Number(expires) > now;
    },
  };
}

/** Covers the current password and version, so it works once and not after any other password change. */
export const resetToken = emailToken('password-reset', RESET_TTL_MIN, (u) => `${u.authVersion}.${u.passwordHash}`);
/** Proves someone can read mail sent to this address. */
export const verifyToken = emailToken('verify-email', VERIFY_TTL_MIN, (u) => String(u.email));

/** The account a token claims to be for. Not proof of anything until it is checked. */
export const tokenUserId = (token: string): string => token.split('.')[0] ?? '';
