import { act, renderHook, waitFor } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ConversationSummary,
  Message,
  SendMessagePayload,
  SendMessageResult,
} from '@letschat/shared';
import { useChat } from '@/chat/useChat';
import { ApiRequestError } from '@/lib/api';
import { chatApi } from '@/lib/chatApi';
import type { ChatSocket } from '@/lib/socket';

vi.mock('@/lib/chatApi', () => ({
  chatApi: {
    listConversations: vi.fn(),
    listMessages: vi.fn(),
    searchUsers: vi.fn(),
    openDirect: vi.fn(),
    getConversation: vi.fn(),
    createGroup: vi.fn(),
  },
}));

type Ack = (err: Error | null, result?: SendMessageResult) => void;

/**
 * A socket without a server. serverEmit() gives the hook an event from the server.
 * emitted records the events without an acknowledgement that the hook sends to the server.
 */
function fakeSocket() {
  const emitter = new EventEmitter();
  const sent: { event: string; payload: SendMessagePayload; ack: Ack }[] = [];
  const emitted: { event: string; payload: unknown }[] = [];
  const serverEmit = (event: string, ...args: unknown[]) =>
    EventEmitter.prototype.emit.call(emitter, event, ...args);
  const socket = Object.assign(emitter, {
    timeout: () => ({
      emit: (event: string, payload: SendMessagePayload, ack: Ack) =>
        sent.push({ event, payload, ack }),
    }),
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      return true;
    },
  });
  return { socket: socket as unknown as ChatSocket, sent, emitted, serverEmit };
}

const conversation: ConversationSummary = {
  id: 'c1',
  type: 'direct',
  name: null,
  members: [
    { id: 'me', displayName: 'Me', role: 'member', lastReadId: null },
    { id: 'bob', displayName: 'Bob', role: 'member', lastReadId: null },
  ],
  lastMessage: null,
  lastActivityAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  unreadCount: 0,
};

function stored(payload: SendMessagePayload): Message {
  return {
    id: 'm-1',
    conversationId: payload.conversationId,
    senderId: 'me',
    type: 'text',
    text: payload.text,
    replyToId: null,
    replyTo: null,
    clientId: payload.clientId,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-01-02T00:00:00.000Z',
    attachments: [],
    reactions: [],
  };
}

async function setup() {
  const { socket, sent, emitted, serverEmit } = fakeSocket();
  const hook = renderHook(({ selectedId }) => useChat(socket, 'me', selectedId), {
    initialProps: { selectedId: null as string | null },
  });
  await waitFor(() => expect(hook.result.current.state.conversationsLoaded).toBe(true));
  return { ...hook, sent, emitted, serverEmit };
}

const statuses = (result: { current: ReturnType<typeof useChat> }) =>
  result.current.state.threads.c1?.messages.map((m) => `${m.text}:${m.status}`);

