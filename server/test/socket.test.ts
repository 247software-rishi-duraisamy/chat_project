import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SOCKET_UNAUTHORIZED,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@letschat/shared';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createTokenService } from '../src/auth/tokens.js';
import { createChatStore } from '../src/chat/store.js';
import { createSocketServer, type ChatServer } from '../src/socket.js';
import { testSecrets } from './support/testApp.js';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

describe('socket server', () => {
  const tokens = createTokenService(testSecrets);
  let httpServer: HttpServer;
  let io: ChatServer;
  let url: string;
  const clients: ClientSocket[] = [];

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

  function connectError(socket: ClientSocket): Promise<Error> {
    return new Promise((resolve) => {
      socket.on('connect_error', resolve);
      socket.connect();
    });
  }

  beforeEach(async () => {
    httpServer = createServer();
    io = createSocketServer(httpServer, { clientOrigin: '*', tokens, chat: createChatStore() });
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    clients.splice(0).forEach((c) => c.disconnect());
    await io.close();
  });

  it('rejects a connection without an access token', async () => {
    const err = await connectError(client());
    expect(err.message).toBe(SOCKET_UNAUTHORIZED);
  });

  it('rejects a connection with an invalid access token', async () => {
    const err = await connectError(client(`${ACCESS_COOKIE}=not-a-token`));
    expect(err.message).toBe(SOCKET_UNAUTHORIZED);
  });

  it('sends a welcome event with the socket id and user id on connect', async () => {
    const socket = client(`${ACCESS_COOKIE}=${tokens.signAccess('user-1')}`);
    const welcome = new Promise<{ socketId: string; userId: string }>((resolve) =>
      socket.on('server:welcome', resolve),
    );
    socket.connect();

    const payload = await welcome;
    expect(payload.socketId).toBe(socket.id);
    expect(payload.userId).toBe('user-1');
  });

  it('acknowledges a ping with the server time', async () => {
    const socket = client(`${ACCESS_COOKIE}=${tokens.signAccess('user-1')}`);
    socket.connect();
    const reply = await socket.timeout(2000).emitWithAck('client:ping');

    expect(Number.isNaN(Date.parse(reply.serverTime))).toBe(false);
  });
});
