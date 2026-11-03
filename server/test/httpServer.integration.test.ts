import type { AddressInfo } from 'node:net';
import { io as connect } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createTokenService } from '../src/auth/tokens.js';
import { createChatStore } from '../src/chat/store.js';
import { createHttpServer } from '../src/httpServer.js';
import { createPresenceService, type PresenceService } from '../src/presence/service.js';
import { createPresenceTracker } from '../src/presence/tracker.js';
import { createMemoryStore } from './support/memoryStore.js';
import { useTestRedis } from './support/redis.js';
import { testIce, testSecrets } from './support/testApp.js';

describe('HTTP server with the API and Socket.IO on one port', () => {
  const redis = useTestRedis('http_server');
  const tokens = createTokenService(testSecrets);
  let servers: ReturnType<typeof createHttpServer>;
  let presence: PresenceService;
  let url: string;

  beforeEach(async () => {
    const chat = createChatStore();
    presence = createPresenceService({
      tracker: createPresenceTracker(redis.client(), { prefix: redis.prefix, socketTtlMs: 60_000 }),
      chat,
      offlineGraceMs: 0,
    });
    servers = createHttpServer({
      clientOrigin: '*',
      isDatabaseUp: () => true,
      auth: { store: createMemoryStore(), tokens, bcryptRounds: 4, secureCookies: false },
      chat,
      presence,
      ice: testIce,
    });
    await new Promise<void>((resolve) => servers.httpServer.listen(0, resolve));
    url = `http://localhost:${(servers.httpServer.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    await servers.io.close();
    await presence.stop();
  });

  // Browsers start Socket.IO with HTTP polling. Only Socket.IO may answer those requests.
  it('connects a polling Socket.IO client and still answers API requests', async () => {
    const socket = connect(url, {
      transports: ['polling'],
      reconnection: false,
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${tokens.signAccess('user-1')}` },
    });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.on('connect', resolve);
        socket.on('connect_error', reject);
      });
      const pong = await socket.timeout(2000).emitWithAck('client:ping');
      expect(pong.serverTime).toEqual(expect.any(String));

      const health = await fetch(`${url}/api/health`);
      expect(health.status).toBe(200);
    } finally {
      socket.disconnect();
    }
  });
});
