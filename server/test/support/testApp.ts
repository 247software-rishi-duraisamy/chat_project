import { createApp } from '../../src/app.js';
import type { AuthDeps } from '../../src/auth/routes.js';
import type { ChatNotifier } from '../../src/chat/notifier.js';
import type { MediaService } from '../../src/media/service.js';
import { createTokenService } from '../../src/auth/tokens.js';
import { createChatStore } from '../../src/chat/store.js';
import { createMemoryStore } from './memoryStore.js';

/** STUN and TURN servers for tests. */
export const testIce = {
  stunUrls: ['stun:localhost:3478'],
  turnUrls: ['turn:localhost:3478'],
  turnSecret: 'test',
};

export const testSecrets = {
  accessSecret: 'test-access-secret-that-is-at-least-32-chars',
  refreshSecret: 'test-refresh-secret-that-is-at-least-32-chars',
};

/**
 * An app with an in-memory auth store and a low bcrypt cost, so that tests run fast.
 * The chat store uses MongoDB: tests that call it need useTestDatabase.
 */
export function createTestApp(
  options: {
    isDatabaseUp?: () => boolean;
    onProfileUpdated?: AuthDeps['onProfileUpdated'];
    onLoggedOut?: AuthDeps['onLoggedOut'];
    notifier?: ChatNotifier;
    media?: MediaService;
  } = {},
) {
  const store = createMemoryStore();
  const tokens = createTokenService(testSecrets);
  const chat = createChatStore({ media: options.media });
  const app = createApp({
    clientOrigin: 'http://localhost:5173',
    isDatabaseUp: options.isDatabaseUp ?? (() => true),
    auth: {
      store,
      tokens,
      bcryptRounds: 4,
      secureCookies: false,
      onProfileUpdated: options.onProfileUpdated,
      onLoggedOut: options.onLoggedOut,
    },
    chat,
    notifier: options.notifier,
    media: options.media,
    ice: testIce,
  });
  return { app, store, tokens, chat };
}
