import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RESUME, testApp } from './helpers';

let ctx: Awaited<ReturnType<typeof testApp>>;
beforeAll(async () => void (ctx = await testApp()));
afterAll(() => ctx.app.close());

async function upload() {
  const res = await ctx.app.inject({ method: 'POST', url: '/resumes', payload: { text: RESUME } });
  const cookie = res.cookies[0]!;
  return { res, cookies: { [cookie.name]: cookie.value } };
}

describe('resume routes', () => {
  it('creates a guest, parses the resume and returns it to its owner only', async () => {
    const { res, cookies } = await upload();
    expect(res.statusCode).toBe(201);
    expect(res.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    const url = `/resumes/${res.json().id}`;
    expect((await ctx.app.inject({ url, cookies })).statusCode).toBe(200);
    expect((await ctx.app.inject({ url })).statusCode).toBe(401);
    expect((await ctx.app.inject({ url, cookies: (await upload()).cookies })).statusCode).toBe(404);
  });

  it('saves edits and rejects malformed profiles', async () => {
    const { res, cookies } = await upload();
    const { id, profile } = res.json();
    const put = (payload: object) => ctx.app.inject({ method: 'PUT', url: `/resumes/${id}/profile`, cookies, payload });
    expect((await put({ ...profile, name: 'Asha R.' })).json().profile.name).toBe('Asha R.');
    const bad = await put({ ...profile, skills: 'Go' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('returns a helpful error for text that is too short', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/resumes', payload: { text: 'hi' } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('RESUME_TOO_SHORT');
  });
});
