import { describe, expect, it } from 'vitest';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createMediaService } from '../src/media/service.js';
import { useTestDatabase } from './support/mongo.js';
import { useSocketServer } from './support/socketServer.js';
import { useTestStorage } from './support/storage.js';

describe('socket: messages with attachments', () => {
  useTestDatabase('socket_attachments');
  const media = createMediaService({ storage: useTestStorage('socket_attachments') });
  const server = useSocketServer('socket_attachments', { media });
  const { chat, connected, collect, waitForLength } = server;
  const users = createMongoStore();

  it('sends a message with an attachment and no text to all members', async () => {
    const [alice, bob] = await Promise.all(
      ['Alice', 'Bob'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    const created = await media.createUpload(alice!.id, {
      conversationId: conversation.id,
      fileName: 'a.txt',
      contentType: 'text/plain',
      size: 2,
    });
    await fetch(created.uploadUrl, { method: 'PUT', body: 'hi', headers: created.uploadHeaders });
    const bobInbox = collect(await connected(bob!.id), 'message:new');
    const aliceTab = await connected(alice!.id);

    const result = await aliceTab.timeout(2000).emitWithAck('message:send', {
      conversationId: conversation.id,
      text: '',
      clientId: 'c-1',
      attachmentIds: [created.attachment.id],
    });

    expect(result).toMatchObject({ ok: true, message: { attachments: [{ fileName: 'a.txt' }] } });
    await waitForLength(bobInbox, 1);
    expect(bobInbox[0]?.attachments).toHaveLength(1);

    const reused = await aliceTab.timeout(2000).emitWithAck('message:send', {
      conversationId: conversation.id,
      text: 'again',
      clientId: 'c-2',
      attachmentIds: [created.attachment.id],
    });
    expect(reused).toMatchObject({ ok: false });
  });
});
