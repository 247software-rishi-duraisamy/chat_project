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
import { chatApi } from '@/lib/chatApi';
import type { ChatSocket } from '@/lib/socket';

vi.mock('@/lib/chatApi', () => ({
  chatApi: {
    listConversations: vi.fn(),
    listMessages: vi.fn(),
    searchUsers: vi.fn(),
    openDirect: vi.fn(),
  },
}));

type Ack = (err: Error | null, result?: SendMessageResult) => void;

function fakeSocket() {
  const emitter = new EventEmitter();
  const sent: { event: string; payload: SendMessagePayload; ack: Ack }[] = [];
  const socket = Object.assign(emitter, {
    timeout: () => ({
      emit: (event: string, payload: SendMessagePayload, ack: Ack) =>
        sent.push({ event, payload, ack }),
    }),
  });
  return { socket: socket as unknown as ChatSocket & EventEmitter, sent };
}

const conversation: ConversationSummary = {
  id: 'c1',
  type: 'direct',
  name: null,
  members: [],
  lastMessage: null,
  lastActivityAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
};

function stored(payload: SendMessagePayload): Message {
  return {
    id: 'm-1',
    conversationId: payload.conversationId,
    senderId: 'me',
    type: 'text',
    text: payload.text,
    replyToId: null,
    clientId: payload.clientId,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-01-02T00:00:00.000Z',
  };
}

async function setup() {
  const { socket, sent } = fakeSocket();
  const hook = renderHook(({ selectedId }) => useChat(socket, 'me', selectedId), {
    initialProps: { selectedId: null as string | null },
  });
  await waitFor(() => expect(hook.result.current.state.conversationsLoaded).toBe(true));
  return { ...hook, socket, sent };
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
    const { result, socket } = await setup();
    expect(chatApi.listConversations).toHaveBeenCalledTimes(1);

    act(
      () =>
        void socket.emit('message:new', {
          ...stored({ conversationId: 'new', text: 'hi', clientId: 'x' }),
          senderId: 'bob',
        }),
    );
    await waitFor(() => expect(chatApi.listConversations).toHaveBeenCalledTimes(2));
    expect(result.current.state.conversations).toEqual([conversation]);
  });

  it('loads the list and the open conversation again after a reconnect', async () => {
    const { rerender, socket } = await setup();
    rerender({ selectedId: 'c1' });
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(1));

    act(() => void socket.emit('connect'));
    await waitFor(() => expect(chatApi.listMessages).toHaveBeenCalledTimes(2));
    expect(chatApi.listConversations).toHaveBeenCalledTimes(2);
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
});
