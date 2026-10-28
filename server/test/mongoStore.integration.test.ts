import { describe, expect, it } from 'vitest';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { EmailTakenError } from '../src/auth/store.js';
import { useTestDatabase } from './support/mongo.js';

describe('MongoDB auth store', () => {
  useTestDatabase('auth');
  const store = createMongoStore();

  const input = { email: 'alice@example.com', displayName: 'Alice', passwordHash: 'hash' };

  it('creates a user and finds it by email and by id', async () => {
    const created = await store.createUser(input);

    expect(created).toMatchObject(input);
    expect(created.createdAt).toBeInstanceOf(Date);
    expect(await store.findUserByEmail(input.email)).toEqual(created);
    expect(await store.findUserById(created.id)).toEqual(created);
  });

  it('throws EmailTakenError for a duplicate email', async () => {
    await store.createUser(input);
    await expect(store.createUser(input)).rejects.toBeInstanceOf(EmailTakenError);
  });

  it('returns null for an id that is not a valid ObjectId', async () => {
    expect(await store.findUserById('not-an-object-id')).toBeNull();
    expect(await store.findSession('not-an-object-id')).toBeNull();
  });

  it('creates, rotates and deletes a session', async () => {
    const user = await store.createUser(input);
    const expiresAt = new Date(Date.now() + 60_000);
    const session = await store.createSession({ userId: user.id, tokenId: 't1', expiresAt });

    expect(await store.findSession(session.id)).toEqual(session);

    const later = new Date(Date.now() + 120_000);
    await store.rotateSession(session.id, 't2', later);
    expect(await store.findSession(session.id)).toMatchObject({ tokenId: 't2', expiresAt: later });

    await store.deleteSession(session.id);
    expect(await store.findSession(session.id)).toBeNull();
  });

  it('changes the display name and returns the changed user', async () => {
    const user = await store.createUser(input);
    const changed = await store.updateDisplayName(user.id, 'Alice Smith');

    expect(changed).toMatchObject({ id: user.id, displayName: 'Alice Smith', email: input.email });
    expect((await store.findUserById(user.id))?.displayName).toBe('Alice Smith');
    expect(await store.updateDisplayName('not-an-object-id', 'x')).toBeNull();
  });
});
