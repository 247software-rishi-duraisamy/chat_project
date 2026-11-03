import {
  messagePreview,
  type Attachment,
  type ConversationMember,
  type ConversationSummary,
  type Message,
  type MessagePage,
  type ReadEvent,
  type ReplyPreview,
  type UserSummary,
} from '@letschat/shared';

export type MessageStatus = 'sent' | 'sending' | 'failed';

export interface ChatMessage extends Message {
  status: MessageStatus;
}

export interface Thread {
  /** Stored messages in time order, then the messages that are not stored yet. */
  messages: ChatMessage[];
  nextCursor: string | null;
  loaded: boolean;
}

export interface ChatState {
  myUserId: string;
  conversations: ConversationSummary[];
  conversationsLoaded: boolean;
  /** True when the last load of the conversation list failed. */
  conversationsError: boolean;
  threads: Record<string, Thread>;
}

export type ChatAction =
  | { type: 'conversationsLoaded'; conversations: ConversationSummary[] }
  | { type: 'conversationsFailed' }
  | { type: 'conversationUpserted'; conversation: ConversationSummary }
  /** older: true adds an older page; false merges the newest page. */
  | { type: 'historyLoaded'; conversationId: string; page: MessagePage; older: boolean }
  | {
      type: 'messageSending';
      conversationId: string;
      clientId: string;
      senderId: string;
      text: string;
      attachments?: Attachment[];
      /** The message that this message answers. */
      replyTo?: ReplyPreview;
      createdAt?: string;
    }
  | { type: 'messageFailed'; conversationId: string; clientId: string }
  /** A stored message: the acknowledgement of a send, or a message:new event. */
  | { type: 'messageReceived'; message: Message }
  /** A stored message was edited or deleted. */
  | { type: 'messageUpdated'; message: Message }
  /** A member read the conversation up to lastReadId. The member can be you. */
  | ({ type: 'conversationRead' } & ReadEvent)
  | { type: 'userUpdated'; user: UserSummary }
  /** You are not a member any more. */
  | { type: 'conversationRemoved'; conversationId: string }
  /**
   * After a reconnect: forget the messages of all conversations except keepId, because the socket
   * possibly missed messages. They load again when the conversation opens.
   */
  | { type: 'threadsReset'; keepId: string | null };

export function createChatState(myUserId: string): ChatState {
  return {
    myUserId,
    conversations: [],
    conversationsLoaded: false,
    conversationsError: false,
    threads: {},
  };
}

const emptyThread: Thread = { messages: [], nextCursor: null, loaded: false };

function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return [...list].sort(
    (a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt) || b.id.localeCompare(a.id),
  );
}

/** Stored messages sorted by id (ObjectIds sort in time order), then the local messages in send order. */
function normalize(messages: ChatMessage[]): ChatMessage[] {
  const stored = new Map<string, ChatMessage>();
  const local: ChatMessage[] = [];
  for (const m of messages) {
    if (m.status === 'sent') stored.set(m.id, m);
    else local.push(m);
  }
  const sorted = [...stored.values()].sort((a, b) => a.id.localeCompare(b.id));
  return [...sorted, ...local];
}

const asSent = (m: Message): ChatMessage => ({ ...m, status: 'sent' });

/** True when the message is at or before the read position. Ids sort in time order. */
const isRead = (messageId: string, lastReadId: string | null) =>
  lastReadId !== null && messageId <= lastReadId;

/** Moves the read position of one member forward. It never moves back. */
function withReadPosition(
  members: ConversationMember[],
  userId: string,
  messageId: string,
): ConversationMember[] {
  return members.map((m) =>
    m.id === userId && !isRead(messageId, m.lastReadId) ? { ...m, lastReadId: messageId } : m,
  );
}

const myReadPosition = (conversation: ConversationSummary, myUserId: string) =>
  conversation.members.find((m) => m.id === myUserId)?.lastReadId ?? null;

/**
 * The unread count after you read up to lastReadId. The loaded messages give the exact count.
 * Without loaded messages, the count stays, because the client cannot count what it does not have.
 */
function unreadAfterRead(
  conversation: ConversationSummary,
  thread: Thread | undefined,
  myUserId: string,
  lastReadId: string,
): number {
  if (!conversation.lastMessage || isRead(conversation.lastMessage.id, lastReadId)) return 0;
  if (!thread?.loaded) return conversation.unreadCount;
  return thread.messages.filter(
    (m) => m.status === 'sent' && m.senderId !== myUserId && !isRead(m.id, lastReadId),
  ).length;
}

/** True for the local copy of a stored message. */
const isLocalCopy = (m: ChatMessage, stored: Message) =>
  m.status !== 'sent' && m.clientId === stored.clientId && m.senderId === stored.senderId;

function updateThread(state: ChatState, id: string, change: (t: Thread) => Thread): ChatState {
  return {
    ...state,
    threads: { ...state.threads, [id]: change(state.threads[id] ?? emptyThread) },
  };
}

