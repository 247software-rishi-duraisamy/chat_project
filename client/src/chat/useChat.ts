import { useCallback, useEffect, useReducer, useRef } from 'react';
import type {
  Attachment,
  ConversationSummary,
  Message,
  MessageChangeResult,
  ReactionEmoji,
  ReadEvent,
  ReplyPreview,
  SendMessagePayload,
  UserSummary,
} from '@letschat/shared';
import { ApiRequestError } from '@/lib/api';
import { chatApi } from '@/lib/chatApi';
import type { ChatSocket } from '@/lib/socket';
import { chatReducer, createChatState } from './chatReducer';

/** After this time without an acknowledgement, a message shows as failed. */
const SEND_TIMEOUT_MS = 10_000;

const NO_ANSWER = 'The server did not answer. Try again.';

/**
 * The chat state of the logged-in user, kept up to date from the API and the socket.
 * selectedId is the open conversation. The hook loads its messages when it opens.
 */
export function useChat(socket: ChatSocket, myUserId: string, selectedId: string | null) {
  const [state, dispatch] = useReducer(chatReducer, myUserId, createChatState);

  // The socket listeners read these refs, so that they do not need to subscribe again on each change.
  const stateRef = useRef(state);
  const selectedRef = useRef(selectedId);
  useEffect(() => {
    stateRef.current = state;
    selectedRef.current = selectedId;
  });

  const loadConversations = useCallback(async () => {
    try {
      const { conversations } = await chatApi.listConversations();
      dispatch({ type: 'conversationsLoaded', conversations });
    } catch (err) {
      console.error('[chat] could not load the conversations', err);
      dispatch({ type: 'conversationsFailed' });
    }
  }, []);

  const loadNewest = useCallback(async (conversationId: string) => {
    try {
      const page = await chatApi.listMessages(conversationId, {});
      dispatch({ type: 'historyLoaded', conversationId, page, older: false });
    } catch (err) {
      console.error('[chat] could not load the messages', err);
    }
  }, []);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    // On each connect, also after a reconnect, load again what the socket possibly missed.
    const onConnect = () => {
      dispatch({ type: 'threadsReset', keepId: selectedRef.current });
      void loadConversations();
      if (selectedRef.current) void loadNewest(selectedRef.current);
    };
    const onMessage = (message: Message) => {
      const known = stateRef.current.conversations.some((c) => c.id === message.conversationId);
      if (!known) void loadConversations();
      dispatch({ type: 'messageReceived', message });
    };
    const onUpdated = (message: Message) => dispatch({ type: 'messageUpdated', message });
    const onRead = (event: ReadEvent) => dispatch({ type: 'conversationRead', ...event });
    const onUserUpdated = (user: UserSummary) => dispatch({ type: 'userUpdated', user });
    const onRemoved = ({ conversationId }: { conversationId: string }) =>
      dispatch({ type: 'conversationRemoved', conversationId });
    const onChanged = async ({ conversationId }: { conversationId: string }) => {
      try {
        const { conversation } = await chatApi.getConversation(conversationId);
        dispatch({ type: 'conversationUpserted', conversation });
      } catch (err) {
        // 404: you are not a member any more.
        if (err instanceof ApiRequestError && err.status === 404) onRemoved({ conversationId });
        else console.error('[chat] could not load the changed conversation', err);
      }
    };

    socket.on('connect', onConnect);
    socket.on('message:new', onMessage);
    socket.on('message:updated', onUpdated);
    socket.on('conversation:read', onRead);
    socket.on('user:updated', onUserUpdated);
    socket.on('conversation:changed', onChanged);
    socket.on('conversation:removed', onRemoved);
    return () => {
      socket.off('connect', onConnect);
      socket.off('message:new', onMessage);
      socket.off('message:updated', onUpdated);
      socket.off('conversation:read', onRead);
      socket.off('user:updated', onUserUpdated);
      socket.off('conversation:changed', onChanged);
      socket.off('conversation:removed', onRemoved);
    };
  }, [socket, loadConversations, loadNewest]);

  useEffect(() => {
    if (selectedId && !stateRef.current.threads[selectedId]?.loaded) void loadNewest(selectedId);
  }, [selectedId, loadNewest]);

  const emitSend = useCallback(
    (payload: SendMessagePayload, attachments: Attachment[], replyTo?: ReplyPreview) => {
      dispatch({
        type: 'messageSending',
        conversationId: payload.conversationId,
        clientId: payload.clientId,
        senderId: myUserId,
        text: payload.text,
        attachments,
        replyTo,
      });
      socket.timeout(SEND_TIMEOUT_MS).emit('message:send', payload, (err, result) => {
        if (!err && result?.ok) dispatch({ type: 'messageReceived', message: result.message });
        else
          dispatch({
            type: 'messageFailed',
            conversationId: payload.conversationId,
            clientId: payload.clientId,
          });
      });
    },
    [socket, myUserId],
  );

  /**
   * Sends text, uploaded attachments, or both, to the open conversation.
   * @param replyTo The message that this message answers.
   */
  const send = useCallback(
    (text: string, attachments: Attachment[] = [], replyTo?: ReplyPreview) => {
      const conversationId = selectedRef.current;
      if (!conversationId) return;
      emitSend(
        {
          conversationId,
          text,
          clientId: crypto.randomUUID(),
          ...(attachments.length > 0 && { attachmentIds: attachments.map((a) => a.id) }),
          ...(replyTo && { replyToId: replyTo.id }),
        },
        attachments,
        replyTo,
      );
    },
    [emitSend],
  );

  const retry = useCallback(
    (conversationId: string, clientId: string) => {
      const failed = stateRef.current.threads[conversationId]?.messages.find(
        (m) => m.status === 'failed' && m.clientId === clientId,
      );
      if (!failed) return;
      const { attachments, replyTo } = failed;
      emitSend(
        {
          conversationId,
          text: failed.text,
          clientId,
          ...(attachments.length > 0 && { attachmentIds: attachments.map((a) => a.id) }),
          ...(replyTo && { replyToId: replyTo.id }),
        },
        attachments,
        replyTo ?? undefined,
      );
    },
    [emitSend],
  );

  /**
   * Gives a promise and the acknowledgement for an edit, a delete or a reaction. A changed message replaces
   * the old one at once; the other members get it from the server.
   */
  const changeAck = useCallback(() => {
    let resolve!: (error: string | null) => void;
    const done = new Promise<string | null>((r) => (resolve = r));
    const ack = (err: Error | null, result?: MessageChangeResult) => {
      if (err || !result) return resolve(NO_ANSWER);
      if (!result.ok) return resolve(result.error);
      dispatch({ type: 'messageUpdated', message: result.message });
      resolve(null);
    };
    return { done, ack };
  }, []);

  /** Changes the text of an own message. @returns Null, or the reason why it did not change. */
  const editMessage = useCallback(
    (messageId: string, text: string) => {
      const { done, ack } = changeAck();
      socket.timeout(SEND_TIMEOUT_MS).emit('message:edit', { messageId, text }, ack);
      return done;
    },
    [socket, changeAck],
  );

  /** Deletes an own message for all members. @returns Null, or the reason why it was not deleted. */
  const deleteMessage = useCallback(
    (messageId: string) => {
      const { done, ack } = changeAck();
      socket.timeout(SEND_TIMEOUT_MS).emit('message:delete', { messageId }, ack);
      return done;
    },
    [socket, changeAck],
  );

  /**
   * Adds (on: true) or removes your reaction. The other members get it from the server.
   * @returns Null, or the reason why the reaction did not change.
   */
  const reactToMessage = useCallback(
    (messageId: string, emoji: ReactionEmoji, on: boolean) => {
      const { done, ack } = changeAck();
      socket.timeout(SEND_TIMEOUT_MS).emit('message:react', { messageId, emoji, on }, ack);
      return done;
    },
    [socket, changeAck],
  );

  const loadOlder = useCallback(async () => {
    const conversationId = selectedRef.current;
    const before = conversationId ? stateRef.current.threads[conversationId]?.nextCursor : null;
    if (!conversationId || !before) return;
    const page = await chatApi.listMessages(conversationId, { before });
    dispatch({ type: 'historyLoaded', conversationId, page, older: true });
  }, []);

  /** Records that you read the conversation up to the message. Sends nothing when the position does not move. */
  const markRead = useCallback(
    (conversationId: string, messageId: string) => {
      const conversation = stateRef.current.conversations.find((c) => c.id === conversationId);
      const current = conversation?.members.find((m) => m.id === myUserId)?.lastReadId ?? null;
      if (current !== null && messageId <= current) return;
      const event = { conversationId, userId: myUserId, lastReadId: messageId };
      // The ref changes at once, so that a second call before the next render sends nothing.
      stateRef.current = chatReducer(stateRef.current, { type: 'conversationRead', ...event });
      dispatch({ type: 'conversationRead', ...event });
      socket.emit('conversation:read', { conversationId, messageId });
    },
    [socket, myUserId],
  );

  /** Gets or creates the direct conversation with the user, and returns its id. */
  const openDirect = useCallback(async (userId: string) => {
    const { conversation } = await chatApi.openDirect(userId);
    dispatch({ type: 'conversationUpserted', conversation });
    return conversation.id;
  }, []);

  /** Creates a group, and returns its id. */
  const createGroup = useCallback(async (name: string, memberIds: string[]) => {
    const { conversation } = await chatApi.createGroup({ name, memberIds });
    dispatch({ type: 'conversationUpserted', conversation });
    return conversation.id;
  }, []);

  /** Puts a conversation from an API answer in the list, for example after a group change. */
  const applyConversation = useCallback(
    (conversation: ConversationSummary) => dispatch({ type: 'conversationUpserted', conversation }),
    [],
  );

  const removeConversation = useCallback(
    (conversationId: string) => dispatch({ type: 'conversationRemoved', conversationId }),
    [],
  );

  return {
    state,
    send,
    retry,
    editMessage,
    deleteMessage,
    reactToMessage,
    loadOlder,
    markRead,
    openDirect,
    createGroup,
    applyConversation,
    removeConversation,
    reloadConversations: loadConversations,
  };
}
