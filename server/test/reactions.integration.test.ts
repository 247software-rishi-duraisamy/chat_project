import { describe, expect, it } from 'vitest';
import type { Message } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore, MessageChangeError } from '../src/chat/store.js';
import { useTestDatabase } from './support/mongo.js';

describe('reactions', () => {
  useTestDatabase('reactions');
  const chat = createChatStore();
  const users = createMongoStore();

  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    const conversationId = conversation.id;
    const message = (await chat.createMessage({
      conversationId,
      senderId: alice!.id,
      text: 'Pizza tonight?',
    })) as Message;
    const history = async () =>
      (await chat.listMessages(conversationId, bob!.id, { limit: 50 }))!.messages;
    return { alice: alice!, bob: bob!, carol: carol!, conversationId, message, history };
  }

  async function rejects(promise: Promise<unknown>, code: MessageChangeError['code']) {
    await expect(promise).rejects.toMatchObject({ name: 'MessageChangeError', code });
  }

  it('gives a new message no reactions', async () => {
    const { message } = await setup();
    expect(message.reactions).toEqual([]);
  });

  it('adds reactions of several members and keeps the order of the first reaction', async () => {
    const { alice, bob, message, history } = await setup();

    await chat.reactToMessage(message.id, bob.id, '👍', true);
    await chat.reactToMessage(message.id, alice.id, '😂', true);
    const result = await chat.reactToMessage(message.id, alice.id, '👍', true);

    const expected = [
      { emoji: '👍', userIds: [bob.id, alice.id] },
      { emoji: '😂', userIds: [alice.id] },
    ];
    expect(result.reactions).toEqual(expected);
    expect((await history())[0]?.reactions).toEqual(expected);
  });

  it('ignores a repeated reaction, and removes a reaction', async () => {
    const { bob, message } = await setup();

    await chat.reactToMessage(message.id, bob.id, '❤️', true);
    const repeated = await chat.reactToMessage(message.id, bob.id, '❤️', true);
    expect(repeated.reactions).toEqual([{ emoji: '❤️', userIds: [bob.id] }]);

    const removed = await chat.reactToMessage(message.id, bob.id, '❤️', false);
    expect(removed.reactions).toEqual([]);
    const again = await chat.reactToMessage(message.id, bob.id, '❤️', false);
    expect(again.reactions).toEqual([]);
  });

  it('does not change the conversation preview or the edited time', async () => {
    const { bob, message, conversationId } = await setup();

    const result = await chat.reactToMessage(message.id, bob.id, '👍', true);

    expect(result.editedAt).toBeNull();
    const conversation = await chat.getConversation(conversationId, bob.id);
    expect(conversation?.lastMessage?.preview).toBe('Pizza tonight?');
  });

  it('refuses an emoji that is not in the list', async () => {
    const { bob, message } = await setup();
    await rejects(chat.reactToMessage(message.id, bob.id, '💩' as '👍', true), 'INVALID');
  });

  it('refuses a user who is not a member, and an unknown message', async () => {
    const { carol, bob, message } = await setup();
    await rejects(chat.reactToMessage(message.id, carol.id, '👍', true), 'NOT_FOUND');
    await rejects(chat.reactToMessage('0'.repeat(24), bob.id, '👍', true), 'NOT_FOUND');
    await rejects(chat.reactToMessage('bad', bob.id, '👍', true), 'NOT_FOUND');
  });

  it('refuses a reaction to a deleted message, and a delete removes the reactions', async () => {
    const { alice, bob, message } = await setup();
    await chat.reactToMessage(message.id, bob.id, '👍', true);

    const deleted = await chat.deleteMessage(message.id, alice.id);

    expect(deleted.reactions).toEqual([]);
    await rejects(chat.reactToMessage(message.id, bob.id, '😮', true), 'NOT_FOUND');
  });

  it('refuses a reaction to a system message', async () => {
    const { alice, bob, conversationId } = await setup();
    const system = await chat.createSystemMessage(conversationId, alice.id, 'Alice did a thing');
    await rejects(chat.reactToMessage(system.id, bob.id, '👍', true), 'NOT_FOUND');
  });
});
