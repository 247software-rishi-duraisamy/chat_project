import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Message } from '@letschat/shared';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createChatStore } from '../src/chat/store.js';
import { createMediaService } from '../src/media/service.js';
import { RATE_LIMITS } from '../src/rateLimit.js';
import { useTestDatabase } from './support/mongo.js';
import { useTestStorage } from './support/storage.js';
import { createTestApp } from './support/testApp.js';

describe('messages with attachments', () => {
  useTestDatabase('attachments');
  const storage = useTestStorage('attachments');
  const media = createMediaService({ storage });
  const chat = createChatStore({ media });
  const users = createMongoStore();
  const { app, tokens } = createTestApp({ media });

  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const direct = await chat.openDirect(alice!.id, bob!.id);
    const as = (user: { id: string }) => `${ACCESS_COOKIE}=${tokens.signAccess(user.id)}`;
    return { alice: alice!, bob: bob!, carol: carol!, conversationId: direct!.conversation.id, as };
  }

  async function upload(userId: string, conversationId: string, fileName: string, type: string) {
    const created = await media.createUpload(userId, {
      conversationId,
      fileName,
      contentType: type,
      size: 4,
      ...(type.startsWith('image/') && { width: 640, height: 480 }),
      ...(type.startsWith('audio/') && { durationMs: 4200 }),
    });
    await fetch(created.uploadUrl, { method: 'PUT', body: 'data', headers: created.uploadHeaders });
    return created.attachment;
  }

  describe('createMessage', () => {
    it('stores the attachments with the message, also without text', async () => {
      const { alice, bob, conversationId } = await setup();
      const photo = await upload(alice.id, conversationId, 'cat.png', 'image/png');

      const message = (await chat.createMessage({
        conversationId,
        senderId: alice.id,
        text: '',
        attachmentIds: [photo.id],
      })) as Message;

      expect(message.attachments).toEqual([
        { ...photo, width: 640, height: 480, size: 4, contentType: 'image/png' },
      ]);
      const history = await chat.listMessages(conversationId, bob.id, { limit: 10 });
      expect(history?.messages[0]?.attachments).toEqual(message.attachments);
      const summary = await chat.getConversation(conversationId, bob.id);
      expect(summary?.lastMessage?.preview).toBe('📷 Photo');
    });

    it('uses the file name in the preview of a file without text', async () => {
      const { alice, bob, conversationId } = await setup();
      const file = await upload(alice.id, conversationId, 'report.pdf', 'application/pdf');
      await chat.createMessage({
        conversationId,
        senderId: alice.id,
        text: '',
        attachmentIds: [file.id],
      });
      expect((await chat.getConversation(conversationId, bob.id))?.lastMessage?.preview).toBe(
        '📎 report.pdf',
      );
    });

    it('uses "Video" in the preview of a video without text', async () => {
      const { alice, bob, conversationId } = await setup();
      const video = await upload(alice.id, conversationId, 'clip.mp4', 'video/mp4');
      await chat.createMessage({
        conversationId,
        senderId: alice.id,
        text: '',
        attachmentIds: [video.id],
      });
      expect((await chat.getConversation(conversationId, bob.id))?.lastMessage?.preview).toBe(
        '🎬 Video',
      );
    });

    it('keeps the length of a voice message, and uses "Voice message" in the preview', async () => {
      const { alice, bob, conversationId } = await setup();
      const voice = await upload(alice.id, conversationId, 'voice.webm', 'audio/webm');
      const message = (await chat.createMessage({
        conversationId,
        senderId: alice.id,
        text: '',
        attachmentIds: [voice.id],
      })) as Message;

      expect(message.attachments[0]?.durationMs).toBe(4200);
      const history = await chat.listMessages(conversationId, bob.id, { limit: 10 });
      expect(history?.messages[0]?.attachments[0]?.durationMs).toBe(4200);
      expect((await chat.getConversation(conversationId, bob.id))?.lastMessage?.preview).toBe(
        '🎤 Voice message',
      );
    });

    it('refuses a message without text and without attachments', async () => {
      const { alice, conversationId } = await setup();
      await expect(
        chat.createMessage({ conversationId, senderId: alice.id, text: '  ' }),
      ).rejects.toMatchObject({ name: 'AttachmentError', code: 'INVALID' });
    });

    it('returns the stored message for a resend, without a second claim', async () => {
      const { alice, conversationId } = await setup();
      const file = await upload(alice.id, conversationId, 'a.txt', 'text/plain');
      const input = {
        conversationId,
        senderId: alice.id,
        text: 'see file',
        clientId: 'c-1',
        attachmentIds: [file.id],
      };

      const first = await chat.createMessage(input);
      const again = await chat.createMessage(input);
      expect(again).toEqual(first);
    });

    it('frees the files when the message is refused, so that a new message can use them', async () => {
      const { alice, conversationId } = await setup();
      const file = await upload(alice.id, conversationId, 'a.txt', 'text/plain');
      const invalidReply = '0123456789abcdef01234567';

      await expect(
        chat.createMessage({
          conversationId,
          senderId: alice.id,
          text: 'x',
          attachmentIds: [file.id],
          replyToId: invalidReply,
        }),
      ).rejects.toThrow();
      const ok = await chat.createMessage({
        conversationId,
        senderId: alice.id,
        text: 'x',
        attachmentIds: [file.id],
      });
      expect(ok?.attachments).toHaveLength(1);
    });
  });

  describe('routes', () => {
    it('POST /api/uploads returns 429 after too many upload requests of one user', async () => {
      const { alice, bob, as } = await setup();
      const post = (user: { id: string }) =>
        request(app).post('/api/uploads').set('Cookie', as(user)).send({});

      for (let i = 0; i < RATE_LIMITS.upload.limit; i++) {
        expect((await post(alice)).status).toBe(400);
      }
      expect((await post(alice)).status).toBe(429);
      expect((await post(bob)).status).toBe(400);
    });

    it('POST /api/uploads returns 201 with an upload address', async () => {
      const { alice, conversationId, as } = await setup();
      const res = await request(app)
        .post('/api/uploads')
        .set('Cookie', as(alice))
        .send({ conversationId, fileName: 'a.txt', contentType: 'text/plain', size: 4 });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        attachment: { fileName: 'a.txt' },
        uploadUrl: expect.stringContaining('X-Amz-Signature'),
        uploadHeaders: { 'Content-Type': 'text/plain' },
      });
    });

    it('POST /api/uploads returns 400 for invalid input, 404 for a non-member and 401 without login', async () => {
      const { alice, carol, conversationId, as } = await setup();
      const body = { conversationId, fileName: 'a.txt', contentType: 'text/plain', size: 4 };

      const invalid = await request(app)
        .post('/api/uploads')
        .set('Cookie', as(alice))
        .send({ ...body, contentType: 'text/html' });
      const missing = await request(app)
        .post('/api/uploads')
        .set('Cookie', as(alice))
        .send({ ...body, size: undefined });
      const badLength = await request(app)
        .post('/api/uploads')
        .set('Cookie', as(alice))
        .send({ ...body, durationMs: 'long' });
      const stranger = await request(app).post('/api/uploads').set('Cookie', as(carol)).send(body);
      const anonymous = await request(app).post('/api/uploads').send(body);

      expect([
        invalid.status,
        missing.status,
        badLength.status,
        stranger.status,
        anonymous.status,
      ]).toEqual([400, 400, 400, 404, 401]);
    });

    it('GET /api/attachments/:id redirects a member to a short-lived download address', async () => {
      const { alice, bob, carol, conversationId, as } = await setup();
      const file = await upload(alice.id, conversationId, 'a.txt', 'text/plain');
      await chat.createMessage({
        conversationId,
        senderId: alice.id,
        text: '',
        attachmentIds: [file.id],
      });

      const res = await request(app).get(`/api/attachments/${file.id}`).set('Cookie', as(bob));
      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('X-Amz-Signature');
      expect(res.headers['cache-control']).toMatch(/private/);

      const stranger = await request(app)
        .get(`/api/attachments/${file.id}`)
        .set('Cookie', as(carol));
      expect(stranger.status).toBe(404);
    });
  });
});
