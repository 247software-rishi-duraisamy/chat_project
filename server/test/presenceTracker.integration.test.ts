import { describe, expect, it } from 'vitest';
import { createPresenceTracker } from '../src/presence/tracker.js';
import { useTestRedis } from './support/redis.js';

describe('presence tracker', () => {
  const redis = useTestRedis('presence_tracker');
  let now = Date.parse('2026-10-28T12:00:00.000Z');
  const SOCKET_TTL_MS = 60_000;

  const tracker = () =>
    createPresenceTracker(redis.client(), {
      prefix: redis.prefix,
      socketTtlMs: SOCKET_TTL_MS,
      now: () => now,
    });

  it('reports online only for the first connection of a user', async () => {
    const presence = tracker();
    expect(await presence.connect('u1', 'tab-a')).toBe(true);
    expect(await presence.connect('u1', 'tab-b')).toBe(false);
    expect(await presence.onlineUsers(['u1', 'u2'])).toEqual(new Set(['u1']));
  });

  it('reports offline only when the last connection of a user closes', async () => {
    const presence = tracker();
    await presence.connect('u1', 'tab-a');
    await presence.connect('u1', 'tab-b');

    expect(await presence.disconnect('u1', 'tab-a')).toBe(false);
    expect(await presence.disconnect('u1', 'tab-b')).toBe(true);
    expect(await presence.onlineUsers(['u1'])).toEqual(new Set());
  });

  it('forgets a connection that was not refreshed in time, for example after a server crash', async () => {
    const presence = tracker();
    await presence.connect('u1', 'lost-tab');

    now += SOCKET_TTL_MS + 1;
    expect(await presence.onlineUsers(['u1'])).toEqual(new Set());
    // The lost connection does not count, so a new connection makes the user online again.
    expect(await presence.connect('u1', 'new-tab')).toBe(true);
  });

  it('keeps a refreshed connection online', async () => {
    const presence = tracker();
    await presence.connect('u1', 'tab-a');

    now += SOCKET_TTL_MS - 1;
    await presence.refresh([{ userId: 'u1', socketId: 'tab-a' }]);
    now += SOCKET_TTL_MS - 1;
    expect(await presence.onlineUsers(['u1'])).toEqual(new Set(['u1']));
  });

  it('returns an empty set for no user ids', async () => {
    expect(await tracker().onlineUsers([])).toEqual(new Set());
  });
});
