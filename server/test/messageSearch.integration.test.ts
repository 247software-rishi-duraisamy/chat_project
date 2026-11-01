import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Message, MessageSearchResponse } from '@letschat/shared';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { useTestDatabase } from './support/mongo.js';
import { createTestApp } from './support/testApp.js';

describe('message search', () => {
  useTestDatabase('message_search');
  const { app, tokens, chat } = createTestApp();
  const users = createMongoStore();

  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const ab = (await chat.openDirect(alice!.id, bob!.id))!.conversation.id;
    const bc = (await chat.openDirect(bob!.id, carol!.id))!.conversation.id;
    const send = async (conversationId: string, senderId: string, text: string) =>
      (await chat.createMessage({ conversationId, senderId, text })) as Message;
    return { alice: alice!, bob: bob!, carol: carol!, ab, bc, send };
  }

  const texts = (messages: Message[]) => messages.map((m) => m.text);

  it('finds messages in all your conversations, newest first, with any letter case', async () => {
    const { alice, bob, carol, ab, bc, send } = await setup();
    await send(ab, alice.id, 'Pizza at 8?');
    await send(ab, bob.id, 'no thanks');
    await send(bc, carol.id, 'I love PIZZA');

    const result = await chat.searchMessages(bob.id, 'pizza', { limit: 20 });

    expect(texts(result.messages)).toEqual(['I love PIZZA', 'Pizza at 8?']);
    expect(result.nextCursor).toBeNull();
  });

  it('does not find messages of conversations that you are not in', async () => {
    const { alice, bob, carol, bc, send } = await setup();
    await send(bc, carol.id, 'secret pizza plan');

    expect((await chat.searchMessages(alice.id, 'pizza', { limit: 20 })).messages).toEqual([]);
    expect((await chat.searchMessages(bob.id, 'pizza', { limit: 20 })).messages).toHaveLength(1);
  });

  it('skips deleted and system messages, and treats the query as plain text', async () => {
    const { alice, bob, ab, send } = await setup();
    const gone = await send(ab, alice.id, 'pizza to delete');
    await chat.deleteMessage(gone.id, alice.id);
    await chat.createSystemMessage(ab, alice.id, 'Alice named the group pizza');
    await send(ab, bob.id, 'price: $5.00 (pizza)');

    expect(texts((await chat.searchMessages(bob.id, 'pizza', { limit: 20 })).messages)).toEqual([
      'price: $5.00 (pizza)',
    ]);
    expect(texts((await chat.searchMessages(bob.id, '$5.00 (', { limit: 20 })).messages)).toEqual([
      'price: $5.00 (pizza)',
    ]);
    expect((await chat.searchMessages(bob.id, '.*', { limit: 20 })).messages).toEqual([]);
  });

  it('pages through the results with the cursor', async () => {
    const { alice, ab, send } = await setup();
    for (const n of [1, 2, 3]) await send(ab, alice.id, `note ${n}`);

    const first = await chat.searchMessages(alice.id, 'note', { limit: 2 });
    expect(texts(first.messages)).toEqual(['note 3', 'note 2']);
    const second = await chat.searchMessages(alice.id, 'note', {
      limit: 2,
      before: first.nextCursor!,
    });
    expect(texts(second.messages)).toEqual(['note 1']);
    expect(second.nextCursor).toBeNull();
  });

  describe('GET /api/messages/search', () => {
    const cookie = (userId: string) => `${ACCESS_COOKIE}=${tokens.signAccess(userId)}`;

    it('returns the matching messages of the user', async () => {
      const { alice, bob, ab, send } = await setup();
      const message = await send(ab, alice.id, 'See you at the station');

      const res = await request(app)
        .get('/api/messages/search?q=station')
        .set('Cookie', cookie(bob.id));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        messages: [message],
        nextCursor: null,
      } satisfies MessageSearchResponse);
    });

    it('returns 400 for a short query or a bad cursor, and 401 without a login', async () => {
      const { bob } = await setup();
      const short = await request(app)
        .get('/api/messages/search?q=s')
        .set('Cookie', cookie(bob.id));
      const badCursor = await request(app)
        .get('/api/messages/search?q=station&before=x')
        .set('Cookie', cookie(bob.id));
      const anonymous = await request(app).get('/api/messages/search?q=station');

      expect([short.status, badCursor.status, anonymous.status]).toEqual([400, 400, 401]);
    });
  });
});