describe('useChat', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(chatApi.listConversations).mockResolvedValue({ conversations: [conversation] });
    vi.mocked(chatApi.listMessages).mockResolvedValue({ messages: [], nextCursor: null });
  });

  it('loads the conversations, and the history when a conversation is selected', async () => {
    const { result, rerender } = await setup();
    expect(result.current.state.conversations).toEqual([conversation]);

    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));
    expect(chatApi.listMessages).toHaveBeenCalledWith('c1', {});
  });

  it('sends a message and marks it as sent when the server acknowledges it', async () => {
    const { result, rerender, sent } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));

    act(() => result.current.send('hello'));
    expect(statuses(result)).toEqual(['hello:sending']);
    expect(sent[0]).toMatchObject({
      event: 'message:send',
      payload: { conversationId: 'c1', text: 'hello' },
    });

    act(() => sent[0]!.ack(null, { ok: true, message: stored(sent[0]!.payload) }));
    expect(statuses(result)).toEqual(['hello:sent']);
  });

  it('sends the ids of the attachments, and retries a failed message with them', async () => {
    const { result, rerender, sent } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));
    const attachment = {
      id: 'a1',
      fileName: 'a.pdf',
      contentType: 'application/pdf',
      size: 9,
      width: null,
      height: null,
      durationMs: null,
    };

    act(() => result.current.send('', [attachment]));
    expect(sent[0]?.payload).toMatchObject({ text: '', attachmentIds: ['a1'] });

    act(() => sent[0]!.ack(new Error('operation has timed out')));
    act(() => result.current.retry('c1', sent[0]!.payload.clientId));
    expect(sent[1]?.payload).toEqual(sent[0]?.payload);
  });

  it('marks a message as failed after a timeout and retries it with the same clientId', async () => {
    const { result, rerender, sent } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));

    act(() => result.current.send('hello'));
    act(() => sent[0]!.ack(new Error('operation has timed out')));
    expect(statuses(result)).toEqual(['hello:failed']);

    act(() => result.current.retry('c1', sent[0]!.payload.clientId));
    expect(statuses(result)).toEqual(['hello:sending']);
    expect(sent[1]!.payload).toEqual(sent[0]!.payload);
  });

  it('marks a message as failed when the server rejects it', async () => {
    const { result, rerender, sent } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));

    act(() => result.current.send('hello'));
    act(() => sent[0]!.ack(null, { ok: false, error: 'Conversation not found' }));
    expect(statuses(result)).toEqual(['hello:failed']);
  });

  it('loads the conversation list again for a message in an unknown conversation', async () => {
    const { result, serverEmit } = await setup();
    expect(chatApi.listConversations).toHaveBeenCalledTimes(1);

    act(
      () =>
        void serverEmit('message:new', {
          ...stored({ conversationId: 'new', text: 'hi', clientId: 'x' }),
          senderId: 'bob',
        }),
    );
    await waitFor(() => expect(chatApi.listConversations).toHaveBeenCalledTimes(2));
    expect(result.current.state.conversations).toEqual([conversation]);
  });

  it('loads the list and the open conversation again after a reconnect', async () => {
    const { rerender, serverEmit } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(1));

    act(() => void serverEmit('connect'));
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(2));
    expect(chatApi.listConversations).toHaveBeenCalledTimes(2);
  });

  it('loads a conversation that was open before a reconnect again when it opens', async () => {
    const { result, rerender, serverEmit } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));
    rerender({ selectedId: 'c2' });
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(2));

    act(() => void serverEmit('connect'));
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(3));
    expect(result.current.state.threads.c1).toBeUndefined();

    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(4));
    expect(chatApi.listMessages).toHaveBeenLastCalledWith('c1', {});
  });

  it('opens a direct conversation, adds it to the list and returns its id', async () => {
    const { result } = await setup();
    const other = { ...conversation, id: 'c2', lastActivityAt: '2026-06-01T00:00:00.000Z' };
    vi.mocked(chatApi.openDirect).mockResolvedValue({ conversation: other });

    let id: string | undefined;
    await act(async () => {
      id = await result.current.openDirect('bob');
    });
    expect(id).toBe('c2');
    expect(result.current.state.conversations[0]?.id).toBe('c2');
  });

  it('reports a failed list load', async () => {
    vi.mocked(chatApi.listConversations).mockRejectedValue(new Error('offline'));
    const { socket } = fakeSocket();
    const { result } = renderHook(() => useChat(socket, 'me', null));

    await waitFor(() => expect(result.current.state.conversationsError).toBe(true));
  });

  it('sends a read position once, and only when it moves forward', async () => {
    const { result, emitted } = await setup();
    const myLastRead = () =>
      result.current.state.conversations[0]?.members.find((m) => m.id === 'me')?.lastReadId;

    act(() => result.current.markRead('c1', 'm-0002'));
    act(() => result.current.markRead('c1', 'm-0002'));
    act(() => result.current.markRead('c1', 'm-0001'));

    expect(emitted).toEqual([
      { event: 'conversation:read', payload: { conversationId: 'c1', messageId: 'm-0002' } },
    ]);
    expect(myLastRead()).toBe('m-0002');
  });

  it('applies read positions and display names from the server', async () => {
    const { result, serverEmit } = await setup();
    const bob = () => result.current.state.conversations[0]?.members.find((m) => m.id === 'bob');

    act(() => {
      serverEmit('conversation:read', {
        conversationId: 'c1',
        userId: 'bob',
        lastReadId: 'm-0005',
      });
      serverEmit('user:updated', { id: 'bob', displayName: 'Robert' });
    });

    expect(bob()).toMatchObject({ displayName: 'Robert', lastReadId: 'm-0005' });
  });

  describe('groups', () => {
    const group: ConversationSummary = { ...conversation, id: 'g1', type: 'group', name: 'Team' };

    it('loads a changed conversation again and puts it in the list', async () => {
      const { result, serverEmit } = await setup();
      vi.mocked(chatApi.getConversation).mockResolvedValue({ conversation: group });

      act(() => void serverEmit('conversation:changed', { conversationId: 'g1' }));

      await waitFor(() =>
        expect(result.current.state.conversations.map((c) => c.id)).toContain('g1'),
      );
      expect(chatApi.getConversation).toHaveBeenCalledWith('g1');
    });

    it('removes a conversation when the server says that you are not a member', async () => {
      const { result, serverEmit } = await setup();

      act(() => void serverEmit('conversation:removed', { conversationId: 'c1' }));
      expect(result.current.state.conversations).toEqual([]);
    });

    it('removes a changed conversation that returns 404', async () => {
      const { result, serverEmit } = await setup();
      vi.mocked(chatApi.getConversation).mockRejectedValue(
        new ApiRequestError(404, { error: 'Conversation not found' }),
      );

      act(() => void serverEmit('conversation:changed', { conversationId: 'c1' }));
      await waitFor(() => expect(result.current.state.conversations).toEqual([]));
    });

    it('creates a group, adds it to the list and returns its id', async () => {
      const { result } = await setup();
      vi.mocked(chatApi.createGroup).mockResolvedValue({ conversation: group });

      let id: string | undefined;
      await act(async () => {
        id = await result.current.createGroup('Team', ['bob']);
      });

      expect(chatApi.createGroup).toHaveBeenCalledWith({ name: 'Team', memberIds: ['bob'] });
      expect(id).toBe('g1');
      expect(result.current.state.conversations.map((c) => c.id)).toContain('g1');
    });
  });

  describe('edit and delete', () => {
    async function withMessage() {
      const view = await setup();
      view.rerender({ selectedId: 'c1' });
      await waitFor(() => expect(view.result.current.state.threads.c1?.loaded).toBe(true));
      act(() => view.result.current.send('helo'));
      const message = stored(view.sent[0]!.payload);
      act(() => view.sent[0]!.ack(null, { ok: true, message }));
      return { ...view, message };
    }

    it('edits a message over the socket and shows the answer of the server', async () => {
      const { result, sent, message } = await withMessage();

      let outcome: Promise<string | null> = Promise.resolve(null);
      act(() => {
        outcome = result.current.editMessage(message.id, 'hello');
      });
      expect(sent[1]).toMatchObject({
        event: 'message:edit',
        payload: { messageId: message.id, text: 'hello' },
      });
      const edited = { ...message, text: 'hello', editedAt: '2026-01-03T00:00:00.000Z' };
      act(() => sent[1]!.ack(null, { ok: true, message: edited }));

      await expect(outcome).resolves.toBeNull();
      expect(result.current.state.threads.c1?.messages[0]?.text).toBe('hello');
    });

    it('deletes a message, and gives the error of a refused or timed-out change', async () => {
      const { result, sent, message } = await withMessage();

      let refused: Promise<string | null> = Promise.resolve(null);
      let timedOut: Promise<string | null> = Promise.resolve(null);
      act(() => {
        refused = result.current.deleteMessage(message.id);
        timedOut = result.current.deleteMessage(message.id);
      });
      expect(sent[1]).toMatchObject({
        event: 'message:delete',
        payload: { messageId: message.id },
      });
      act(() => sent[1]!.ack(null, { ok: false, error: 'Message not found' }));
      act(() => sent[2]!.ack(new Error('timeout')));

      await expect(refused).resolves.toBe('Message not found');
      await expect(timedOut).resolves.toBe('The server did not answer. Try again.');
    });

    it('sends a reaction and applies the answer', async () => {
      const { result, sent, message } = await withMessage();

      let outcome: Promise<string | null> = Promise.resolve('not called');
      act(() => {
        outcome = result.current.reactToMessage(message.id, '👍', true);
      });
      expect(sent[1]).toMatchObject({
        event: 'message:react',
        payload: { messageId: message.id, emoji: '👍', on: true },
      });
      const reactions = [{ emoji: '👍' as const, userIds: ['me'] }];
      act(() => sent[1]!.ack(null, { ok: true, message: { ...message, reactions } }));

      await expect(outcome).resolves.toBeNull();
      expect(result.current.state.threads.c1?.messages[0]?.reactions).toEqual(reactions);
    });

    it('applies a change from the server', async () => {
      const { result, serverEmit, message } = await withMessage();

      act(() => {
        serverEmit('message:updated', {
          ...message,
          text: '',
          deletedAt: '2026-01-03T00:00:00.000Z',
        });
      });

      expect(result.current.state.threads.c1?.messages[0]?.deletedAt).not.toBeNull();
    });
  });

  it('sends a reply with the id of the original, and shows the quote at once', async () => {
    const { result, rerender, sent } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(result.current.state.threads.c1?.loaded).toBe(true));
    const replyTo = { id: 'm-0', senderId: 'bob', preview: 'question?', deleted: false };

    act(() => result.current.send('answer', [], replyTo));

    expect(sent[0]?.payload).toMatchObject({ text: 'answer', replyToId: 'm-0' });
    expect(result.current.state.threads.c1?.messages[0]?.replyTo).toEqual(replyTo);
  });
});
