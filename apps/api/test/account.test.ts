import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { signedInResume, testApp } from './helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => void (ctx = await testApp()));
afterAll(() => ctx.app.close());

type Cookies = Record<string, string>;
const send = (method: 'POST' | 'DELETE' | 'GET', url: string, cookies: Cookies = {}, payload?: object) =>
  ctx.app.inject({ method, url, cookies, ...(payload && { payload }) });
const jar = (res: Awaited<ReturnType<typeof send>>): Cookies => Object.fromEntries(res.cookies.map((c) => [c.name, c.value]));
const creds = () => ({ email: `${randomUUID()}@example.com`, password: 'correct horse battery' });

describe('accounts', () => {
  it('keeps a guest’s work when they register, and after signing in elsewhere', async () => {
    const { resume, cookies } = await signedInResume(ctx.app);
    const who = creds();
    expect((await send('POST', '/auth/register', cookies, who)).json()).toEqual({ email: who.email, verified: false });
    const row = await ctx.db.user.findUniqueOrThrow({ where: { email: who.email } });
    expect(row.passwordHash).not.toContain(who.password);

    const elsewhere = await send('POST', '/auth/login', {}, { ...who, email: who.email.toUpperCase() });
    expect((await send('GET', `/resumes/${resume.id}`, jar(elsewhere))).statusCode).toBe(200);
  });

  it('merges guest work into the account on sign-in, and removes the guest', async () => {
    const who = creds();
    await send('POST', '/auth/register', {}, who);
    const guest = await signedInResume(ctx.app);
    const signedIn = jar(await send('POST', '/auth/login', guest.cookies, who));
    expect((await send('GET', '/resumes', signedIn)).json()).toMatchObject([{ id: guest.resume.id }]);
    expect((await send('GET', '/resumes', guest.cookies)).json()).toEqual([]);
  });

  it('never moves one account’s resumes into another', async () => {
    const first = await signedInResume(ctx.app);
    await send('POST', '/auth/register', first.cookies, creds());
    const other = creds();
    await send('POST', '/auth/register', {}, other);
    const signedIn = jar(await send('POST', '/auth/login', first.cookies, other));
    expect((await send('GET', '/resumes', signedIn)).json()).toEqual([]);
    expect((await send('GET', '/resumes', first.cookies)).json()).toHaveLength(1);
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const who = creds();
    await send('POST', '/auth/register', {}, who);
    const wrong = await send('POST', '/auth/login', {}, { ...who, password: 'not the password' });
    const unknown = await send('POST', '/auth/login', {}, creds());
    expect([wrong.statusCode, wrong.body]).toEqual([401, unknown.body]);
    expect((await send('POST', '/auth/register', {}, who)).json().error.code).toBe('EMAIL_TAKEN');
  });

  it('limits password guesses per email', async () => {
    const who = creds();
    const tries = await Promise.all(Array.from({ length: 11 }, () => send('POST', '/auth/login', {}, who)));
    expect(tries.filter((r) => r.statusCode === 429)).toHaveLength(1);
  });

  it('limits sign-in attempts from one address, whichever emails it tries', async () => {
    const attempt = (remoteAddress: string) =>
      ctx.app.inject({ method: 'POST', url: '/auth/login', payload: creds(), remoteAddress });
    const tries = await Promise.all(Array.from({ length: 31 }, () => attempt('203.0.113.7')));
    expect(tries.filter((r) => r.statusCode === 429)).toHaveLength(1);
    expect((await attempt('203.0.113.8')).statusCode).toBe(401);
  });

  it('reads the visitor’s address from the proxy only when told to trust one', async () => {
    const tries = async (TRUST_PROXY: string) => {
      const { app } = await testApp({ config: loadConfig({ DATABASE_URL: 'unused', NODE_ENV: 'test', TRUST_PROXY }) });
      const codes = await Promise.all(
        Array.from({ length: 31 }, (_, i) =>
          app.inject({ method: 'POST', url: '/auth/login', payload: creds(), headers: { 'x-forwarded-for': `198.51.100.${i}` } }),
        ),
      );
      await app.close();
      return codes.filter((r) => r.statusCode === 429).length;
    };
    expect([await tries(''), await tries('loopback')]).toEqual([1, 0]);
  });

  it('deletes everything, but only with the right password', async () => {
    const { resume, cookies } = await signedInResume(ctx.app);
    const who = creds();
    await send('POST', '/auth/register', cookies, who);
    expect((await send('DELETE', '/me', cookies, { password: 'nope' })).statusCode).toBe(403);
    expect((await send('DELETE', '/me', cookies, { password: who.password })).statusCode).toBe(204);
    expect(await ctx.db.resume.findUnique({ where: { id: resume.id } })).toBeNull();
  });

  it('lets only the owner delete a resume', async () => {
    const mine = await signedInResume(ctx.app);
    const other = await signedInResume(ctx.app);
    expect((await send('DELETE', `/resumes/${mine.resume.id}`, other.cookies)).statusCode).toBe(404);
    expect((await send('DELETE', `/resumes/${mine.resume.id}`, mine.cookies)).statusCode).toBe(204);
  });
});
