import { describe, expect, it } from 'vitest';
import type { Message } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { useTestDatabase } from './support/mongo.js';
import { useSocketServer } from './support/socketServer.js';

describe('socket: message edit and delete', () => {
  useTestDatabase('socket_message_changes');
  const { chat, connected, collect, waitForLength } = useSocketServer('socket_message_changes');
  const users = createMongoStore();

  async function setup() {
    const [alice, bob] = await Promise.all(
      ['Alice', 'Bob'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    const message = (await chat.createMessage({
      conversationId: conversation.id,
      senderId: alice!.id,
      text: 'helo',
    })) as Message;
    return { alice: alice!, bob: bob!, message };
  }

  it('sends an edited and a deleted message to all members', async () => {
    const { alice, bob, message } = await setup();
    const bobInbox = collect(await connected(bob.id), 'message:updated');
    const aliceTab = await connected(alice.id);

    const edited = await aliceTab
      .timeout(2000)
      .emitWithAck('message:edit', { messageId: message.id, text: 'hello' });
    expect(edited).toMatchObject({ ok: true, message: { id: message.id, text: 'hello' } });

    const deleted = await aliceTab
      .timeout(2000)
      .emitWithAck('message:delete', { messageId: message.id });
    expect(deleted).toMatchObject({ ok: true, message: { id: message.id, text: '' } });

    await waitForLength(bobInbox, 2);
    expect(bobInbox.map((m) => m.text)).toEqual(['hello', '']);
    expect(bobInbox[1]?.deletedAt).not.toBeNull();
  });

  it('refuses a change by another member and an invalid payload', async () => {
    const { bob, message } = await setup();
    const bobTab = await connected(bob.id);

    const edit = await bobTab
      .timeout(2000)
      .emitWithAck('message:edit', { messageId: message.id, text: 'hacked' });
    const remove = await bobTab
      .timeout(2000)
      .emitWithAck('message:delete', { messageId: message.id });
    const invalid = await bobTab
      .timeout(2000)
      .emitWithAck('message:edit', { messageId: 'x', text: 'y' });

    expect([edit, remove, invalid]).toEqual([
      { ok: false, error: 'Message not found' },
      { ok: false, error: 'Message not found' },
      { ok: false, error: 'Invalid message' },
    ]);
  });

  it('sends a reaction to all members and refuses an invalid emoji', async () => {
    const { alice, bob, message } = await setup();
    const aliceInbox = collect(await connected(alice.id), 'message:updated');
    const bobTab = await connected(bob.id);

    const added = await bobTab
      .timeout(2000)
      .emitWithAck('message:react', { messageId: message.id, emoji: '👍', on: true });
    const invalid = await bobTab
      .timeout(2000)
      .emitWithAck('message:react', { messageId: message.id, emoji: 'x' as '👍', on: true });

    const reactions = [{ emoji: '👍', userIds: [bob.id] }];
    expect(added).toMatchObject({ ok: true, message: { id: message.id, reactions } });
    expect(invalid).toEqual({ ok: false, error: 'Invalid reaction' });
    await waitForLength(aliceInbox, 1);
    expect(aliceInbox[0]?.reactions).toEqual(reactions);
  });
});
