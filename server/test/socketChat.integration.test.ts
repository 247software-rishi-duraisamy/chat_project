import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ClientToServerEvents,
  Message,
  SendMessagePayload,
  ServerToClientEvents,
} from '@letschat/shared';
import { ACCESS_COOKIE } from '../src/auth/cookies.js';
import { createMongoStore } from '../src/auth/mongoStore.js';
import { createTokenService } from '../src/auth/tokens.js';
import { createChatStore } from '../src/chat/store.js';
import { createSocketServer, type ChatServer } from '../src/socket.js';
import { useTestDatabase } from './support/mongo.js';
import { testSecrets } from './support/testApp.js';

type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

describe('socket chat', () => {
  useTestDatabase('socket_chat');
  const tokens = createTokenService(testSecrets);
  const users = createMongoStore();
  const chat = createChatStore();
  let httpServer: HttpServer;
  let io: ChatServer;
  let url: string;
  const clients: ClientSocket[] = [];

  beforeEach(async () => {
    httpServer = createServer();
    io = createSocketServer(httpServer, { clientOrigin: '*', tokens, chat });
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    clients.splice(0).forEach((c) => c.disconnect());
    await io.close();
  });

  async function connected(userId: string): Promise<ClientSocket> {
    const socket: ClientSocket = connect(url, {
      reconnection: false,
      transports: ['websocket'],
      extraHeaders: { Cookie: `${ACCESS_COOKIE}=${tokens.signAccess(userId)}` },
    });
    clients.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.on('connect', resolve);
      socket.on('connect_error', reject);
    });
    return socket;
  }

  /** Collects the message:new events that a socket gets. */
  function inbox(socket: ClientSocket): Message[] {
    const received: Message[] = [];
    socket.on('message:new', (m) => received.push(m));
    return received;
  }

  async function setup() {
    const [alice, bob, carol] = await Promise.all(
      ['Alice', 'Bob', 'Carol'].map((name) =>
        users.createUser({ email: `${name}@example.com`, displayName: name, passwordHash: 'hash' }),
      ),
    );
    const opened = await chat.openDirect(alice!.id, bob!.id);
    return { alice: alice!, bob: bob!, carol: carol!, conversationId: opened!.conversation.id };
  }

  const send = (socket: ClientSocket, payload: SendMessagePayload) =>
    socket.timeout(2000).emitWithAck('message:send', payload);

  /** Waits until the socket server has handled the events that are on the way. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('stores the message, acknowledges it and sends it to all tabs of all members', async () => {
    const { alice, bob, carol, conversationId } = await setup();
    const aliceTab1 = await connected(alice.id);
    const aliceTab2 = await connected(alice.id);
    const bobTab = await connected(bob.id);
    const carolTab = await connected(carol.id);
    const [tab1Inbox, tab2Inbox, bobInbox, carolInbox] = [
      aliceTab1,
      aliceTab2,
      bobTab,
      carolTab,
    ].map(inbox);

    const result = await send(aliceTab1, {
      conversationId,
      text: '  hello Bob  ',
      clientId: 'c-1',
    });
    await settle();

    expect(result).toMatchObject({
      ok: true,
      message: { text: 'hello Bob', senderId: alice.id, clientId: 'c-1' },
    });
    const message = (result as { message: Message }).message;
    expect(bobInbox).toEqual([message]);
    expect(tab1Inbox).toEqual([message]);
    expect(tab2Inbox).toEqual([message]);
    expect(carolInbox).toEqual([]);

    const history = await chat.listMessages(conversationId, bob.id, { limit: 10 });
    expect(history?.messages).toEqual([message]);
  });

  it('rejects a message to a conversation that the sender is not a member of', async () => {
    const { bob, carol, conversationId } = await setup();
    const bobInbox = inbox(await connected(bob.id));
    const carolTab = await connected(carol.id);

    const result = await send(carolTab, { conversationId, text: 'let me in', clientId: 'c-1' });
    await settle();

    expect(result).toEqual({ ok: false, error: 'Conversation not found' });
    expect(bobInbox).toEqual([]);
  });

  it.each([
    ['empty text', { text: '   ' }],
    ['text that is too long', { text: 'x'.repeat(4001) }],
    ['a missing clientId', { clientId: '' }],
    ['an invalid conversation id', { conversationId: 'nope' }],
  ])('rejects %s', async (_case, change) => {
    const { alice, conversationId } = await setup();
    const socket = await connected(alice.id);

    const result = await send(socket, { conversationId, text: 'hi', clientId: 'c-1', ...change });
    expect(result).toMatchObject({ ok: false });
  });

  it('stores a resent message once and sends it again with the same id', async () => {
    const { alice, bob, conversationId } = await setup();
    const aliceTab = await connected(alice.id);
    const bobInbox = inbox(await connected(bob.id));

    const first = await send(aliceTab, { conversationId, text: 'once', clientId: 'c-1' });
    const again = await send(aliceTab, { conversationId, text: 'once', clientId: 'c-1' });
    await settle();

    expect(again).toEqual(first);
    expect(new Set(bobInbox.map((m) => m.id)).size).toBe(1);
    expect((await chat.listMessages(conversationId, bob.id, { limit: 10 }))?.messages).toHaveLength(
      1,
    );
  });

  it('rejects a reply to a message in another conversation', async () => {
    const { alice, bob, carol, conversationId } = await setup();
    const other = await chat.openDirect(alice.id, carol.id);
    const original = await chat.createMessage({
      conversationId: other!.conversation.id,
      senderId: carol.id,
      text: 'x',
    });
    const aliceTab = await connected(alice.id);

    const result = await send(aliceTab, {
      conversationId,
      text: 'reply',
      clientId: 'c-1',
      replyToId: original!.id,
    });
    expect(result).toMatchObject({ ok: false });
    expect((await chat.listMessages(conversationId, bob.id, { limit: 10 }))?.messages).toEqual([]);
  });

  it('survives a send without an acknowledgement callback', async () => {
    const { alice, bob, conversationId } = await setup();
    const aliceTab = await connected(alice.id);
    const bobInbox = inbox(await connected(bob.id));

    (aliceTab.emit as (event: string, payload: unknown) => void)('message:send', {
      conversationId,
      text: 'no ack',
      clientId: 'c-1',
    });
    await settle();

    expect(bobInbox.map((m) => m.text)).toEqual(['no ack']);
  });
});
