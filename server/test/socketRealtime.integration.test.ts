import { describe, expect, it } from 'vitest';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createSocketNotifier, notifyUserUpdated } from '../src/socket.js';
import { useTestDatabase } from './support/mongo.js';
import { useSocketServer } from './support/socketServer.js';

describe('socket: read receipts, typing, presence and profile updates', () => {
  useTestDatabase('socket_realtime');
  const server = useSocketServer('socket_realtime');
  const { chat, connected, collect, waitForLength } = server;
  const users = createMongoStore();

  /** Alice and Bob share a conversation. Carol shares nothing with them. */
  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const opened = await chat.openDirect(alice!.id, bob!.id);
    return { alice: alice!, bob: bob!, carol: carol!, conversationId: opened!.conversation.id };
  }

  /** Waits until the server has handled the events that are on the way. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  describe('conversation:read', () => {
    it('stores the read position and tells all members and the reader’s other tabs', async () => {
      const { alice, bob, conversationId } = await setup();
      const message = await chat.createMessage({ conversationId, senderId: alice.id, text: 'hi' });
      const aliceReads = collect(await connected(alice.id), 'conversation:read');
      const bobTab1 = await connected(bob.id);
      const bobTab2Reads = collect(await connected(bob.id), 'conversation:read');

      bobTab1.emit('conversation:read', { conversationId, messageId: message!.id });

      const expected = { conversationId, userId: bob.id, lastReadId: message!.id };
      await waitForLength(aliceReads, 1);
      await waitForLength(bobTab2Reads, 1);
      expect(aliceReads).toEqual([expected]);
      expect(bobTab2Reads).toEqual([expected]);
      expect((await chat.getConversation(conversationId, bob.id))?.unreadCount).toBe(0);
    });

    it('sends nothing when the read position does not move, or the reader is not a member', async () => {
      const { alice, bob, carol, conversationId } = await setup();
      const message = await chat.createMessage({ conversationId, senderId: alice.id, text: 'hi' });
      await chat.markRead(conversationId, bob.id, message!.id);
      const aliceReads = collect(await connected(alice.id), 'conversation:read');

      (await connected(bob.id)).emit('conversation:read', {
        conversationId,
        messageId: message!.id,
      });
      (await connected(carol.id)).emit('conversation:read', {
        conversationId,
        messageId: message!.id,
      });
      await settle();

      expect(aliceReads).toEqual([]);
    });
  });

  describe('typing', () => {
    it('tells the other members, but not the typist', async () => {
      const { alice, bob, conversationId } = await setup();
      const aliceTab = await connected(alice.id);
      const aliceSeen = collect(aliceTab, 'typing');
      const bobSeen = collect(await connected(bob.id), 'typing');

      aliceTab.emit('typing', { conversationId, typing: true });
      await waitForLength(bobSeen, 1);
      await settle();

      expect(bobSeen).toEqual([{ conversationId, userId: alice.id, typing: true }]);
      expect(aliceSeen).toEqual([]);
    });

    it('ignores typing from a non-member', async () => {
      const { bob, carol, conversationId } = await setup();
      const bobSeen = collect(await connected(bob.id), 'typing');

      (await connected(carol.id)).emit('typing', { conversationId, typing: true });
      await settle();

      expect(bobSeen).toEqual([]);
    });
  });

  describe('presence', () => {
    it('tells contacts when a user comes online and goes offline', async () => {
      const { alice, bob, carol } = await setup();
      const alicePresence = collect(await connected(alice.id), 'presence');
      const carolPresence = collect(await connected(carol.id), 'presence');

      const bobTab = await connected(bob.id);
      await waitForLength(alicePresence, 1);
      expect(alicePresence[0]).toEqual({ userId: bob.id, online: true, lastSeenAt: null });

      bobTab.disconnect();
      await waitForLength(alicePresence, 2);
      expect(alicePresence[1]).toMatchObject({ userId: bob.id, online: false });
      expect(Number.isNaN(Date.parse(alicePresence[1]!.lastSeenAt!))).toBe(false);

      // Carol shares no conversation with Bob.
      expect(carolPresence).toEqual([]);
    });

    it('answers presence:get only for contacts', async () => {
      const { alice, bob, carol } = await setup();
      await connected(bob.id);
      const aliceTab = await connected(alice.id);

      const result = await aliceTab
        .timeout(2000)
        .emitWithAck('presence:get', [bob.id, carol.id, 'not-an-id']);
      expect(result).toEqual([]);

      const valid = await aliceTab.timeout(2000).emitWithAck('presence:get', [bob.id, carol.id]);
      expect(valid).toEqual([{ userId: bob.id, online: true, lastSeenAt: null }]);
    });
  });

  describe('notifyUserUpdated', () => {
    it('sends the new display name to contacts only', async () => {
      const { alice, bob, carol } = await setup();
      const aliceUpdates = collect(await connected(alice.id), 'user:updated');
      const carolUpdates = collect(await connected(carol.id), 'user:updated');

      await notifyUserUpdated(server.io(), chat, { id: bob.id, displayName: 'Robert' });
      await waitForLength(aliceUpdates, 1);
      await settle();

      expect(aliceUpdates).toEqual([{ id: bob.id, displayName: 'Robert' }]);
      expect(carolUpdates).toEqual([]);
    });
  });

  describe('createSocketNotifier', () => {
    it('sends group changes and removals to the given users only', async () => {
      const { alice, bob, carol } = await setup();
      const aliceChanged = collect(await connected(alice.id), 'conversation:changed');
      const bobRemoved = collect(await connected(bob.id), 'conversation:removed');
      const carolChanged = collect(await connected(carol.id), 'conversation:changed');
      const notifier = createSocketNotifier(() => server.io());

      notifier.conversationChanged('g1', [alice.id]);
      notifier.conversationRemoved('g1', [bob.id]);
      notifier.conversationRemoved('g1', []);
      await waitForLength(aliceChanged, 1);
      await waitForLength(bobRemoved, 1);
      await settle();

      expect(aliceChanged).toEqual([{ conversationId: 'g1' }]);
      expect(bobRemoved).toEqual([{ conversationId: 'g1' }]);
      expect(carolChanged).toEqual([]);
    });
  });
});
