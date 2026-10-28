import { describe, expect, it } from 'vitest';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore } from '../src/chat/store.js';
import { useTestDatabase } from './support/mongo.js';

describe('chat store: read state, contacts and last seen', () => {
  useTestDatabase('chat_reads');
  const users = createMongoStore();
  const chat = createChatStore();

  async function threeUsers() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'hash' }),
      ),
    );
    return [alice!, bob!, carol!] as const;
  }

  async function direct(a: { id: string }, b: { id: string }) {
    const result = await chat.openDirect(a.id, b.id);
    return result!.conversation;
  }

  async function send(conversationId: string, sender: { id: string }, text = 'hi') {
    return (await chat.createMessage({ conversationId, senderId: sender.id, text }))!;
  }

  const summary = async (conversationId: string, viewer: { id: string }) =>
    (await chat.getConversation(conversationId, viewer.id))!;

  const lastReadOf = async (
    conversationId: string,
    viewer: { id: string },
    member: { id: string },
  ) => (await summary(conversationId, viewer)).members.find((m) => m.id === member.id)!.lastReadId;

  describe('unread counts', () => {
    it('counts the messages from other members after the last read message', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      expect((await summary(conversation.id, bob)).unreadCount).toBe(0);

      await send(conversation.id, alice);
      await send(conversation.id, alice);
      await send(conversation.id, alice);

      expect((await summary(conversation.id, bob)).unreadCount).toBe(3);
      // Your own messages are never unread.
      expect((await summary(conversation.id, alice)).unreadCount).toBe(0);
    });

    it('gives each conversation of the list its own count', async () => {
      const [alice, bob, carol] = await threeUsers();
      const withBob = await direct(alice, bob);
      const withCarol = await direct(alice, carol);
      await send(withBob.id, bob);
      await send(withCarol.id, carol);
      await send(withCarol.id, carol);

      const counts = Object.fromEntries(
        (await chat.listConversations(alice.id)).map((c) => [c.id, c.unreadCount]),
      );
      expect(counts).toEqual({ [withBob.id]: 1, [withCarol.id]: 2 });
    });

    it('makes the sender read the conversation up to the new message', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      await send(conversation.id, alice);
      const reply = await send(conversation.id, bob);

      expect((await summary(conversation.id, bob)).unreadCount).toBe(0);
      expect(await lastReadOf(conversation.id, alice, bob)).toBe(reply.id);
    });
  });

  describe('markRead', () => {
    it('stores the last read message and lowers the unread count', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      const first = await send(conversation.id, alice, 'one');
      await send(conversation.id, alice, 'two');

      expect(await chat.markRead(conversation.id, bob.id, first.id)).toEqual({
        lastReadId: first.id,
        changed: true,
      });
      expect((await summary(conversation.id, bob)).unreadCount).toBe(1);
      expect(await lastReadOf(conversation.id, alice, bob)).toBe(first.id);
    });

    it('never moves the last read message back', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      const first = await send(conversation.id, alice);
      const second = await send(conversation.id, alice);
      await chat.markRead(conversation.id, bob.id, second.id);

      expect(await chat.markRead(conversation.id, bob.id, first.id)).toEqual({
        lastReadId: second.id,
        changed: false,
      });
      expect(await lastReadOf(conversation.id, alice, bob)).toBe(second.id);
    });

    it('returns null for a non-member or a message of another conversation', async () => {
      const [alice, bob, carol] = await threeUsers();
      const withBob = await direct(alice, bob);
      const withCarol = await direct(alice, carol);
      const message = await send(withBob.id, alice);
      const other = await send(withCarol.id, alice);

      expect(await chat.markRead(withBob.id, carol.id, message.id)).toBeNull();
      expect(await chat.markRead(withBob.id, bob.id, other.id)).toBeNull();
      expect(await chat.markRead(withBob.id, bob.id, 'not-an-id')).toBeNull();
    });
  });

  describe('contactIds', () => {
    it('returns the users who share a conversation with the user, without the user', async () => {
      const [alice, bob, carol] = await threeUsers();
      await direct(alice, bob);
      await direct(alice, carol);

      expect((await chat.contactIds(alice.id)).sort()).toEqual([bob.id, carol.id].sort());
      expect(await chat.contactIds(bob.id)).toEqual([alice.id]);
    });
  });

  describe('last seen', () => {
    it('stores and returns the last seen time', async () => {
      const [alice, bob] = await threeUsers();
      const at = new Date('2026-10-01T12:00:00.000Z');
      await chat.setLastSeen(alice.id, at);

      const seen = await chat.lastSeen([alice.id, bob.id]);
      expect(seen.get(alice.id)).toBe(at.toISOString());
      expect(seen.get(bob.id)).toBeNull();
    });
  });
});
