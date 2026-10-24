import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { Message, SendMessagePayload } from '@letschat/shared';
import { chatApi } from '@/lib/chatApi';
import type { ChatSocket } from '@/lib/socket';
import { chatReducer, initialChatState } from './chatReducer';

/** After this time without an acknowledgement, a message shows as failed. */
const SEND_TIMEOUT_MS = 10_000;

/** The chat state of the logged-in user, kept up to date from the API and the socket. */
export function useChat(socket: ChatSocket, myUserId: string) {
  const [state, dispatch] = useReducer(chatReducer, initialChatState);
  const [selectedId, setSelectedId] = useState<string | null>(null);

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
      void loadConversations();
      if (selectedRef.current) void loadNewest(selectedRef.current);
    };
    const onMessage = (message: Message) => {
      const known = stateRef.current.conversations.some((c) => c.id === message.conversationId);
      if (!known) void loadConversations();
      dispatch({ type: 'messageReceived', message });
    };

    socket.on('connect', onConnect);
    socket.on('message:new', onMessage);
    return () => {
      socket.off('connect', onConnect);
      socket.off('message:new', onMessage);
    };
  }, [socket, loadConversations, loadNewest]);

  const select = useCallback(
    (conversationId: string | null) => {
      setSelectedId(conversationId);
      if (conversationId && !stateRef.current.threads[conversationId]?.loaded) {
        void loadNewest(conversationId);
      }
    },
    [loadNewest],
  );

  const emitSend = useCallback(
    (payload: SendMessagePayload) => {
      dispatch({
        type: 'messageSending',
        conversationId: payload.conversationId,
        clientId: payload.clientId,
        senderId: myUserId,
        text: payload.text,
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

  const send = useCallback(
    (text: string) => {
      const conversationId = selectedRef.current;
      if (!conversationId) return;
      emitSend({ conversationId, text, clientId: crypto.randomUUID() });
    },
    [emitSend],
  );

  const retry = useCallback(
    (conversationId: string, clientId: string) => {
      const failed = stateRef.current.threads[conversationId]?.messages.find(
        (m) => m.status === 'failed' && m.clientId === clientId,
      );
      if (failed) emitSend({ conversationId, text: failed.text, clientId });
    },
    [emitSend],
  );

  const loadOlder = useCallback(async () => {
    const conversationId = selectedRef.current;
    const before = conversationId ? stateRef.current.threads[conversationId]?.nextCursor : null;
    if (!conversationId || !before) return;
    const page = await chatApi.listMessages(conversationId, { before });
    dispatch({ type: 'historyLoaded', conversationId, page, older: true });
  }, []);

  const openDirect = useCallback(
    async (userId: string) => {
      const { conversation } = await chatApi.openDirect(userId);
      dispatch({ type: 'conversationUpserted', conversation });
      select(conversation.id);
    },
    [select],
  );

  return { state, selectedId, select, send, retry, loadOlder, openDirect };
}
