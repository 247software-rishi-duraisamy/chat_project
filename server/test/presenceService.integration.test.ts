import { describe, expect, it, vi } from 'vitest';
import type { Presence } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore } from '../src/chat/store.js';
import { createPresenceService } from '../src/presence/service.js';
import { createPresenceTracker } from '../src/presence/tracker.js';
import { useTestDatabase } from './support/mongo.js';
import { useTestRedis } from './support/redis.js';

describe('presence service', () => {
  useTestDatabase('presence_service');
  const redis = useTestRedis('presence_service');
  const users = createMongoStore();
  const chat = createChatStore();
  const NOW = new Date('2026-10-28T12:00:00.000Z');

  /** A presence service whose offline wait ends only when the test calls endWait(). */
  function setup() {
    const waits: (() => void)[] = [];
    const changes: { presence: Presence; to: string[] }[] = [];
    const service = createPresenceService({
      tracker: createPresenceTracker(redis.client(), { prefix: redis.prefix, socketTtlMs: 60_000 }),
      chat,
      offlineGraceMs: 5000,
      now: () => NOW,
      delay: () => new Promise<void>((resolve) => waits.push(resolve)),
    });
    service.onChange((presence, to) => changes.push({ presence, to: [...to].sort() }));
    /** Ends the oldest offline wait and lets the service finish its work. */
    const endWait = async (pending: Promise<void>) => {
      await vi.waitFor(() => expect(waits.length).toBeGreaterThan(0));
      waits.shift()!();
      await pending;
    };
    return { service, changes, endWait };
  }

  async function people() {
    const [alice, bob, carol, dave] = await Promise.all(
      ['Alice', 'Bob', 'Carol', 'Dave'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    await chat.openDirect(alice!.id, bob!.id);
    await chat.openDirect(alice!.id, carol!.id);
    return { alice: alice!, bob: bob!, carol: carol!, dave: dave! };
  }

  it('tells the contacts when a user comes online', async () => {
    const { service, changes } = setup();
    const { alice, bob, carol } = await people();

    await service.connected(alice.id, 's1');
    await service.connected(alice.id, 's2');

    expect(changes).toEqual([
      {
        presence: { userId: alice.id, online: true, lastSeenAt: null },
        to: [bob.id, carol.id].sort(),
      },
    ]);
  });

  it('waits before offline, then stores the last seen time and tells the contacts', async () => {
    const { service, changes, endWait } = setup();
    const { alice, bob } = await people();
    await service.connected(bob.id, 's1');
    changes.length = 0;

    const pending = service.disconnected(bob.id, 's1');
    expect(changes).toEqual([]);
    await endWait(pending);

    expect(changes).toEqual([
      {
        presence: { userId: bob.id, online: false, lastSeenAt: NOW.toISOString() },
        to: [alice.id],
      },
    ]);
    expect((await chat.lastSeen([bob.id])).get(bob.id)).toBe(NOW.toISOString());
  });

  it('does not report offline when the user connects again during the wait, for example on a reload', async () => {
    const { service, changes, endWait } = setup();
    const { bob } = await people();
    await service.connected(bob.id, 'old-tab');

    const pending = service.disconnected(bob.id, 'old-tab');
    await service.connected(bob.id, 'reloaded-tab');
    await endWait(pending);

    expect(changes.filter((c) => !c.presence.online)).toEqual([]);
  });

  it('returns presence only for users who share a conversation with the requester', async () => {
    const { service } = setup();
    const { alice, bob, carol, dave } = await people();
    await service.connected(bob.id, 's1');
    await chat.setLastSeen(carol.id, NOW);

    const result = await service.get(alice.id, [bob.id, carol.id, dave.id]);
    expect(result.sort((a, b) => a.userId.localeCompare(b.userId))).toEqual(
      [
        { userId: bob.id, online: true, lastSeenAt: null },
        { userId: carol.id, online: false, lastSeenAt: NOW.toISOString() },
      ].sort((a, b) => a.userId.localeCompare(b.userId)),
    );
    // Dave shares no conversation with Bob, so Bob gets nothing about Dave.
    expect(await service.get(bob.id, [dave.id])).toEqual([]);
  });
});
