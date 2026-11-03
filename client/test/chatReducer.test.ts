import { describe, expect, it } from 'vitest';
import type { ConversationSummary, Message } from '@letschat/shared';
import { chatReducer, createChatState, type ChatState } from '@/chat/chatReducer';

const ME = 'me';
const C1 = 'c1';
const C2 = 'c2';

function conversation(id: string, lastActivityAt: string): ConversationSummary {
  return {
    id,
    type: 'direct',
    name: null,
    members: [
      { id: ME, displayName: 'Me', role: 'member', lastReadId: null },
      { id: 'bob', displayName: 'Bob', role: 'member', lastReadId: null },
    ],
    lastMessage: null,
    lastActivityAt,
    createdAt: lastActivityAt,
    unreadCount: 0,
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
    replyTo: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)).toISOString(),
    attachments: [],
    reactions: [],
    ...extra,
  };
}

function withThread(messages: Message[], nextCursor: string | null = null): ChatState {
  const state = chatReducer(createChatState(ME), {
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
    const state = chatReducer(createChatState(ME), {
      type: 'conversationsLoaded',
      conversations: [
        conversation(C1, '2026-01-01T00:00:00.000Z'),
        conversation(C2, '2026-01-02T00:00:00.000Z'),
      ],
    });
    expect(order(state)).toEqual([C2, C1]);
    expect(state.conversationsLoaded).toBe(true);
  });

  describe('after a reconnect', () => {
    it('replaces the thread when the newest page does not reach the loaded messages', () => {
      const old = message('old');
      let state = withThread([old]);
      state = chatReducer(state, {
        type: 'messageSending',
        conversationId: C1,
        clientId: 'x',
        senderId: ME,
        text: 'unsent',
      });
      const missed = message('missed');
      const newest = message('newest');

      state = chatReducer(state, {
        type: 'historyLoaded',
        conversationId: C1,
        page: { messages: [newest], nextCursor: newest.id },
        older: false,
      });

      // "missed" is between the pages, so the old message must go. The unsent message stays.
      expect(texts(state)).toEqual(['newest:sent', 'unsent:sending']);
      expect(state.threads[C1]?.nextCursor).toBe(newest.id);
      expect(missed.id < newest.id).toBe(true);
    });

    it('keeps the loaded messages when the newest page reaches them, with the server copy', () => {
      const first = message('first');
      const second = message('second');
      let state = withThread([first, second], 'older-cursor');

      state = chatReducer(state, {
        type: 'historyLoaded',
        conversationId: C1,
        page: {
          messages: [{ ...second, text: 'edited' }, message('third')],
          nextCursor: second.id,
        },
        older: false,
      });

      expect(texts(state)).toEqual(['first:sent', 'edited:sent', 'third:sent']);
      expect(state.threads[C1]?.nextCursor).toBe('older-cursor');
    });

    it('forgets the threads of the other conversations', () => {
      let state = withThread([message('one')]);
      state = chatReducer(state, {
        type: 'historyLoaded',
        conversationId: C2,
        page: { messages: [message('two', { conversationId: C2 })], nextCursor: null },
        older: false,
      });

      state = chatReducer(state, { type: 'threadsReset', keepId: C1 });

      expect(Object.keys(state.threads)).toEqual([C1]);
    });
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
    let state = chatReducer(createChatState(ME), { type: 'conversationsFailed' });
    expect(state).toMatchObject({ conversationsLoaded: false, conversationsError: true });

    state = chatReducer(state, { type: 'conversationsLoaded', conversations: [] });
    expect(state).toMatchObject({ conversationsLoaded: true, conversationsError: false });
  });

  describe('read state and unread counts', () => {
    const c1 = (state: ChatState) => state.conversations.find((c) => c.id === C1)!;
    const lastReadOf = (state: ChatState, userId: string) =>
      c1(state).members.find((m) => m.id === userId)?.lastReadId;

    it('counts a new message from another member, but not your own message or a repeat', () => {
      let state = withThread([]);
      const fromBob = message('hi');
      state = chatReducer(state, { type: 'messageReceived', message: fromBob });
      state = chatReducer(state, { type: 'messageReceived', message: fromBob });
      state = chatReducer(state, {
        type: 'messageReceived',
        message: message('mine', { senderId: ME }),
      });

      expect(c1(state).unreadCount).toBe(1);
    });

    it('lowers the unread count when you read, using the loaded messages', () => {
      const [a, b, c] = [message('a'), message('b'), message('c')];
      let state = withThread([a, b, c]);
      state = chatReducer(state, {
        type: 'conversationsLoaded',
        conversations: [
          { ...c1(state), unreadCount: 3, lastMessage: { ...c1(state).lastMessage!, id: c.id } },
        ],
      });

      state = chatReducer(state, {
        type: 'conversationRead',
        conversationId: C1,
        userId: ME,
        lastReadId: b.id,
      });
      expect(c1(state).unreadCount).toBe(1);
      state = chatReducer(state, {
        type: 'conversationRead',
        conversationId: C1,
        userId: ME,
        lastReadId: c.id,
      });
      expect(c1(state).unreadCount).toBe(0);
    });

    it('moves the read position of a member forward, never back', () => {
      const [a, b] = [message('a'), message('b')];
      let state = withThread([a, b]);
      state = chatReducer(state, {
        type: 'conversationRead',
        conversationId: C1,
        userId: 'bob',
        lastReadId: b.id,
      });
      state = chatReducer(state, {
        type: 'conversationRead',
        conversationId: C1,
        userId: 'bob',
        lastReadId: a.id,
      });

      expect(lastReadOf(state, 'bob')).toBe(b.id);
    });

    it('treats a new message as read by its sender', () => {
      let state = withThread([]);
      const mine = message('mine', { senderId: ME });
      state = chatReducer(state, { type: 'messageReceived', message: mine });

      expect(lastReadOf(state, ME)).toBe(mine.id);
    });

    it('changes the display name of a user in all conversations', () => {
      let state = withThread([]);
      state = chatReducer(state, {
        type: 'userUpdated',
        user: { id: 'bob', displayName: 'Robert' },
      });

      expect(
        state.conversations.map((c) => c.members.find((m) => m.id === 'bob')?.displayName),
      ).toEqual(['Robert', 'Robert']);
    });
  });

  describe('groups', () => {
    it('does not count a system message as unread', () => {
      let state = withThread([]);
      state = chatReducer(state, {
        type: 'messageReceived',
        message: message('Bob added Carol', { type: 'system' }),
      });
      expect(state.conversations.find((c) => c.id === C1)?.unreadCount).toBe(0);
    });

    it('removes a conversation and its messages', () => {
      let state = withThread([message('hi')]);
      state = chatReducer(state, { type: 'conversationRemoved', conversationId: C1 });

      expect(order(state)).toEqual([C2]);
      expect(state.threads[C1]).toBeUndefined();
    });
  });

  it('shows the attachments of a message that is still sending', () => {
    const attachment = {
      id: 'a1',
      fileName: 'cat.png',
      contentType: 'image/png',
      size: 10,
      width: 4,
      height: 3,
      durationMs: null,
    };
    const state = chatReducer(withThread([]), {
      type: 'messageSending',
      conversationId: C1,
      clientId: 'x',
      senderId: ME,
      text: '',
      attachments: [attachment],
    });
    expect(state.threads[C1]?.messages[0]?.attachments).toEqual([attachment]);
  });

  describe('edited and deleted messages', () => {
    it('replaces the message and the preview when the last message changes', () => {
      const first = message('first');
      const last = message('helo');
      let state = withThread([first]);
      state = chatReducer(state, { type: 'messageReceived', message: last });

      const edited = { ...last, text: 'hello', editedAt: '2026-01-03T00:00:00.000Z' };
      state = chatReducer(state, { type: 'messageUpdated', message: edited });
      expect(texts(state)).toEqual(['first:sent', 'hello:sent']);
      expect(state.threads[C1]?.messages[1]?.editedAt).toBe(edited.editedAt);
      expect(state.conversations.find((c) => c.id === C1)?.lastMessage?.preview).toBe('hello');

      const deleted = { ...last, text: '', deletedAt: '2026-01-04T00:00:00.000Z' };
      state = chatReducer(state, { type: 'messageUpdated', message: deleted });
      expect(state.conversations.find((c) => c.id === C1)?.lastMessage?.preview).toBe(
        'Message deleted',
      );
    });

    it('keeps the preview and the unread count when an older message changes', () => {
      const old = message('old');
      let state = withThread([old]);
      state = chatReducer(state, { type: 'messageReceived', message: message('new') });
      const before = state.conversations.find((c) => c.id === C1)!;

      state = chatReducer(state, {
        type: 'messageUpdated',
        message: { ...old, text: 'old, edited' },
      });

      const after = state.conversations.find((c) => c.id === C1)!;
      expect(after.lastMessage?.preview).toBe('new');
      expect(after.unreadCount).toBe(before.unreadCount);
      expect(texts(state)).toEqual(['old, edited:sent', 'new:sent']);
    });

    it('shows the attachment in the preview of a new message without text', () => {
      let state = withThread([]);
      state = chatReducer(state, {
        type: 'messageReceived',
        message: message('', {
          attachments: [
            {
              id: 'a1',
              fileName: 'cat.png',
              contentType: 'image/png',
              size: 1,
              width: null,
              height: null,
              durationMs: null,
            },
          ],
        }),
      });
      expect(state.conversations.find((c) => c.id === C1)?.lastMessage?.preview).toBe('📷 Photo');
    });
  });

  describe('replies', () => {
    it('keeps the reply preview of a message that is still sending', () => {
      const original = message('question?');
      let state = withThread([original]);
      const replyTo = { id: original.id, senderId: 'bob', preview: 'question?', deleted: false };

      state = chatReducer(state, {
        type: 'messageSending',
        conversationId: C1,
        clientId: 'l1',
        senderId: ME,
        text: 'answer',
        replyTo,
      });

      expect(state.threads[C1]?.messages[1]).toMatchObject({ replyToId: original.id, replyTo });
    });

    it('updates the quote in replies when the original is edited or deleted', () => {
      const original = message('helo');
      const reply = message('hi', {
        senderId: ME,
        replyToId: original.id,
        replyTo: { id: original.id, senderId: 'bob', preview: 'helo', deleted: false },
      });
      let state = withThread([original, reply]);

      state = chatReducer(state, {
        type: 'messageUpdated',
        message: { ...original, text: 'hello', editedAt: '2026-01-03T00:00:00.000Z' },
      });
      expect(state.threads[C1]?.messages[1]?.replyTo).toMatchObject({ preview: 'hello' });

      state = chatReducer(state, {
        type: 'messageUpdated',
        message: { ...original, text: '', deletedAt: '2026-01-04T00:00:00.000Z' },
      });
      expect(state.threads[C1]?.messages[1]?.replyTo).toEqual({
        id: original.id,
        senderId: 'bob',
        preview: 'Message deleted',
        deleted: true,
      });
    });
  });
});
