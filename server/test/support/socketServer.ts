import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { ClientToServerEvents, ServerToClientEvents } from '@letschat/shared';
import { ACCESS_COOKIE } from '../../src/auth/cookies.js';
import { createTokenService } from '../../src/auth/tokens.js';
import { createChatStore } from '../../src/chat/store.js';
import type { MediaService } from '../../src/media/service.js';
import { createPresenceService, type PresenceService } from '../../src/presence/service.js';
import { createPresenceTracker } from '../../src/presence/tracker.js';
import { createSocketServer, type ChatServer } from '../../src/socket.js';
import { useTestRedis } from './redis.js';
import { testSecrets } from './testApp.js';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * Starts a socket server on a free port before each test, with Redis presence and no offline wait.
 * Tests that create users or conversations also need useTestDatabase.
 */
export function useSocketServer(name: string, options: { media?: MediaService } = {}) {
  const redis = useTestRedis(name);
  const tokens = createTokenService(testSecrets);
  const chat = createChatStore({ media: options.media });
  const clients: ClientSocket[] = [];
  let io: ChatServer;
  let presence: PresenceService;
  let url: string;

  beforeEach(async () => {
    const httpServer = createServer();
    presence = createPresenceService({
      tracker: createPresenceTracker(redis.client(), { prefix: redis.prefix, socketTtlMs: 60_000 }),
      chat,
      offlineGraceMs: 0,
    });
    io = createSocketServer(httpServer, { clientOrigin: '*', tokens, chat, presence });
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    clients.splice(0).forEach((c) => c.disconnect());
    await io.close();
    await presence.stop();
  });

  /** A client that is not connected yet. */
  function client(cookie?: string): ClientSocket {
    const socket: ClientSocket = connect(url, {
      autoConnect: false,
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: cookie ? { Cookie: cookie } : {},
    });
    clients.push(socket);
    return socket;
  }

  /** A connected client of the user. */
  async function connected(userId: string): Promise<ClientSocket> {
    const socket = client(`${ACCESS_COOKIE}=${tokens.signAccess(userId)}`);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
      socket.connect();
    });
    return socket;
  }

  /** Collects the events of one type that a socket gets. */
  function collect<E extends keyof ServerToClientEvents>(
    socket: ClientSocket,
    event: E,
  ): Parameters<ServerToClientEvents[E]>[0][] {
    const received: Parameters<ServerToClientEvents[E]>[0][] = [];
    (socket.on as (e: string, fn: (payload: unknown) => void) => void)(event, (payload) =>
      received.push(payload as Parameters<ServerToClientEvents[E]>[0]),
    );
    return received;
  }

  /** Waits until a list of received events has the expected length. */
  const waitForLength = (list: unknown[], length: number) =>
    vi.waitFor(() => expect(list).toHaveLength(length));

  return {
    tokens,
    chat,
    io: () => io,
    presence: () => presence,
    client,
    connected,
    collect,
    waitForLength,
  };
}
