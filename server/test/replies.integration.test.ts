import { describe, expect, it } from 'vitest';
import type { Message } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore, InvalidReplyError } from '../src/chat/store.js';
import { useTestDatabase } from './support/mongo.js';

describe('replies', () => {
  useTestDatabase('replies');
  const chat = createChatStore();
  const users = createMongoStore();

  async function setup() {
    const [alice, bob] = await Promise.all(
      ['Alice', 'Bob'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    const conversationId = conversation.id;
    const send = async (senderId: string, text: string, replyToId?: string) =>
      (await chat.createMessage({ conversationId, senderId, text, replyToId })) as Message;
    const history = async () =>
      (await chat.listMessages(conversationId, bob!.id, { limit: 50 }))!.messages;
    return { alice: alice!, bob: bob!, conversationId, send, history };
  }

  it('gives a reply a preview of the original message', async () => {
    const { alice, bob, send, history } = await setup();
    const original = await send(bob.id, 'Are you coming tonight?');

    const reply = await send(alice.id, 'Yes!', original.id);

    const preview = {
      id: original.id,
      senderId: bob.id,
      preview: 'Are you coming tonight?',
      deleted: false,
    };
    expect(reply.replyTo).toEqual(preview);
    const [first, second] = await history();
    expect(first?.replyTo).toBeNull();
    expect(second?.replyTo).toEqual(preview);
  });

  it('shows the current state of the original after an edit or a delete', async () => {
    const { alice, bob, send, history } = await setup();
    const original = await send(bob.id, 'helo');
    await send(alice.id, 'hi', original.id);

    await chat.editMessage(original.id, bob.id, 'hello');
    expect((await history())[1]?.replyTo).toMatchObject({ preview: 'hello', deleted: false });

    await chat.deleteMessage(original.id, bob.id);
    expect((await history())[1]?.replyTo).toMatchObject({
      preview: 'Message deleted',
      deleted: true,
    });
  });

  it('refuses a reply to a deleted message or a system message', async () => {
    const { alice, bob, conversationId, send } = await setup();
    const deleted = await send(bob.id, 'oops');
    await chat.deleteMessage(deleted.id, bob.id);
    const system = await chat.createSystemMessage(conversationId, bob.id, 'Bob did it');

    await expect(send(alice.id, 'to deleted', deleted.id)).rejects.toBeInstanceOf(
      InvalidReplyError,
    );
    await expect(send(alice.id, 'to system', system.id)).rejects.toBeInstanceOf(InvalidReplyError);
  });
});
