import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { MESSAGE_PREVIEW_LENGTH } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { InvalidReplyError, createChatStore } from '../src/chat/store.js';
import { useTestDatabase } from './support/mongo.js';

/** Waits a few milliseconds, so that two timestamps cannot be equal. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('chat store', () => {
  useTestDatabase('chat_store');
  const users = createMongoStore();
  const chat = createChatStore();

  async function user(displayName: string, email = `${displayName.toLowerCase()}@example.com`) {
    return users.createUser({ email, displayName, passwordHash: 'hash' });
  }

  async function threeUsers() {
    return Promise.all([user('Alice'), user('Bob'), user('Carol')]);
  }

  async function direct(a: { id: string }, b: { id: string }) {
    const result = await chat.openDirect(a.id, b.id);
    if (!result) throw new Error('openDirect returned null');
    return result.conversation;
  }

  describe('searchUsers', () => {
    it('finds users by the start of the display name, in any letter case', async () => {
      const [alice] = await Promise.all([user('Alice'), user('Albert'), user('Bob')]);
      const found = await chat.searchUsers('AL', 'someone-else');

      expect(found.map((u) => u.displayName).sort()).toEqual(['Albert', 'Alice']);
      expect(found.find((u) => u.id === alice.id)).toEqual({ id: alice.id, displayName: 'Alice' });
    });

    it('finds a user by the exact email, but not by part of the email', async () => {
      const bob = await user('Bob', 'robert@example.com');

      expect(await chat.searchUsers('ROBERT@example.com', 'x')).toEqual([
        { id: bob.id, displayName: 'Bob' },
      ]);
      expect(await chat.searchUsers('robert@', 'x')).toEqual([]);
    });

    it('does not return the user who searches', async () => {
      const alice = await user('Alice');
      expect(await chat.searchUsers('Ali', alice.id)).toEqual([]);
    });

    it('treats regular expression characters as plain text', async () => {
      await user('Alice');
      expect(await chat.searchUsers('.*', 'x')).toEqual([]);
    });
  });

  describe('openDirect', () => {
    it('creates one conversation for a pair, in either order', async () => {
      const [alice, bob] = await threeUsers();
      const first = await chat.openDirect(alice.id, bob.id);
      const second = await chat.openDirect(bob.id, alice.id);

      expect(first?.created).toBe(true);
      expect(second?.created).toBe(false);
      expect(second?.conversation.id).toBe(first?.conversation.id);
      expect(first?.conversation).toMatchObject({ type: 'direct', name: null, lastMessage: null });
      expect(first?.conversation.members).toEqual(
        expect.arrayContaining([
          { id: alice.id, displayName: 'Alice', role: 'member', lastReadId: null },
          { id: bob.id, displayName: 'Bob', role: 'member', lastReadId: null },
        ]),
      );
    });

    it('creates only one conversation when two requests arrive at the same time', async () => {
      const [alice, bob] = await threeUsers();
      const results = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          i % 2 ? chat.openDirect(alice.id, bob.id) : chat.openDirect(bob.id, alice.id),
        ),
      );

      expect(new Set(results.map((r) => r?.conversation.id)).size).toBe(1);
      expect(results.filter((r) => r?.created)).toHaveLength(1);
      expect(await mongoose.connection.collection('conversations').countDocuments()).toBe(1);
    });

    it('returns null when the other user does not exist', async () => {
      const alice = await user('Alice');
      expect(await chat.openDirect(alice.id, new mongoose.Types.ObjectId().toString())).toBeNull();
      expect(await chat.openDirect(alice.id, 'not-an-id')).toBeNull();
    });
  });

  describe('getConversation and listConversations', () => {
    it('shows a conversation only to its members', async () => {
      const [alice, bob, carol] = await threeUsers();
      const conversation = await direct(alice, bob);

      expect(await chat.getConversation(conversation.id, bob.id)).toMatchObject({
        id: conversation.id,
      });
      expect(await chat.getConversation(conversation.id, carol.id)).toBeNull();
      expect(await chat.getConversation('not-an-id', alice.id)).toBeNull();
      expect(await chat.listConversations(carol.id)).toEqual([]);
    });

    it('lists the conversation with the newest activity first', async () => {
      const [alice, bob, carol] = await threeUsers();
      const withBob = await direct(alice, bob);
      await tick();
      const withCarol = await direct(alice, carol);

      expect((await chat.listConversations(alice.id)).map((c) => c.id)).toEqual([
        withCarol.id,
        withBob.id,
      ]);

      await tick();
      await chat.createMessage({ conversationId: withBob.id, senderId: bob.id, text: 'hi' });
      expect((await chat.listConversations(alice.id)).map((c) => c.id)).toEqual([
        withBob.id,
        withCarol.id,
      ]);
    });
  });

  describe('createMessage', () => {
    it('stores the message and updates the last message of the conversation', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      const text = 'x'.repeat(MESSAGE_PREVIEW_LENGTH + 50);
      const message = await chat.createMessage({
        conversationId: conversation.id,
        senderId: alice.id,
        text,
      });

      expect(message).toMatchObject({
        conversationId: conversation.id,
        senderId: alice.id,
        type: 'text',
        text,
        replyToId: null,
        replyTo: null,
        clientId: null,
        editedAt: null,
        deletedAt: null,
      });
      const updated = await chat.getConversation(conversation.id, alice.id);
      expect(updated?.lastMessage).toEqual({
        id: message!.id,
        senderId: alice.id,
        type: 'text',
        preview: 'x'.repeat(MESSAGE_PREVIEW_LENGTH),
        createdAt: message!.createdAt,
      });
      expect(updated?.lastActivityAt).toBe(message!.createdAt);
    });

    it('returns null when the sender is not a member', async () => {
      const [alice, bob, carol] = await threeUsers();
      const conversation = await direct(alice, bob);

      expect(
        await chat.createMessage({
          conversationId: conversation.id,
          senderId: carol.id,
          text: 'hi',
        }),
      ).toBeNull();
      expect(await mongoose.connection.collection('messages').countDocuments()).toBe(0);
    });

    it('returns the same message when the client sends the same clientId again', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      const input = {
        conversationId: conversation.id,
        senderId: alice.id,
        text: 'hi',
        clientId: 'c-1',
      };
      const first = await chat.createMessage(input);
      const again = await chat.createMessage(input);

      expect(again).toEqual(first);
      expect(await mongoose.connection.collection('messages').countDocuments()).toBe(1);
    });

    it('accepts a reply to a message in the same conversation only', async () => {
      const [alice, bob, carol] = await threeUsers();
      const withBob = await direct(alice, bob);
      const withCarol = await direct(alice, carol);
      const original = await chat.createMessage({
        conversationId: withBob.id,
        senderId: bob.id,
        text: 'question?',
      });

      const reply = await chat.createMessage({
        conversationId: withBob.id,
        senderId: alice.id,
        text: 'answer',
        replyToId: original!.id,
      });
      expect(reply?.replyToId).toBe(original!.id);

      await expect(
        chat.createMessage({
          conversationId: withCarol.id,
          senderId: alice.id,
          text: 'x',
          replyToId: original!.id,
        }),
      ).rejects.toBeInstanceOf(InvalidReplyError);
    });
  });

  describe('listMessages', () => {
    it('returns pages of messages, oldest first, with a cursor for older messages', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      for (let i = 1; i <= 7; i++) {
        await chat.createMessage({
          conversationId: conversation.id,
          senderId: alice.id,
          text: `m${i}`,
        });
      }

      const newest = await chat.listMessages(conversation.id, bob.id, { limit: 3 });
      expect(newest?.messages.map((m) => m.text)).toEqual(['m5', 'm6', 'm7']);

      const older = await chat.listMessages(conversation.id, bob.id, {
        limit: 3,
        before: newest!.nextCursor!,
      });
      expect(older?.messages.map((m) => m.text)).toEqual(['m2', 'm3', 'm4']);

      const oldest = await chat.listMessages(conversation.id, bob.id, {
        limit: 3,
        before: older!.nextCursor!,
      });
      expect(oldest?.messages.map((m) => m.text)).toEqual(['m1']);
      expect(oldest?.nextCursor).toBeNull();
    });

    it('returns a null cursor when the page has all the messages', async () => {
      const [alice, bob] = await threeUsers();
      const conversation = await direct(alice, bob);
      await chat.createMessage({
        conversationId: conversation.id,
        senderId: alice.id,
        text: 'only',
      });

      expect(await chat.listMessages(conversation.id, alice.id, { limit: 1 })).toMatchObject({
        nextCursor: null,
      });
    });

    it('returns null for a user who is not a member', async () => {
      const [alice, bob, carol] = await threeUsers();
      const conversation = await direct(alice, bob);
      expect(await chat.listMessages(conversation.id, carol.id, { limit: 10 })).toBeNull();
    });
  });
});
