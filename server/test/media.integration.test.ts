import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { ATTACHMENT_MAX_BYTES, VOICE_MAX_DURATION_MS } from '@letschat/shared';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore } from '../src/chat/store.js';
import { AttachmentModel } from '../src/media/models.js';
import { AttachmentError, createMediaService } from '../src/media/service.js';
import { useTestDatabase } from './support/mongo.js';
import { useTestStorage } from './support/storage.js';

describe('media service', () => {
  useTestDatabase('media');
  const storage = useTestStorage('media');
  const media = createMediaService({ storage });
  const users = createMongoStore();
  const chat = createChatStore();

  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const direct = await chat.openDirect(alice!.id, bob!.id);
    const other = await chat.openDirect(alice!.id, carol!.id);
    return {
      alice: alice!,
      bob: bob!,
      carol: carol!,
      conversationId: direct!.conversation.id,
      otherConversationId: other!.conversation.id,
    };
  }

  const text = (content: string) => ({ contentType: 'text/plain', size: content.length, content });

  /** Asks for an upload and sends the file, as a browser does. */
  async function upload(
    userId: string,
    conversationId: string,
    file = text('hello'),
    fileName = 'notes.txt',
  ) {
    const created = await media.createUpload(userId, {
      conversationId,
      fileName,
      contentType: file.contentType,
      size: file.size,
    });
    const put = await fetch(created.uploadUrl, {
      method: 'PUT',
      body: file.content,
      headers: created.uploadHeaders,
    });
    expect(put.status).toBe(200);
    return created.attachment;
  }

  const messageId = () => new mongoose.Types.ObjectId().toString();

  async function rejects(promise: Promise<unknown>, code: AttachmentError['code']) {
    await expect(promise).rejects.toMatchObject({ name: 'AttachmentError', code });
  }

  describe('createUpload', () => {
    it('gives a member an upload address for an allowed file', async () => {
      const { alice, conversationId } = await setup();
      const attachment = await upload(alice.id, conversationId);
      expect(attachment).toMatchObject({
        fileName: 'notes.txt',
        contentType: 'text/plain',
        size: 5,
        width: null,
        durationMs: null,
      });
    });

    it('keeps only the name of a file path, without control characters', async () => {
      const { alice, conversationId } = await setup();
      const created = await media.createUpload(alice.id, {
        conversationId,
        fileName: '../../etc/pa\u0000ss\n.txt',
        contentType: 'text/plain',
        size: 1,
      });
      expect(created.attachment.fileName).toBe('pass.txt');
      await expect(
        media.createUpload(alice.id, {
          conversationId,
          fileName: 'dir/',
          contentType: 'text/plain',
          size: 1,
        }),
      ).rejects.toMatchObject({ code: 'INVALID' });
    });

    it('refuses a non-member, a type that is not allowed, and a size out of range', async () => {
      const { alice, carol, conversationId } = await setup();
      const request = { conversationId, fileName: 'x', contentType: 'text/plain', size: 10 };

      await rejects(media.createUpload(carol.id, request), 'NOT_FOUND');
      for (const contentType of ['image/svg+xml', 'text/html', 'application/x-msdownload']) {
        await rejects(media.createUpload(alice.id, { ...request, contentType }), 'INVALID');
      }
      for (const size of [0, ATTACHMENT_MAX_BYTES + 1]) {
        await rejects(media.createUpload(alice.id, { ...request, size }), 'INVALID');
      }
    });

    it('gives an address that refuses another size or another type', async () => {
      const { alice, conversationId } = await setup();
      const created = await media.createUpload(alice.id, {
        conversationId,
        fileName: 'a.txt',
        contentType: 'text/plain',
        size: 5,
      });

      const longer = await fetch(created.uploadUrl, {
        method: 'PUT',
        body: 'hello world',
        headers: created.uploadHeaders,
      });
      const html = await fetch(created.uploadUrl, {
        method: 'PUT',
        body: 'hello',
        headers: { 'Content-Type': 'text/html' },
      });
      expect([longer.status, html.status]).toEqual([403, 403]);
    });
  });

  describe('claim', () => {
    it('links uploaded files to a message, in the given order', async () => {
      const { alice, conversationId } = await setup();
      const first = await upload(alice.id, conversationId, text('one'), 'one.txt');
      const second = await upload(alice.id, conversationId, text('two!'), 'two.txt');

      const claimed = await media.claim([second.id, first.id], {
        userId: alice.id,
        conversationId,
        messageId: messageId(),
      });
      expect(claimed.map((a) => a.fileName)).toEqual(['two.txt', 'one.txt']);
    });

    it('refuses a file that was not uploaded, or that belongs to another user or conversation', async () => {
      const { alice, bob, conversationId, otherConversationId } = await setup();
      const notUploaded = await media.createUpload(alice.id, {
        conversationId,
        fileName: 'x.txt',
        contentType: 'text/plain',
        size: 3,
      });
      const alices = await upload(alice.id, conversationId);
      const elsewhere = await upload(alice.id, otherConversationId);
      const target = { userId: alice.id, conversationId, messageId: messageId() };

      await rejects(media.claim([notUploaded.attachment.id], target), 'INVALID');
      await rejects(media.claim([alices.id], { ...target, userId: bob.id }), 'INVALID');
      await rejects(media.claim([elsewhere.id], target), 'INVALID');
      await rejects(media.claim(['not-an-id'], target), 'INVALID');
    });

    it('refuses a file that another message has, and frees the files of a released message', async () => {
      const { alice, conversationId } = await setup();
      const file = await upload(alice.id, conversationId);
      const first = { userId: alice.id, conversationId, messageId: messageId() };

      await media.claim([file.id], first);
      await rejects(media.claim([file.id], { ...first, messageId: messageId() }), 'INVALID');

      await media.release(first.messageId);
      await expect(
        media.claim([file.id], { ...first, messageId: messageId() }),
      ).resolves.toHaveLength(1);
    });
  });

  describe('video', () => {
    it('accepts MP4 and WebM videos, and lets the browser play them', async () => {
      const { alice, bob, conversationId } = await setup();
      for (const contentType of ['video/mp4', 'video/webm']) {
        const video = await upload(
          alice.id,
          conversationId,
          { contentType, size: 4, content: 'film' },
          'clip',
        );
        await media.claim([video.id], { userId: alice.id, conversationId, messageId: messageId() });

        const res = await fetch((await media.downloadUrl(video.id, bob.id))!);
        expect(res.headers.get('content-type')).toBe(contentType);
        expect(res.headers.get('content-disposition')).toMatch(/^inline;/);
      }
    });
  });

  describe('audio', () => {
    it('accepts recorded voice types with their length, and lets the browser play them', async () => {
      const { alice, bob, conversationId } = await setup();
      for (const contentType of ['audio/webm', 'audio/ogg', 'audio/mp4']) {
        const created = await media.createUpload(alice.id, {
          conversationId,
          fileName: 'voice',
          contentType,
          size: 5,
          durationMs: 4200,
        });
        expect(created.attachment).toMatchObject({ contentType, durationMs: 4200 });
        await fetch(created.uploadUrl, {
          method: 'PUT',
          body: 'voice',
          headers: created.uploadHeaders,
        });
        const [claimed] = await media.claim([created.attachment.id], {
          userId: alice.id,
          conversationId,
          messageId: messageId(),
        });
        expect(claimed?.durationMs).toBe(4200);

        const res = await fetch((await media.downloadUrl(created.attachment.id, bob.id))!);
        expect(res.headers.get('content-type')).toBe(contentType);
        expect(res.headers.get('content-disposition')).toMatch(/^inline;/);
      }
    });

    it('keeps a length only for audio, as whole milliseconds up to the voice limit', async () => {
      const { alice, conversationId } = await setup();
      const durationOf = async (contentType: string, durationMs: number) =>
        (
          await media.createUpload(alice.id, {
            conversationId,
            fileName: 'x',
            contentType,
            size: 1,
            durationMs,
          })
        ).attachment.durationMs;

      expect(await durationOf('audio/webm', VOICE_MAX_DURATION_MS)).toBe(VOICE_MAX_DURATION_MS);
      expect(await durationOf('text/plain', 1000)).toBeNull();
      for (const bad of [0, -5, 1.5, VOICE_MAX_DURATION_MS + 1]) {
        expect(await durationOf('audio/webm', bad)).toBeNull();
      }
    });
  });

  describe('downloadUrl', () => {
    it('gives members a download with the stored type, inline for images only', async () => {
      const { alice, bob, conversationId } = await setup();
      const file = await upload(alice.id, conversationId, text('hello'), 'notes.txt');
      await media.claim([file.id], { userId: alice.id, conversationId, messageId: messageId() });

      const res = await fetch((await media.downloadUrl(file.id, bob.id))!);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('hello');
      expect(res.headers.get('content-type')).toBe('text/plain');
      expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="notes.txt"/);
    });

    it('refuses a non-member, and shows a file without a message to its uploader only', async () => {
      const { alice, bob, carol, conversationId } = await setup();
      const pending = await upload(alice.id, conversationId);

      expect(await media.downloadUrl(pending.id, carol.id)).toBeNull();
      expect(await media.downloadUrl(pending.id, bob.id)).toBeNull();
      expect(await media.downloadUrl(pending.id, alice.id)).toEqual(expect.any(String));
      expect(await media.downloadUrl('not-an-id', alice.id)).toBeNull();
    });
  });

  describe('removeOrphans', () => {
    it('deletes old files that no message uses, and keeps new and used files', async () => {
      const { alice, conversationId } = await setup();
      const orphan = await upload(alice.id, conversationId, text('old'), 'old.txt');
      const used = await upload(alice.id, conversationId, text('used'), 'used.txt');
      await media.claim([used.id], { userId: alice.id, conversationId, messageId: messageId() });
      const cutoff = new Date();
      const fresh = await upload(alice.id, conversationId, text('new'), 'new.txt');
      const orphanKey = (await AttachmentModel.findById(orphan.id).lean())!.key;

      const removed = await media.removeOrphans(cutoff);

      expect(removed).toBe(1);
      expect(await AttachmentModel.exists({ _id: orphan.id })).toBeNull();
      expect(await storage.stat(orphanKey)).toBeNull();
      expect(await media.downloadUrl(used.id, alice.id)).toEqual(expect.any(String));
      expect(await media.downloadUrl(fresh.id, alice.id)).toEqual(expect.any(String));
    });
  });
});
