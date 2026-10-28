import { describe, expect, it } from 'vitest';
import { SOCKET_UNAUTHORIZED } from '@letschat/shared';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { useSocketServer, type ClientSocket } from './support/socketServer.js';

describe('socket server', () => {
  const server = useSocketServer('socket_auth');
  const { tokens, client } = server;

  function connectError(socket: ClientSocket): Promise<Error> {
    return new Promise((resolve) => {
      socket.on('connect_error', resolve);
      socket.connect();
    });
  }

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
