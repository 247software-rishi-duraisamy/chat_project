import {
  MESSAGE_PREVIEW_LENGTH,
  type ConversationSummary,
  type Message,
  type MessagePage,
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
      createdAt?: string;
    }
  | { type: 'messageFailed'; conversationId: string; clientId: string }
  /** A stored message: the acknowledgement of a send, or a message:new event. */
  | { type: 'messageReceived'; message: Message };

export const initialChatState: ChatState = {
  conversations: [],
  conversationsLoaded: false,
  conversationsError: false,
  threads: {},
};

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

/** True for the local copy of a stored message. */
const isLocalCopy = (m: ChatMessage, stored: Message) =>
  m.status !== 'sent' && m.clientId === stored.clientId && m.senderId === stored.senderId;

function updateThread(state: ChatState, id: string, change: (t: Thread) => Thread): ChatState {
  return {
    ...state,
    threads: { ...state.threads, [id]: change(state.threads[id] ?? emptyThread) },
  };
}

function withLastMessage(state: ChatState, message: Message): ChatState {
  const conversations = state.conversations.map((c) => {
    if (c.id !== message.conversationId || message.createdAt < c.lastActivityAt) return c;
    return {
      ...c,
      lastActivityAt: message.createdAt,
      lastMessage: {
        id: message.id,
        senderId: message.senderId,
        type: message.type,
        preview: message.text.slice(0, MESSAGE_PREVIEW_LENGTH),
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
      return updateThread(state, action.conversationId, (thread) => ({
        messages: normalize([...action.page.messages.map(asSent), ...thread.messages]),
        // The newest page must not replace the cursor of older pages that are already loaded.
        nextCursor: action.older || !thread.loaded ? action.page.nextCursor : thread.nextCursor,
        loaded: true,
      }));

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
          replyToId: null,
          clientId,
          editedAt: null,
          deletedAt: null,
          createdAt: action.createdAt ?? new Date().toISOString(),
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
      return withLastMessage(next, message);
    }
  }
}
