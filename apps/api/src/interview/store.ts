import { randomUUID } from 'node:crypto';
import type { TranscriptTurn } from '@prepvox/shared';
import { Redis } from 'ioredis';

/** What instances of the API share: a transcript cache, locks, and word of who has an interview open. */
export interface LiveStore {
  /** Cached transcripts. Postgres stays the source of truth, so a miss is harmless. */
  get(sessionId: string): Promise<TranscriptTurn[] | null>;
  set(sessionId: string, turns: TranscriptTurn[]): Promise<void>;
  delete(sessionId: string): Promise<void>;
  /** False when another instance holds the lock. It frees itself after `ttlSec`, in case its holder dies. */
  lock(name: string, ttlSec: number): Promise<boolean>;
  unlock(name: string): Promise<void>;
  /** Tells the other instances that this one now has the connection. */
  claim(connection: string): Promise<void>;
  /** Called when another instance claims a connection. */
  onClaimed(listener: (connection: string) => void): void;
  /** Set when there is a Redis to count rate limits in. */
  redis: Redis | null;
  close(): Promise<void>;
}

const TTL_SEC = 60 * 60 * 2;
const CLAIMS = 'prepvox:claims';
/** Compares and deletes in one step, so a lock that expired and was taken by another instance is left alone. */
const UNLOCK = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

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
    // With one instance there is nobody to share with. Work in progress is tracked where it runs.
    lock: async () => true,
    async unlock() {},
    async claim() {},
    onClaimed() {},
    redis: null,
    async close() {
      entries.clear();
    },
  };
}

export function createRedisStore(url: string, onError: (err: Error) => void): LiveStore {
  const redis = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
  redis.on('error', onError);
  // A connection that listens for messages cannot be used for anything else.
  const subscriber = redis.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
  subscriber.on('error', onError);
  const instance = randomUUID();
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
    async lock(name, ttlSec) {
      // Without Redis, doing the work twice is better than not at all.
      const reply = await redis.set(`prepvox:lock:${name}`, instance, 'EX', ttlSec, 'NX').catch(() => 'OK');
      return reply === 'OK';
    },
    async unlock(name) {
      await quietly(redis.eval(UNLOCK, 1, `prepvox:lock:${name}`, instance));
    },
    async claim(connection) {
      await quietly(redis.publish(CLAIMS, `${instance} ${connection}`));
    },
    onClaimed(listener) {
      subscriber.on('message', (_channel, message) => {
        const [from, connection] = message.split(' ');
        if (from !== instance && connection) listener(connection);
      });
      subscriber.subscribe(CLAIMS).catch(onError);
    },
    redis,
    async close() {
      subscriber.disconnect();
      redis.disconnect();
    },
  };
}
