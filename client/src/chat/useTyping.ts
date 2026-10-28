import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TYPING_REPEAT_MS,
  TYPING_TIMEOUT_MS,
  type Message,
  type TypingEvent,
} from '@letschat/shared';
import type { ChatSocket } from '@/lib/socket';

/** conversation id → user id → the time when the typing indicator expires. */
type Typists = Record<string, Record<string, number>>;

const PRUNE_INTERVAL_MS = 1000;

function withTypist(
  typists: Typists,
  conversationId: string,
  userId: string,
  until: number | null,
) {
  const users = { ...typists[conversationId] };
  if (until === null) {
    if (!(userId in users)) return typists;
    delete users[userId];
  } else {
    users[userId] = until;
  }
  const next = { ...typists, [conversationId]: users };
  if (Object.keys(users).length === 0) delete next[conversationId];
  return next;
}

/** Removes the typists whose indicator expired. Returns the same object when nothing expired. */
function withoutExpired(typists: Typists, now: number): Typists {
  let next = typists;
  for (const [conversationId, users] of Object.entries(typists)) {
    for (const [userId, until] of Object.entries(users)) {
      if (until <= now) next = withTypist(next, conversationId, userId, null);
    }
  }
  return next;
}

/**
 * Who types in which conversation, from the typing events of the server.
 * An indicator disappears after TYPING_TIMEOUT_MS without a new signal, so a lost "stop" cannot make it stay.
 */
export function useTyping(socket: ChatSocket) {
  const [typists, setTypists] = useState<Typists>({});
  /** The time of the last typing signal that this client sent, for each conversation. */
  const lastSentRef = useRef<Record<string, number>>({});

  useEffect(() => {
    const onTyping = ({ conversationId, userId, typing }: TypingEvent) => {
      const until = typing ? Date.now() + TYPING_TIMEOUT_MS : null;
      setTypists((prev) => withTypist(prev, conversationId, userId, until));
    };
    // A sent message ends the typing of its sender.
    const onMessage = (message: Message) =>
      setTypists((prev) => withTypist(prev, message.conversationId, message.senderId, null));

    socket.on('typing', onTyping);
    socket.on('message:new', onMessage);
    return () => {
      socket.off('typing', onTyping);
      socket.off('message:new', onMessage);
    };
  }, [socket]);

  const anyTypist = Object.keys(typists).length > 0;
  useEffect(() => {
    if (!anyTypist) return;
    const timer = setInterval(
      () => setTypists((prev) => withoutExpired(prev, Date.now())),
      PRUNE_INTERVAL_MS,
    );
    return () => clearInterval(timer);
  }, [anyTypist]);

  /** conversation id → the ids of the users who type. */
  const typing = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(typists).map(([conversationId, users]) => [
          conversationId,
          Object.keys(users),
        ]),
      ),
    [typists],
  );

  /** Call it on each change of the message box. Empty text sends a stop. */
  const notifyTyping = useCallback(
    (conversationId: string, text: string) => {
      const now = Date.now();
      const last = lastSentRef.current[conversationId];
      if (text.trim()) {
        if (last !== undefined && now - last < TYPING_REPEAT_MS) return;
        lastSentRef.current[conversationId] = now;
        socket.emit('typing', { conversationId, typing: true });
      } else if (last !== undefined) {
        delete lastSentRef.current[conversationId];
        socket.emit('typing', { conversationId, typing: false });
      }
    },
    [socket],
  );

  return { typing, notifyTyping };
}
