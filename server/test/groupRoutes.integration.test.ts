import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Message } from '@letschat/shared';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createMongoStore } from '../src/auth/mongoStore.js';
import type { ChatNotifier } from '../src/chat/notifier.js';
import { useTestDatabase } from './support/mongo.js';
import { createTestApp } from './support/testApp.js';

describe('group routes', () => {
  useTestDatabase('group_routes');
  const users = createMongoStore();

  /** A notifier that records the calls, in place of the socket server. */
  function recorder() {
    const calls = {
      messages: [] as { message: Message; to: string[] }[],
      changed: [] as { conversationId: string; to: string[] }[],
      removed: [] as { conversationId: string; to: string[] }[],
    };
    const notifier: ChatNotifier = {
      messageCreated: (message, to) => calls.messages.push({ message, to: [...to].sort() }),
      conversationChanged: (conversationId, to) =>
        calls.changed.push({ conversationId, to: [...to].sort() }),
      conversationRemoved: (conversationId, to) =>
        calls.removed.push({ conversationId, to: [...to].sort() }),
    };
    return { calls, notifier };
  }

  async function setup() {
    const { calls, notifier } = recorder();
    const { app, tokens } = createTestApp({ notifier });
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const as = (user: { id: string }) => `${ACCESS_COOKIE}=${tokens.signAccess(user.id)}`;
    return { app, calls, alice: alice!, bob: bob!, carol: carol!, as };
  }

  const ids = (...users: { id: string }[]) => users.map((u) => u.id).sort();

  it('creates a group, returns 201 and tells all members', async () => {
    const { app, calls, alice, bob, as } = await setup();
    const res = await request(app)
      .post('/api/conversations/group')
      .set('Cookie', as(alice))
      .send({ name: 'Team', memberIds: [bob.id] });

    expect(res.status).toBe(201);
    expect(res.body.conversation).toMatchObject({ type: 'group', name: 'Team' });
    expect(calls.messages).toEqual([
      { message: expect.objectContaining({ type: 'system' }), to: ids(alice, bob) },
    ]);
    expect(calls.changed).toEqual([
      { conversationId: res.body.conversation.id, to: ids(alice, bob) },
    ]);
  });

  it.each([
    ['an empty name', { name: '  ', memberIds: ['0123456789abcdef01234567'] }],
    ['no members', { name: 'Team', memberIds: [] }],
    ['an invalid member id', { name: 'Team', memberIds: ['nope'] }],
    ['an unknown member', { name: 'Team', memberIds: ['0123456789abcdef01234567'] }],
  ])('returns 400 for %s', async (_case, body) => {
    const { app, alice, as } = await setup();
    const res = await request(app)
      .post('/api/conversations/group')
      .set('Cookie', as(alice))
      .send(body);
    expect(res.status).toBe(400);
  });

  async function team() {
    const s = await setup();
    const res = await request(s.app)
      .post('/api/conversations/group')
      .set('Cookie', s.as(s.alice))
      .send({ name: 'Team', memberIds: [s.bob.id] });
    s.calls.messages.length = 0;
    s.calls.changed.length = 0;
    return { ...s, groupId: res.body.conversation.id as string };
  }

  it('renames the group for an admin, and returns 403 for a normal member', async () => {
    const { app, alice, bob, as, groupId } = await team();

    const ok = await request(app)
      .patch(`/api/conversations/${groupId}`)
      .set('Cookie', as(alice))
      .send({ name: 'Renamed' });
    expect(ok.status).toBe(200);
    expect(ok.body.conversation.name).toBe('Renamed');

    const forbidden = await request(app)
      .patch(`/api/conversations/${groupId}`)
      .set('Cookie', as(bob))
      .send({ name: 'Mine' });
    expect(forbidden.status).toBe(403);
  });

  it('returns 404 for a group of other users, and 400 for a direct conversation', async () => {
    const { app, carol, alice, bob, as, groupId } = await team();

    const notMember = await request(app)
      .patch(`/api/conversations/${groupId}`)
      .set('Cookie', as(carol))
      .send({ name: 'X' });
    expect(notMember.status).toBe(404);

    const direct = await request(app)
      .post('/api/conversations/direct')
      .set('Cookie', as(alice))
      .send({ userId: bob.id });
    const notGroup = await request(app)
      .patch(`/api/conversations/${direct.body.conversation.id}`)
      .set('Cookie', as(alice))
      .send({ name: 'X' });
    expect(notGroup.status).toBe(400);
  });

  it('adds a member and tells the new member too', async () => {
    const { app, calls, alice, bob, carol, as, groupId } = await team();
    const res = await request(app)
      .post(`/api/conversations/${groupId}/members`)
      .set('Cookie', as(alice))
      .send({ userIds: [carol.id] });

    expect(res.status).toBe(200);
    expect(calls.changed).toEqual([{ conversationId: groupId, to: ids(alice, bob, carol) }]);
    expect(calls.messages[0]?.to).toEqual(ids(alice, bob, carol));
  });

  it('removes a member, and tells the removed member that the group is gone', async () => {
    const { app, calls, alice, bob, as, groupId } = await team();
    const res = await request(app)
      .delete(`/api/conversations/${groupId}/members/${bob.id}`)
      .set('Cookie', as(alice));

    expect(res.status).toBe(200);
    expect(calls.removed).toEqual([{ conversationId: groupId, to: [bob.id] }]);
    expect(calls.messages[0]?.to).toEqual([alice.id]);
  });

  it('returns 204 when you leave a group', async () => {
    const { app, calls, bob, as, groupId } = await team();
    const res = await request(app)
      .delete(`/api/conversations/${groupId}/members/${bob.id}`)
      .set('Cookie', as(bob));

    expect(res.status).toBe(204);
    expect(calls.removed).toEqual([{ conversationId: groupId, to: [bob.id] }]);
  });

  it('changes a role for the owner, and returns 400 for the owner role', async () => {
    const { app, alice, bob, as, groupId } = await team();
    const path = `/api/conversations/${groupId}/members/${bob.id}`;

    const ok = await request(app).patch(path).set('Cookie', as(alice)).send({ role: 'admin' });
    expect(ok.status).toBe(200);
    expect(ok.body.conversation.members.find((m: { id: string }) => m.id === bob.id).role).toBe(
      'admin',
    );

    const owner = await request(app).patch(path).set('Cookie', as(alice)).send({ role: 'owner' });
    expect(owner.status).toBe(400);
  });

  it('returns 401 without a login', async () => {
    const { app } = await setup();
    const id = new mongoose.Types.ObjectId().toString();
    expect((await request(app).post('/api/conversations/group').send({})).status).toBe(401);
    expect((await request(app).delete(`/api/conversations/${id}/members/${id}`)).status).toBe(401);
  });
});
