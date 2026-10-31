import { describe, expect, it } from 'vitest';
import type { Message } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore, MessageChangeError } from '../src/chat/store.js';
import { createMediaService } from '../src/media/service.js';
import { useTestDatabase } from './support/mongo.js';
import { useTestStorage } from './support/storage.js';

describe('message edit and delete', () => {
  useTestDatabase('message_changes');
  const storage = useTestStorage('message_changes');
  const media = createMediaService({ storage });
  const chat = createChatStore({ media });
  const users = createMongoStore();

  async function setup() {
    const [alice, bob] = await Promise.all(
      ['Alice', 'Bob'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    const conversationId = conversation.id;
    const send = async (senderId: string, text: string, attachmentIds?: string[]) =>
      (await chat.createMessage({ conversationId, senderId, text, attachmentIds })) as Message;
    const preview = async () =>
      (await chat.getConversation(conversationId, bob!.id))?.lastMessage?.preview;
    return { alice: alice!, bob: bob!, conversationId, send, preview };
  }

  async function uploadFile(userId: string, conversationId: string) {
    const created = await media.createUpload(userId, {
      conversationId,
      fileName: 'a.txt',
      contentType: 'text/plain',
      size: 2,
    });
    await fetch(created.uploadUrl, { method: 'PUT', body: 'hi', headers: created.uploadHeaders });
    return created.attachment;
  }

  async function rejects(promise: Promise<unknown>, code: MessageChangeError['code']) {
    await expect(promise).rejects.toMatchObject({ name: 'MessageChangeError', code });
  }

  describe('editMessage', () => {
    it('changes the text of an own message, marks it as edited, and updates the preview', async () => {
      const { alice, bob, conversationId, send, preview } = await setup();
      const message = await send(alice.id, 'helo');

      const edited = await chat.editMessage(message.id, alice.id, '  hello  ');

      expect(edited).toMatchObject({ id: message.id, text: 'hello', deletedAt: null });
      expect(edited.editedAt).not.toBeNull();
      const history = await chat.listMessages(conversationId, bob.id, { limit: 10 });
      expect(history?.messages[0]).toEqual(edited);
      expect(await preview()).toBe('hello');
    });

    it('keeps the preview of a newer message', async () => {
      const { alice, send, preview } = await setup();
      const first = await send(alice.id, 'first');
      await send(alice.id, 'second');

      await chat.editMessage(first.id, alice.id, 'first, edited');

      expect(await preview()).toBe('second');
    });

    it('does not mark a message as edited when the text stays the same', async () => {
      const { alice, send } = await setup();
      const message = await send(alice.id, 'same');

      const result = await chat.editMessage(message.id, alice.id, 'same ');

      expect(result.editedAt).toBeNull();
    });

    it('refuses the message of another member, a system message, a deleted message and an unknown id', async () => {
      const { alice, bob, conversationId, send } = await setup();
      const message = await send(alice.id, 'mine');
      const system = await chat.createSystemMessage(conversationId, alice.id, 'Alice did it');
      const deleted = await send(alice.id, 'gone');
      await chat.deleteMessage(deleted.id, alice.id);

      await rejects(chat.editMessage(message.id, bob.id, 'hacked'), 'NOT_FOUND');
      await rejects(chat.editMessage(system.id, alice.id, 'changed'), 'NOT_FOUND');
      await rejects(chat.editMessage(deleted.id, alice.id, 'back'), 'NOT_FOUND');
      await rejects(chat.editMessage('not-an-id', alice.id, 'x'), 'NOT_FOUND');
    });

    it('allows empty text only for a message with attachments', async () => {
      const { alice, conversationId, send } = await setup();
      const textOnly = await send(alice.id, 'text');
      const file = await uploadFile(alice.id, conversationId);
      const withFile = await send(alice.id, 'caption', [file.id]);

      await rejects(chat.editMessage(textOnly.id, alice.id, '   '), 'INVALID');
      const message = await chat.editMessage(withFile.id, alice.id, '');
      expect(message).toMatchObject({ text: '', attachments: [{ id: file.id }] });
    });
  });

  describe('deleteMessage', () => {
    it('removes the text and the files of an own message for all members', async () => {
      const { alice, bob, conversationId, send, preview } = await setup();
      const file = await uploadFile(alice.id, conversationId);
      const message = await send(alice.id, 'secret', [file.id]);

      const deleted = await chat.deleteMessage(message.id, alice.id);

      expect(deleted).toMatchObject({ id: message.id, text: '', attachments: [] });
      expect(deleted.deletedAt).not.toBeNull();
      const history = await chat.listMessages(conversationId, bob.id, { limit: 10 });
      expect(history?.messages[0]).toEqual(deleted);
      expect(await preview()).toBe('Message deleted');
      expect(await media.downloadUrl(file.id, bob.id)).toBeNull();
      expect(await storage.stat(`attachments/${conversationId}/${file.id}`)).toBeNull();
    });

    it('refuses the message of another member and a message that is already deleted', async () => {
      const { alice, bob, send } = await setup();
      const message = await send(alice.id, 'mine');

      await rejects(chat.deleteMessage(message.id, bob.id), 'NOT_FOUND');
      await chat.deleteMessage(message.id, alice.id);
      await rejects(chat.deleteMessage(message.id, alice.id), 'NOT_FOUND');
    });

    it('does not count a deleted message as unread', async () => {
      const { alice, bob, conversationId, send } = await setup();
      await send(alice.id, 'one');
      const two = await send(alice.id, 'two');

      await chat.deleteMessage(two.id, alice.id);

      expect((await chat.getConversation(conversationId, bob.id))?.unreadCount).toBe(1);
    });
  });
});
