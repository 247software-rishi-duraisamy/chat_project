import { act, renderHook } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationSummary, Message } from '@letschat/shared';
import { useMutedConversations, useNotifications } from '@/chat/useNotifications';
import type { ChatSocket } from '@/lib/socket';

class FakeNotification {
  static permission: NotificationPermission = 'granted';
  static requestPermission = vi.fn(async () => {
    FakeNotification.permission = 'granted';
    return FakeNotification.permission;
  });
  static shown: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.shown.push(this);
  }
}

const members = [
  { id: 'me', displayName: 'Me', role: 'member' as const, lastReadId: null },
  { id: 'bob', displayName: 'Bob Smith', role: 'member' as const, lastReadId: null },
];
const conversation = (id: string, extra: Partial<ConversationSummary> = {}) => ({
  id,
  type: 'direct' as const,
  name: null,
  members,
  lastMessage: null,
  lastActivityAt: '2026-10-28T12:00:00.000Z',
  createdAt: '2026-10-28T12:00:00.000Z',
  unreadCount: 0,
  ...extra,
});

function message(extra: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    conversationId: 'c1',
    senderId: 'bob',
    type: 'text',
    text: 'Pizza tonight?',
    replyToId: null,
    replyTo: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt: '2026-10-28T12:00:00.000Z',
    attachments: [],
    reactions: [],
    ...extra,
  };
}

let visibility: DocumentVisibilityState = 'hidden';

function setup(options: { selectedId?: string | null; muted?: string[] } = {}) {
  const emitter = new EventEmitter();
  const socket = emitter as unknown as ChatSocket;
  const onOpen = vi.fn();
  const hook = renderHook(() =>
    useNotifications(socket, {
      myUserId: 'me',
      conversations: [
        conversation('c1'),
        conversation('g1', {
          type: 'group',
          name: 'Team',
          members: [...members, { ...members[1]!, id: 'ann', displayName: 'Ann' }],
        }),
      ],
      selectedId: options.selectedId ?? null,
      muted: options.muted ?? [],
      onOpen,
    }),
  );
  const receive = (m: Message) =>
    act(() => void EventEmitter.prototype.emit.call(emitter, 'message:new', m));
  return { ...hook, onOpen, receive };
}

describe('useNotifications', () => {
  beforeEach(() => {
    FakeNotification.permission = 'granted';
    FakeNotification.shown = [];
    visibility = 'hidden';
    vi.stubGlobal('Notification', FakeNotification);
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    vi.spyOn(document, 'hasFocus').mockImplementation(() => visibility === 'visible');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('shows a new message of another member while the page is hidden', () => {
    const { receive } = setup({ selectedId: 'c1' });

    receive(message());

    expect(FakeNotification.shown).toHaveLength(1);
    expect(FakeNotification.shown[0]).toMatchObject({
      title: 'Bob Smith',
      options: { body: 'Pizza tonight?', tag: 'c1' },
    });
  });

  it('names the sender in the body for a group', () => {
    const { receive } = setup();
    receive(message({ conversationId: 'g1', senderId: 'ann', text: 'hi all' }));
    expect(FakeNotification.shown[0]).toMatchObject({
      title: 'Team',
      options: { body: 'Ann: hi all' },
    });
  });

  it('shows a message of another conversation while the page is visible', () => {
    visibility = 'visible';
    const { receive } = setup({ selectedId: 'g1' });

    receive(message());
    receive(message({ id: 'm2', conversationId: 'g1', senderId: 'ann' }));

    expect(FakeNotification.shown.map((n) => n.options.tag)).toEqual(['c1']);
  });

  it('shows nothing for own, system and muted messages, or without permission', () => {
    const { receive } = setup({ muted: ['g1'] });

    receive(message({ senderId: 'me' }));
    receive(message({ type: 'system' }));
    receive(message({ conversationId: 'g1', senderId: 'ann' }));
    FakeNotification.permission = 'default';
    receive(message({ id: 'm9' }));

    expect(FakeNotification.shown).toEqual([]);
  });

  it('opens the conversation on a click', () => {
    const focus = vi.spyOn(window, 'focus').mockImplementation(() => {});
    const { receive, onOpen } = setup();
    receive(message());

    FakeNotification.shown[0]!.onclick!();

    expect(focus).toHaveBeenCalled();
    expect(onOpen).toHaveBeenCalledWith('c1');
    expect(FakeNotification.shown[0]!.close).toHaveBeenCalled();
  });

  it('asks for the permission and gives the new state', async () => {
    FakeNotification.permission = 'default';
    const { result } = setup();
    expect(result.current.permission).toBe('default');

    await act(() => result.current.requestPermission());

    expect(result.current.permission).toBe('granted');
  });

  it('reports "unsupported" in a browser without notifications', () => {
    vi.stubGlobal('Notification', undefined);
    const { result } = setup();
    expect(result.current.permission).toBe('unsupported');
  });
});

describe('useMutedConversations', () => {
  beforeEach(() => localStorage.clear());

  it('mutes and unmutes a conversation, and remembers it for the user', () => {
    const { result } = renderHook(() => useMutedConversations('me'));
    act(() => result.current.toggleMute('c1'));
    expect(result.current.muted).toEqual(['c1']);

    const again = renderHook(() => useMutedConversations('me'));
    expect(again.result.current.muted).toEqual(['c1']);
    const other = renderHook(() => useMutedConversations('someone-else'));
    expect(other.result.current.muted).toEqual([]);

    act(() => again.result.current.toggleMute('c1'));
    expect(again.result.current.muted).toEqual([]);
  });

  it('works without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useMutedConversations('me'));
    act(() => result.current.toggleMute('c1'));
    expect(result.current.muted).toEqual(['c1']);
    vi.restoreAllMocks();
  });
});
