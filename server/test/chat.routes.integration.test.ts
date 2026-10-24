import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { useTestDatabase } from './support/mongo.js';
import { createTestApp } from './support/testApp.js';

describe('chat routes', () => {
  useTestDatabase('chat_routes');
  const users = createMongoStore();
  const { app, tokens, chat } = createTestApp();

  async function login(displayName: string) {
    const user = await users.createUser({
      email: `${displayName.toLowerCase()}@example.com`,
      displayName,
      passwordHash: 'hash',
    });
    return { user, cookie: `${ACCESS_COOKIE}=${tokens.signAccess(user.id)}` };
  }

  it.each([
    ['get', '/api/users/search?q=al'],
    ['post', '/api/conversations/direct'],
    ['get', '/api/conversations'],
    ['get', `/api/conversations/${new mongoose.Types.ObjectId()}`],
    ['get', `/api/conversations/${new mongoose.Types.ObjectId()}/messages`],
  ] as const)('%s %s returns 401 without a login', async (method, path) => {
    const res = await request(app)[method](path);
    expect(res.status).toBe(401);
  });

  describe('GET /api/users/search', () => {
    it('returns matching users without their emails', async () => {
      const alice = await login('Alice');
      const bob = await login('Bob');
      const res = await request(app).get('/api/users/search?q=bo').set('Cookie', alice.cookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ users: [{ id: bob.user.id, displayName: 'Bob' }] });
    });

    it('returns 400 for a query that is too short', async () => {
      const alice = await login('Alice');
      const res = await request(app).get('/api/users/search?q=a').set('Cookie', alice.cookie);
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/conversations/direct', () => {
    it('returns 201 for a new conversation and 200 when it exists', async () => {
      const alice = await login('Alice');
      const bob = await login('Bob');

      const created = await request(app)
        .post('/api/conversations/direct')
        .set('Cookie', alice.cookie)
        .send({ userId: bob.user.id });
      const existing = await request(app)
        .post('/api/conversations/direct')
        .set('Cookie', bob.cookie)
        .send({ userId: alice.user.id });

      expect(created.status).toBe(201);
      expect(existing.status).toBe(200);
      expect(existing.body.conversation.id).toBe(created.body.conversation.id);
    });

    it('returns 400 for a conversation with yourself or an invalid id', async () => {
      const alice = await login('Alice');
      const self = await request(app)
        .post('/api/conversations/direct')
        .set('Cookie', alice.cookie)
        .send({ userId: alice.user.id });
      const invalid = await request(app)
        .post('/api/conversations/direct')
        .set('Cookie', alice.cookie)
        .send({ userId: 'nope' });

      expect(self.status).toBe(400);
      expect(invalid.status).toBe(400);
    });

    it('returns 404 when the other user does not exist', async () => {
      const alice = await login('Alice');
      const res = await request(app)
        .post('/api/conversations/direct')
        .set('Cookie', alice.cookie)
        .send({ userId: new mongoose.Types.ObjectId().toString() });
      expect(res.status).toBe(404);
    });
  });

  describe('conversations and messages', () => {
    async function setup() {
      const alice = await login('Alice');
      const bob = await login('Bob');
      const carol = await login('Carol');
      const opened = await chat.openDirect(alice.user.id, bob.user.id);
      return { alice, bob, carol, conversationId: opened!.conversation.id };
    }

    it('lists the conversations of the user', async () => {
      const { alice, carol, conversationId } = await setup();

      const mine = await request(app).get('/api/conversations').set('Cookie', alice.cookie);
      const theirs = await request(app).get('/api/conversations').set('Cookie', carol.cookie);

      expect(mine.body.conversations.map((c: { id: string }) => c.id)).toEqual([conversationId]);
      expect(theirs.body).toEqual({ conversations: [] });
    });

    it('returns 404, not 403, for a conversation of other users', async () => {
      const { bob, carol, conversationId } = await setup();

      expect(
        (await request(app).get(`/api/conversations/${conversationId}`).set('Cookie', bob.cookie))
          .status,
      ).toBe(200);
      expect(
        (await request(app).get(`/api/conversations/${conversationId}`).set('Cookie', carol.cookie))
          .status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/conversations/${conversationId}/messages`)
            .set('Cookie', carol.cookie)
        ).status,
      ).toBe(404);
      expect(
        (await request(app).get('/api/conversations/not-an-id').set('Cookie', bob.cookie)).status,
      ).toBe(404);
    });

    it('returns a page of messages and accepts the cursor', async () => {
      const { alice, bob, conversationId } = await setup();
      for (const text of ['one', 'two', 'three']) {
        await chat.createMessage({ conversationId, senderId: alice.user.id, text });
      }

      const page = await request(app)
        .get(`/api/conversations/${conversationId}/messages?limit=2`)
        .set('Cookie', bob.cookie);
      expect(page.status).toBe(200);
      expect(page.body.messages.map((m: { text: string }) => m.text)).toEqual(['two', 'three']);

      const older = await request(app)
        .get(`/api/conversations/${conversationId}/messages?limit=2&before=${page.body.nextCursor}`)
        .set('Cookie', bob.cookie);
      expect(older.body).toMatchObject({ nextCursor: null });
      expect(older.body.messages.map((m: { text: string }) => m.text)).toEqual(['one']);
    });

    it('returns 400 for an invalid limit or cursor', async () => {
      const { alice, conversationId } = await setup();
      const base = `/api/conversations/${conversationId}/messages`;

      expect((await request(app).get(`${base}?limit=0`).set('Cookie', alice.cookie)).status).toBe(
        400,
      );
      expect((await request(app).get(`${base}?limit=101`).set('Cookie', alice.cookie)).status).toBe(
        400,
      );
      expect(
        (await request(app).get(`${base}?before=nope`).set('Cookie', alice.cookie)).status,
      ).toBe(400);
    });
  });
});
