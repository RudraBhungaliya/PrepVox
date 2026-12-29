import { createHmac, timingSafeEqual } from 'node:crypto';

const TTL_MS = 60_000;

/** Short-lived ticket that lets the browser open the live socket for one session. */
export function mintTicket(sessionId: string, secret: string, now = Date.now()): string {
  const payload = `${sessionId}.${now + TTL_MS}`;
  return `${payload}.${sign(payload, secret)}`;
}

export function verifyTicket(ticket: string, secret: string, now = Date.now()): string | null {
  const [sessionId, expires, signature] = ticket.split('.');
  if (!sessionId || !expires || !signature) return null;
  const expected = Buffer.from(sign(`${sessionId}.${expires}`, secret));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Number(expires) > now ? sessionId : null;
}

const sign = (payload: string, secret: string) =>
  createHmac('sha256', secret).update(`live-ticket:${payload}`).digest('base64url');
