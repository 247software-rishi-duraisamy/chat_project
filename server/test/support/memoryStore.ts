import { randomUUID } from 'node:crypto';
import {
  EmailTakenError,
  type AuthStore,
  type SessionRecord,
  type UserRecord,
} from '../../src/auth/store.js';

/** An AuthStore that keeps data in memory, for tests that do not need MongoDB. */
export function createMemoryStore(): AuthStore & {
  users: UserRecord[];
  sessions: SessionRecord[];
} {
  const users: UserRecord[] = [];
  const sessions: SessionRecord[] = [];

  return {
    users,
    sessions,
    async createUser(input) {
      if (users.some((u) => u.email === input.email)) throw new EmailTakenError();
      const user: UserRecord = { ...input, id: randomUUID(), createdAt: new Date() };
      users.push(user);
      return user;
    },
    async findUserByEmail(email) {
      return users.find((u) => u.email === email) ?? null;
    },
    async findUserById(id) {
      return users.find((u) => u.id === id) ?? null;
    },
    async updateDisplayName(id, displayName) {
      const user = users.find((u) => u.id === id);
      if (!user) return null;
      user.displayName = displayName;
      return user;
    },
    async createSession(input) {
      const session: SessionRecord = { ...input, id: randomUUID() };
      sessions.push(session);
      return session;
    },
    async findSession(id) {
      return sessions.find((s) => s.id === id) ?? null;
    },
    async rotateSession(id, tokenId, expiresAt) {
      const session = sessions.find((s) => s.id === id);
      if (session) Object.assign(session, { tokenId, expiresAt });
    },
    async deleteSession(id) {
      const index = sessions.findIndex((s) => s.id === id);
      if (index !== -1) sessions.splice(index, 1);
    },
  };
}
