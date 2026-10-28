import { describe, expect, it } from 'vitest';
import type { ConversationSummary, Message } from '@letschat/shared';
import { chatReducer, initialChatState, type ChatState } from '@/chat/chatReducer';

const ME = 'me';
const C1 = 'c1';
const C2 = 'c2';

function conversation(id: string, lastActivityAt: string): ConversationSummary {
  return {
    id,
    type: 'direct',
    name: null,
    members: [],
    lastMessage: null,
    lastActivityAt,
    createdAt: lastActivityAt,
  };
}

let seq = 0;
/** A server message. Ids grow like ObjectIds, so that their order is the time order. */
function message(text: string, extra: Partial<Message> = {}): Message {
  seq += 1;
  return {
    id: `id-${String(seq).padStart(4, '0')}`,
    conversationId: C1,
    senderId: 'bob',
    type: 'text',
    text,
    replyToId: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(),
    ...extra,
  };
}

function withThread(messages: Message[], nextCursor: string | null = null): ChatState {
  const state = chatReducer(initialChatState, {
    type: 'conversationsLoaded',
    conversations: [
      conversation(C1, '2026-01-01T00:00:00.000Z'),
      conversation(C2, '2026-01-02T00:00:00.000Z'),
    ],
  });
  return chatReducer(state, {
    type: 'historyLoaded',
    conversationId: C1,
    page: { messages, nextCursor },
    older: false,
  });
}

const texts = (state: ChatState, id = C1) =>
  state.threads[id]?.messages.map((m) => `${m.text}:${m.status}`);
const order = (state: ChatState) => state.conversations.map((c) => c.id);

describe('chatReducer', () => {
  it('sorts the loaded conversations by the newest activity', () => {
    const state = chatReducer(initialChatState, {
      type: 'conversationsLoaded',
      conversations: [
        conversation(C1, '2026-01-01T00:00:00.000Z'),
        conversation(C2, '2026-01-02T00:00:00.000Z'),
      ],
    });
    expect(order(state)).toEqual([C2, C1]);
    expect(state.conversationsLoaded).toBe(true);
  });

  it('adds older pages before the loaded messages', () => {
    const [m1, m2, m3] = [message('one'), message('two'), message('three')];
    let state = withThread([m2!, m3!], 'cursor');
    expect(state.threads[C1]?.nextCursor).toBe('cursor');

    state = chatReducer(state, {
      type: 'historyLoaded',
      conversationId: C1,
      page: { messages: [m1!], nextCursor: null },
      older: true,
    });
    expect(texts(state)).toEqual(['one:sent', 'two:sent', 'three:sent']);
    expect(state.threads[C1]?.nextCursor).toBeNull();
  });

  it('merges a reloaded newest page without duplicates and keeps the older messages and the cursor', () => {
    const [m1, m2, m3] = [message('one'), message('two'), message('three')];
    let state = withThread([m1!, m2!], 'older-cursor');

    state = chatReducer(state, {
      type: 'historyLoaded',
      conversationId: C1,
      page: { messages: [m2!, m3!], nextCursor: 'x' },
      older: false,
    });
    expect(texts(state)).toEqual(['one:sent', 'two:sent', 'three:sent']);
    expect(state.threads[C1]?.nextCursor).toBe('older-cursor');
  });

  it('shows a message as sending, then replaces it with the stored message', () => {
    let state = withThread([message('hi')]);
    state = chatReducer(state, {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'local-1',
      senderId: ME,
      text: 'hello',
    });
    expect(texts(state)).toEqual(['hi:sent', 'hello:sending']);

    const stored = message('hello', { senderId: ME, clientId: 'local-1' });
    state = chatReducer(state, { type: 'messageReceived', message: stored });
    expect(texts(state)).toEqual(['hi:sent', 'hello:sent']);
    expect(state.threads[C1]?.messages[1]?.id).toBe(stored.id);
  });

  it('keeps sending messages after the stored messages', () => {
    let state = withThread([message('a')]);
    state = chatReducer(state, {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'l1',
      senderId: ME,
      text: 'mine',
    });
    state = chatReducer(state, { type: 'messageReceived', message: message('from bob') });

    expect(texts(state)).toEqual(['a:sent', 'from bob:sent', 'mine:sending']);
  });

  it('marks a message as failed and sends it again with the same clientId', () => {
    let state = withThread([]);
    state = chatReducer(state, {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'l1',
      senderId: ME,
      text: 'x',
    });
    state = chatReducer(state, { type: 'messageFailed', conversationId: C1, clientId: 'l1' });
    expect(texts(state)).toEqual(['x:failed']);

    state = chatReducer(state, {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'l1',
      senderId: ME,
      text: 'x',
    });
    expect(texts(state)).toEqual(['x:sending']);
  });

  it('accepts the stored message after a failure, because the server can store it after a timeout', () => {
    let state = withThread([]);
    state = chatReducer(state, {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'l1',
      senderId: ME,
      text: 'x',
    });
    state = chatReducer(state, { type: 'messageFailed', conversationId: C1, clientId: 'l1' });
    state = chatReducer(state, {
      type: 'messageReceived',
      message: message('x', { senderId: ME, clientId: 'l1' }),
    });

    expect(texts(state)).toEqual(['x:sent']);
  });

  it('ignores a message that it already has', () => {
    const m = message('once');
    let state = withThread([m]);
    state = chatReducer(state, { type: 'messageReceived', message: m });
    expect(texts(state)).toEqual(['once:sent']);
  });

  it('does not match the clientId of another sender', () => {
    let state = withThread([]);
    state = chatReducer(state, {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'same',
      senderId: ME,
      text: 'mine',
    });
    state = chatReducer(state, {
      type: 'messageReceived',
      message: message('theirs', { clientId: 'same' }),
    });

    expect(texts(state)).toEqual(['theirs:sent', 'mine:sending']);
  });

  it('updates the last message and moves the conversation to the top', () => {
    let state = withThread([]);
    expect(order(state)).toEqual([C2, C1]);

    const m = message('new text', { createdAt: '2026-02-01T00:00:00.000Z' });
    state = chatReducer(state, { type: 'messageReceived', message: m });

    expect(order(state)).toEqual([C1, C2]);
    expect(state.conversations[0]?.lastMessage).toMatchObject({ id: m.id, preview: 'new text' });
    expect(state.conversations[0]?.lastActivityAt).toBe(m.createdAt);
  });

  it('updates the conversation list for a message in a thread that is not loaded', () => {
    let state = withThread([]);
    const m = message('elsewhere', { conversationId: C2, createdAt: '2026-03-01T00:00:00.000Z' });
    state = chatReducer(state, { type: 'messageReceived', message: m });

    expect(state.threads[C2]).toBeUndefined();
    expect(state.conversations[0]?.lastMessage?.preview).toBe('elsewhere');
  });

  it('adds or replaces a conversation with conversationUpserted', () => {
    let state = withThread([]);
    const c3 = conversation('c3', '2026-05-01T00:00:00.000Z');
    state = chatReducer(state, { type: 'conversationUpserted', conversation: c3 });
    state = chatReducer(state, { type: 'conversationUpserted', conversation: c3 });

    expect(order(state)).toEqual(['c3', C2, C1]);
  });

  it('records a failed list load, and clears the error after a successful load', () => {
    let state = chatReducer(initialChatState, { type: 'conversationsFailed' });
    expect(state).toMatchObject({ conversationsLoaded: false, conversationsError: true });

    state = chatReducer(state, { type: 'conversationsLoaded', conversations: [] });
    expect(state).toMatchObject({ conversationsLoaded: true, conversationsError: false });
  });
});
