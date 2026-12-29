import type { TranscriptTurn } from '@prepvox/shared';
import { Redis } from 'ioredis';

/** Transcript cache for live sessions. Postgres stays the source of truth, so a miss is harmless. */
export interface LiveStore {
  get(sessionId: string): Promise<TranscriptTurn[] | null>;
  set(sessionId: string, turns: TranscriptTurn[]): Promise<void>;
  delete(sessionId: string): Promise<void>;
  close(): Promise<void>;
}

const TTL_SEC = 60 * 60 * 2;

export function createMemoryStore(): LiveStore {
  const entries = new Map<string, { turns: TranscriptTurn[]; expires: number }>();
  return {
    async get(id) {
      const entry = entries.get(id);
      return entry && entry.expires > Date.now() ? [...entry.turns] : null;
    },
    async set(id, turns) {
      for (const [key, entry] of entries) if (entry.expires <= Date.now()) entries.delete(key);
      entries.set(id, { turns: [...turns], expires: Date.now() + TTL_SEC * 1000 });
    },
    async delete(id) {
      entries.delete(id);
    },
    async close() {
      entries.clear();
    },
  };
}

export function createRedisStore(url: string, onError: (err: Error) => void): LiveStore {
  const redis = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', onError);
  const key = (id: string) => `prepvox:live:${id}`;
  // A Redis outage must not end an interview: treat failures as misses.
  const quietly = <T>(work: Promise<T>) => work.catch(() => null);
  return {
    async get(id) {
      const raw = await quietly(redis.get(key(id)));
      return raw ? (JSON.parse(raw) as TranscriptTurn[]) : null;
    },
    async set(id, turns) {
      // If the write fails, an older copy must not be read later.
      const saved = await quietly(redis.set(key(id), JSON.stringify(turns), 'EX', TTL_SEC));
      if (!saved) await quietly(redis.del(key(id)));
    },
    async delete(id) {
      await quietly(redis.del(key(id)));
    },
    async close() {
      redis.disconnect();
    },
  };
}
