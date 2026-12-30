import { randomUUID } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createMailer } from '../src/mailer';
import { resetToken, verifyToken } from '../src/email-token';
import { signedInResume, testApp } from './helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
const sent: { to: string; text: string }[] = [];
beforeAll(async () => void (ctx = await testApp({ mailer: { send: async (m) => void sent.push(m) } })));
afterAll(() => ctx.app.close());

type Cookies = Record<string, string>;
const post = (url: string, payload: object, cookies: Cookies = {}) => ctx.app.inject({ method: 'POST', url, cookies, payload });
const jar = (res: Awaited<ReturnType<typeof post>>): Cookies => Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
const emailFor = async (cookies: Cookies) => (await ctx.app.inject({ url: '/me', cookies })).json().email;
const OLD = 'correct horse battery';
const NEW = 'staple gun sandwich';

async function account() {
  const email = `${randomUUID()}@example.com`;
  const here = jar(await post('/auth/register', { email, password: OLD }));
  const elsewhere = jar(await post('/auth/login', { email, password: OLD }));
  return { email, here, elsewhere };
}
async function resetLink(email: string) {
  await post('/auth/forgot', { email });
  const mail = await vi.waitFor(() => sent.find((m) => m.to === email && m.text.includes('/reset#')) ?? expect.fail('no email yet'));
  return mail.text.match(/\/reset#(\S+)/)![1]!;
}

describe('changing a password', () => {
  it('needs the current one, and signs out other browsers but not this one', async () => {
    const { email, here, elsewhere } = await account();
    expect((await post('/auth/password', { current: 'nope', password: NEW }, here)).statusCode).toBe(403);
    expect(await emailFor(elsewhere)).toBe(email);
    const changed = await post('/auth/password', { current: OLD, password: NEW }, here);
    expect(changed.statusCode).toBe(204);
    expect([await emailFor(jar(changed)), await emailFor(here), await emailFor(elsewhere)]).toEqual([email, null, null]);
    expect((await post('/auth/login', { email, password: OLD })).statusCode).toBe(401);
    expect((await post('/auth/login', { email, password: NEW })).statusCode).toBe(200);
  });

  it('can sign out everywhere without changing the password', async () => {
    const { here, elsewhere } = await account();
    await post('/auth/logout', { everywhere: true }, here);
    expect(await emailFor(elsewhere)).toBeNull();
  });
});

describe('resetting a password', () => {
  it('works once from the emailed link, and signs out everyone else', async () => {
    const { email, elsewhere } = await account();
    const token = await resetLink(email);
    expect((await post('/auth/reset', { token, password: 'short' })).statusCode).toBe(400);
    const reset = await post('/auth/reset', { token, password: NEW });
    expect(reset.json()).toEqual({ email, verified: true });
    expect([await emailFor(jar(reset)), await emailFor(elsewhere)]).toEqual([email, null]);
    expect((await post('/auth/reset', { token, password: OLD })).json().error.code).toBe('BAD_RESET_LINK');
    expect((await post('/auth/login', { email, password: NEW })).statusCode).toBe(200);
  });

  it('answers the same for an unknown email, and sends nothing', async () => {
    const { email } = await account();
    const unknown = `${randomUUID()}@example.com`;
    const answers = [await post('/auth/forgot', { email: unknown }), await post('/auth/forgot', { email })];
    expect(answers.map((r) => [r.statusCode, r.body])).toEqual([[204, ''], [204, '']]);
    await vi.waitFor(() => expect(sent.some((m) => m.to === email && m.text.includes('/reset#'))).toBe(true));
    expect(sent.some((m) => m.to === unknown)).toBe(false);
  });

  it('will not flood an inbox', async () => {
    const { email } = await account();
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await post('/auth/forgot', { email })).statusCode);
    expect(codes).toEqual([204, 204, 204, 429]);
  });

  it('refuses forged, borrowed and expired links', () => {
    const user = { id: randomUUID(), email: 'a@example.com', authVersion: 0, passwordHash: 'a.b' };
    const token = resetToken.mint(user, 'secret', 0);
    const minute = 60_000;
    expect(resetToken.isValid(token, user, 'secret', 29 * minute)).toBe(true);
    expect(resetToken.isValid(token, user, 'secret', 31 * minute)).toBe(false);
    expect(resetToken.isValid(token, user, 'other', 0)).toBe(false);
    expect(resetToken.isValid(token, { ...user, id: randomUUID() }, 'secret', 0)).toBe(false);
    expect(resetToken.isValid(token, { ...user, passwordHash: 'c.d' }, 'secret', 0)).toBe(false);
    const [id, expires, signature] = token.split('.');
    expect(resetToken.isValid(`${id}.${Number(expires) + 60 * minute}.${signature}`, user, 'secret', 31 * minute)).toBe(false);
  });

  it('says so when email is not set up', async () => {
    const { app } = await testApp();
    const res = await app.inject({ method: 'POST', url: '/auth/forgot', payload: { email: 'a@example.com' } });
    expect([res.statusCode, res.json().error.code]).toEqual([404, 'MAIL_NOT_CONFIGURED']);
    expect((await app.inject({ url: '/capabilities' })).json().email).toBe(false);
    await app.close();
  });

  it('delivers over SMTP', async () => {
    let received = '';
    const server = createServer((socket) => {
      let inBody = false;
      socket.write('220 test\r\n');
      socket.on('data', (chunk) => {
        received += chunk;
        if (inBody) {
          if (!received.endsWith('\r\n.\r\n')) return;
          inBody = false;
          return socket.write('250 queued\r\n');
        }
        inBody = /^DATA/m.test(String(chunk));
        socket.write(inBody ? '354 go\r\n' : '250 ok\r\n');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const mailer = createMailer({ SMTP_URL: `smtp://127.0.0.1:${port}`, MAIL_FROM: 'PrepVox <hello@example.com>' })!;
    await mailer.send({ to: 'asha@example.com', subject: 'Hello', text: 'A link' });
    expect(received).toContain('RCPT TO:<asha@example.com>');
    expect(received).toMatch(/From: PrepVox <hello@example.com>[^]*A link/);
    server.close();
  });
});

describe('confirming an email address', () => {
  it('works from the link sent at sign-up, in any browser', async () => {
    const { email, here } = await account();
    const mail = await vi.waitFor(() => sent.find((m) => m.to === email && m.text.includes('/verify#')) ?? expect.fail('no email yet'));
    const token = mail.text.match(/\/verify#(\S+)/)![1]!;
    const verified = async () => (await ctx.app.inject({ url: '/me', cookies: here })).json().verified;
    expect(await verified()).toBe(false);
    expect((await post('/auth/verify', { token: `${token}x` })).json().error.code).toBe('BAD_VERIFY_LINK');
    expect((await post('/auth/verify', { token })).json()).toEqual({ email, verified: true });
    expect(await verified()).toBe(true);
  });

  it('sends another link on request, but not to guests or the already confirmed', async () => {
    const { email, here } = await account();
    const links = () => sent.filter((m) => m.to === email && m.text.includes('/verify#')).length;
    await vi.waitFor(() => expect(links()).toBe(1));
    expect((await post('/auth/verify/resend', {}, here)).statusCode).toBe(204);
    await vi.waitFor(() => expect(links()).toBe(2));
    await ctx.db.user.update({ where: { email }, data: { verifiedAt: new Date() } });
    expect((await post('/auth/verify/resend', {}, here)).statusCode).toBe(409);
    expect((await post('/auth/verify/resend', {})).statusCode).toBe(401);
  });

  it('cannot use one kind of link as the other', () => {
    const user = { id: randomUUID(), email: 'a@example.com', authVersion: 0, passwordHash: 'a.b' };
    expect(resetToken.isValid(verifyToken.mint(user, 's'), user, 's')).toBe(false);
    expect(verifyToken.isValid(resetToken.mint(user, 's'), user, 's')).toBe(false);
    expect(verifyToken.isValid(verifyToken.mint(user, 's'), { ...user, email: 'b@example.com' }, 's')).toBe(false);
  });
});

describe('data export', () => {
  it('holds the user’s own work and no secrets', async () => {
    const mine = await signedInResume(ctx.app);
    const other = await signedInResume(ctx.app);
    const res = await ctx.app.inject({ url: '/me/export', cookies: mine.cookies });
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="prepvox-data-.+\.json"$/);
    expect(res.json()).toMatchObject({ resumes: [{ id: mine.resume.id, rawText: expect.stringContaining('Finlytics') }] });
    expect(res.body).not.toContain(other.resume.id);
    expect(res.body).not.toContain('passwordHash');
    expect((await ctx.app.inject({ url: '/me/export' })).statusCode).toBe(401);
  });
});

it('still accepts cookies issued before versions existed', async () => {
  const user = await ctx.db.user.create({ data: { email: `${randomUUID()}@example.com` } });
  expect(await emailFor({ prepvox_uid: ctx.app.signCookie(user.id) })).toBe(user.email);
});
