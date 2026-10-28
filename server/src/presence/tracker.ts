import type { RedisClientType } from 'redis';

export interface PresenceTrackerOptions {
  /** The start of all keys, so that other apps and tests can share the Redis server. */
  prefix: string;
  /** A connection that is not refreshed in this time does not count any more. */
  socketTtlMs: number;
  now?: () => number;
}

export interface Connection {
  userId: string;
  socketId: string;
}

/**
 * Records the open connections of each user in Redis, so that all server instances see the same presence.
 * Each user has a sorted set: the members are socket ids and the scores are expiry times. An expiry time
 * removes the connections of a server that stopped without a clean disconnect.
 */
export function createPresenceTracker(redis: RedisClientType, options: PresenceTrackerOptions) {
  const { prefix, socketTtlMs } = options;
  const now = options.now ?? Date.now;
  const key = (userId: string) => `${prefix}presence:${userId}`;

  return {
    /**
     * Records a new connection.
     * @returns True when it is the only connection of the user, so the user just came online.
     */
    async connect(userId: string, socketId: string): Promise<boolean> {
      const time = now();
      const [, before] = await redis
        .multi()
        .zRemRangeByScore(key(userId), '-inf', time)
        .zCard(key(userId))
        .zAdd(key(userId), { score: time + socketTtlMs, value: socketId })
        .pExpire(key(userId), socketTtlMs)
        .exec();
      return Number(before) === 0;
    },

    /**
     * Removes a connection.
     * @returns True when the user has no other connection, so the user went offline.
     */
    async disconnect(userId: string, socketId: string): Promise<boolean> {
      const time = now();
      const [, , remaining] = await redis
        .multi()
        .zRem(key(userId), socketId)
        .zRemRangeByScore(key(userId), '-inf', time)
        .zCard(key(userId))
        .exec();
      return Number(remaining) === 0;
    },

    /** Extends the expiry time of the open connections. The server calls it at regular intervals. */
    async refresh(connections: Connection[]): Promise<void> {
      if (connections.length === 0) return;
      const time = now();
      const multi = redis.multi();
      for (const { userId, socketId } of connections) {
        multi.zAdd(key(userId), { score: time + socketTtlMs, value: socketId });
        multi.pExpire(key(userId), socketTtlMs);
      }
      await multi.exec();
    },

    /** @returns The users from the list that have at least one connection that did not expire. */
    async onlineUsers(userIds: string[]): Promise<Set<string>> {
      if (userIds.length === 0) return new Set();
      const time = now();
      const multi = redis.multi();
      for (const userId of userIds) multi.zCount(key(userId), `(${time}`, '+inf');
      const counts = await multi.exec();
      return new Set(userIds.filter((_, i) => Number(counts[i]) > 0));
    },
  };
}

export type PresenceTracker = ReturnType<typeof createPresenceTracker>;
