import { randomUUID } from 'node:crypto';
import type { ServerMessage } from '@prepvox/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReportService } from '../src/evaluation/evaluate';
import { createRedisStore, type LiveStore } from '../src/interview/store';
import { signedInResume, testApp } from './helpers';

const url = process.env.TEST_REDIS_URL;

/** Two API instances sharing a database and Redis, as behind a load balancer. */
describe.skipIf(!url)('two instances', () => {
  let stores: LiveStore[];
  let apps: Awaited<ReturnType<typeof testApp>>[];
  beforeAll(async () => {
    stores = [0, 1].map(() => createRedisStore(url!, () => {}));
    await vi.waitFor(() => expect(stores.map((s) => s.redis!.status)).toEqual(['ready', 'ready']));
    apps = [await testApp({ store: stores[0]! }), await testApp({ store: stores[1]! })];
  });
  afterAll(async () => {
    await Promise.all(apps.map((a) => a.app.close()));
    await Promise.all(stores.map((s) => s.close()));
  });

  it('hands an open interview from one to the other', async () => {
    const [a, b] = [apps[0]!.app, apps[1]!.app];
    const { resume, cookies } = await signedInResume(a);
    const post = async (path: string, payload = {}) => (await a.inject({ method: 'POST', url: path, cookies, payload })).json();
    const blueprint = await post(`/resumes/${resume.id}/blueprints`, { targetRole: 'Engineer', roundType: 'MIXED', difficulty: 'MID', durationMin: 10 });
    const session = await post(`/blueprints/${blueprint.id}/sessions`);
    const open = async (app: typeof a) => {
      const seen: ServerMessage[] = [];
      const { ticket } = await post(`/sessions/${session.id}/ticket`);
      const socket = await app.injectWS(`/live?ticket=${ticket}`, {}, { onInit: (ws) => ws.on('message', (raw: Buffer) => seen.push(JSON.parse(raw.toString()))) });
      return { socket, seen };
    };
    const first = await open(a);
    await vi.waitFor(() => expect(first.seen.some((m) => m.type === 'turn')).toBe(true));
    const second = await open(b);
    await vi.waitFor(() => expect(first.seen.at(-1)).toMatchObject({ type: 'error', recoverable: false }));
    await vi.waitFor(() => expect(second.seen.find((m) => m.type === 'ready')).toMatchObject({ transcript: { length: 1 } }));
    expect(second.seen.some((m) => m.type === 'error')).toBe(false);
  });

  it('counts sign-in attempts together', async () => {
    const email = `${randomUUID()}@example.com`;
    const tries = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        apps[i % 2]!.app.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'nope' }, remoteAddress: `2001:db8::${randomUUID().slice(0, 4)}` }),
      ),
    );
    expect(tries.filter((r) => r.statusCode === 429)).toHaveLength(2);
  });

  it('lets one of them write a report', async () => {
    const name = randomUUID();
    expect([await stores[0]!.lock(name, 5), await stores[1]!.lock(name, 5)]).toEqual([true, false]);
    await stores[1]!.unlock(name);
    expect(await stores[1]!.lock(name, 5)).toBe(false);
    await stores[0]!.unlock(name);
    expect(await stores[1]!.lock(name, 5)).toBe(true);
    await stores[1]!.unlock(name);
  });

  it('keeps serving when Redis is gone', async () => {
    const store = createRedisStore('redis://127.0.0.1:1', () => {});
    const { app, db } = await testApp({ store });
    expect((await app.inject({ url: '/capabilities' })).statusCode).toBe(200);
    expect(await store.lock('x', 5)).toBe(true);
    const reports = new ReportService(db, null, app.log, store);
    await reports.drain();
    await app.close();
    await store.close();
  });
});