/** Updates the conversation for a stored message: the unread count, the read positions and the last message. */
function withMessage(state: ChatState, message: Message): ChatState {
  const conversations = state.conversations.map((c) => {
    if (c.id !== message.conversationId) return c;
    // A message that the client already has (a resend, or an acknowledgement and an event) is not new.
    const isNew = !c.lastMessage || message.id > c.lastMessage.id;
    const unread =
      isNew &&
      message.type !== 'system' &&
      message.senderId !== state.myUserId &&
      !isRead(message.id, myReadPosition(c, state.myUserId));
    const updated: ConversationSummary = {
      ...c,
      // A sender has read the conversation up to the own message.
      members: withReadPosition(c.members, message.senderId, message.id),
      unreadCount: c.unreadCount + (unread ? 1 : 0),
    };
    if (message.createdAt < c.lastActivityAt) return updated;
    return {
      ...updated,
      lastActivityAt: message.createdAt,
      lastMessage: {
        id: message.id,
        senderId: message.senderId,
        type: message.type,
        preview: messagePreview(message),
        createdAt: message.createdAt,
      },
    };
  });
  return { ...state, conversations: sortConversations(conversations) };
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'conversationsLoaded':
      return {
        ...state,
        conversations: sortConversations(action.conversations),
        conversationsLoaded: true,
        conversationsError: false,
      };

    case 'conversationsFailed':
      return { ...state, conversationsError: true };

    case 'conversationUpserted': {
      const others = state.conversations.filter((c) => c.id !== action.conversation.id);
      return { ...state, conversations: sortConversations([...others, action.conversation]) };
    }

    case 'historyLoaded':
      return updateThread(state, action.conversationId, (thread) => {
        const page = action.page.messages.map(asSent);
        const newestStored = thread.messages.filter((m) => m.status === 'sent').at(-1);
        // After a long disconnect, the newest page can end after the loaded messages. Messages
        // between them are missing, so the page replaces the stored messages.
        const gap =
          !action.older &&
          action.page.nextCursor !== null &&
          newestStored !== undefined &&
          page[0] !== undefined &&
          page[0].id > newestStored.id;
        if (gap) {
          const unsent = thread.messages.filter((m) => m.status !== 'sent');
          return {
            messages: [...page, ...unsent],
            nextCursor: action.page.nextCursor,
            loaded: true,
          };
        }
        return {
          // The page comes last, so that the server copy replaces an old copy, for example after an edit.
          messages: normalize([...thread.messages, ...page]),
          // The newest page must not replace the cursor of older pages that are already loaded.
          nextCursor: action.older || !thread.loaded ? action.page.nextCursor : thread.nextCursor,
          loaded: true,
        };
      });

    case 'threadsReset': {
      const kept = action.keepId ? state.threads[action.keepId] : undefined;
      return { ...state, threads: kept && action.keepId ? { [action.keepId]: kept } : {} };
    }

    case 'messageSending': {
      const { conversationId, clientId, senderId, text } = action;
      return updateThread(state, conversationId, (thread) => {
        const existing = thread.messages.find(
          (m) => m.status !== 'sent' && m.clientId === clientId && m.senderId === senderId,
        );
        if (existing) {
          return {
            ...thread,
            messages: thread.messages.map((m) =>
              m === existing ? { ...m, status: 'sending' } : m,
            ),
          };
        }
        const local: ChatMessage = {
          id: `local:${clientId}`,
          conversationId,
          senderId,
          type: 'text',
          text,
          replyToId: action.replyTo?.id ?? null,
          replyTo: action.replyTo ?? null,
          clientId,
          editedAt: null,
          deletedAt: null,
          createdAt: action.createdAt ?? new Date().toISOString(),
          attachments: action.attachments ?? [],
          reactions: [],
          status: 'sending',
        };
        return { ...thread, messages: [...thread.messages, local] };
      });
    }

    case 'messageFailed':
      return updateThread(state, action.conversationId, (thread) => ({
        ...thread,
        messages: thread.messages.map((m) =>
          m.status === 'sending' && m.clientId === action.clientId ? { ...m, status: 'failed' } : m,
        ),
      }));

    case 'messageReceived': {
      const { message } = action;
      let next = state;
      if (state.threads[message.conversationId]) {
        next = updateThread(state, message.conversationId, (thread) => ({
          ...thread,
          messages: normalize([
            ...thread.messages.filter((m) => !isLocalCopy(m, message)),
            asSent(message),
          ]),
        }));
      }
      return withMessage(next, message);
    }

    case 'messageUpdated': {
      const { message } = action;
      let next = state;
      if (state.threads[message.conversationId]) {
        next = updateThread(state, message.conversationId, (thread) => ({
          ...thread,
          messages: thread.messages.map((m) => {
            if (m.status === 'sent' && m.id === message.id) return asSent(message);
            // A reply shows the original as it is now.
            if (m.replyTo?.id === message.id) {
              const replyTo = {
                ...m.replyTo,
                preview: messagePreview(message),
                deleted: message.deletedAt !== null,
              };
              return { ...m, replyTo };
            }
            return m;
          }),
        }));
      }
      // Only the last message shows in the list. A change does not make a message new or unread.
      const conversations = next.conversations.map((c) =>
        c.id === message.conversationId && c.lastMessage?.id === message.id
          ? { ...c, lastMessage: { ...c.lastMessage, preview: messagePreview(message) } }
          : c,
      );
      return { ...next, conversations };
    }

    case 'conversationRead': {
      const { conversationId, userId, lastReadId } = action;
      const conversations = state.conversations.map((c) => {
        if (c.id !== conversationId) return c;
        const updated = { ...c, members: withReadPosition(c.members, userId, lastReadId) };
        if (userId !== state.myUserId) return updated;
        const position = myReadPosition(updated, state.myUserId)!;
        const thread = state.threads[conversationId];
        return { ...updated, unreadCount: unreadAfterRead(c, thread, state.myUserId, position) };
      });
      return { ...state, conversations };
    }

    case 'conversationRemoved': {
      const threads = { ...state.threads };
      delete threads[action.conversationId];
      return {
        ...state,
        conversations: state.conversations.filter((c) => c.id !== action.conversationId),
        threads,
      };
    }

    case 'userUpdated': {
      const { user } = action;
      const conversations = state.conversations.map((c) =>
        c.members.some((m) => m.id === user.id)
          ? {
              ...c,
              members: c.members.map((m) =>
                m.id === user.id ? { ...m, displayName: user.displayName } : m,
              ),
            }
          : c,
      );
      return { ...state, conversations };
    }
  }
}
