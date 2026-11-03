import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { RATE_LIMITS } from '../src/rateLimit.js';
import { endSessionSockets } from '../src/socket.js';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { useTestDatabase } from './support/mongo.js';
import { useSocketServer, type ClientSocket } from './support/socketServer.js';
import { testSecrets } from './support/testApp.js';

const USER_ID = '0123456789abcdef01234567';

describe('socket: session end', () => {
  const { tokens, client, io } = useSocketServer('socket_session');

  async function connect(token: string): Promise<{ socket: ClientSocket; reasons: string[] }> {
    const socket = client(`${ACCESS_COOKIE}=${token}`);
    const reasons: string[] = [];
    socket.on('disconnect', (reason) => reasons.push(reason));
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
      socket.connect();
    });
    return { socket, reasons };
  }

  it('closes the connection when the access token expires', async () => {
    // A token that expires in one second. JWT times have whole seconds.
    const exp = Math.floor(Date.now() / 1000) + 1;
    const token = jwt.sign({ sid: 's1', exp }, testSecrets.accessSecret, {
      algorithm: 'HS256',
      subject: USER_ID,
    });
    const { socket, reasons } = await connect(token);
    expect(socket.connected).toBe(true);

    await vi.waitFor(() => expect(reasons).toEqual(['io server disconnect']), { timeout: 3000 });
  });

  it('closes the connections of an ended session only', async () => {
    const ended = await connect(tokens.signAccess(USER_ID, 'session-a'));
    const other = await connect(tokens.signAccess(USER_ID, 'session-b'));

    endSessionSockets(io(), 'session-a');

    await vi.waitFor(() => expect(ended.reasons).toEqual(['io server disconnect']));
    expect(other.socket.connected).toBe(true);
  });
});

describe('socket: rate limits', () => {
  useTestDatabase('socket_rate_limits');
  const { chat, connected } = useSocketServer('socket_rate_limits');
  const users = createMongoStore();

  it('refuses messages of a user who sends too many, with the wait time', async () => {
    const [alice, bob] = await Promise.all(
      ['Alice', 'Bob'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'h' }),
      ),
    );
    const { conversation } = (await chat.openDirect(alice!.id, bob!.id))!;
    const tab = await connected(alice!.id);
    const send = (n: number) =>
      tab.timeout(2000).emitWithAck('message:send', {
        conversationId: conversation.id,
        text: `message ${n}`,
        clientId: `c${n}`,
      });

    for (let i = 0; i < RATE_LIMITS.messageSend.limit; i++) {
      expect(await send(i)).toMatchObject({ ok: true });
    }
    const limited = await send(999);

    expect(limited).toEqual({ ok: false, error: expect.stringMatching(/^Too many requests/) });
    // A second tab of the same user has the same limit.
    const otherTab = await connected(alice!.id);
    const fromOtherTab = await otherTab.timeout(2000).emitWithAck('message:send', {
      conversationId: conversation.id,
      text: 'again',
      clientId: 'other',
    });
    expect(fromOtherTab).toMatchObject({ ok: false });
  });
});
