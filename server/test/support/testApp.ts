import { createApp } from '../../src/app.js';
import { createTokenService } from '../../src/auth/tokens.js';
import { createMemoryStore } from './memoryStore.js';

export const testSecrets = {
  accessSecret: 'test-access-secret-that-is-at-least-32-chars',
  refreshSecret: 'test-refresh-secret-that-is-at-least-32-chars',
};

/** An app with an in-memory store and a low bcrypt cost, so that tests run fast. */
export function createTestApp(options: { isDatabaseUp?: () => boolean } = {}) {
  const store = createMemoryStore();
  const tokens = createTokenService(testSecrets);
  const app = createApp({
    clientOrigin: 'http://localhost:5173',
    isDatabaseUp: options.isDatabaseUp ?? (() => true),
    auth: { store, tokens, bcryptRounds: 4, secureCookies: false },
  });
  return { app, store, tokens };
}
