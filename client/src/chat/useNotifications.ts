import { useCallback, useEffect, useRef, useState } from 'react';
import { messagePreview, type ConversationSummary, type Message } from '@letschat/shared';
import { conversationTitle } from '@/chat/format';
import type { ChatSocket } from '@/lib/socket';

export type NotificationState = NotificationPermission | 'unsupported';

const currentPermission = (): NotificationState =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;

interface UseNotificationsOptions {
  myUserId: string;
  conversations: ConversationSummary[];
  /** The open conversation. Its messages need no notification while you look at the page. */
  selectedId: string | null;
  /** Conversations that show no notifications. */
  muted: string[];
  /** Called when the user clicks a notification. */
  onOpen(conversationId: string): void;
}

/**
 * Shows a browser notification for a new message of another member, when you cannot see it:
 * the page is hidden or has no focus, or another conversation is open.
 * Each tab of the user shows it, but the tag makes the browser keep one per conversation.
 * @returns The permission, and a function that asks the user for the permission.
 */
export function useNotifications(socket: ChatSocket, options: UseNotificationsOptions) {
  const [permission, setPermission] = useState(currentPermission);
  // The socket listener reads the options from a ref, so that it does not subscribe again on each change.
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    const onMessage = (message: Message) => {
      const { myUserId, conversations, selectedId, muted, onOpen } = optionsRef.current;
      if (currentPermission() !== 'granted') return;
      if (message.type !== 'text' || message.senderId === myUserId) return;
      if (muted.includes(message.conversationId)) return;
      const watching = document.visibilityState === 'visible' && document.hasFocus();
      if (watching && message.conversationId === selectedId) return;

      const conversation = conversations.find((c) => c.id === message.conversationId);
      const sender = conversation?.members.find((m) => m.id === message.senderId)?.displayName;
      const preview = messagePreview(message);
      const notification = new Notification(
        conversation ? conversationTitle(conversation, myUserId) : 'New message',
        {
          body: conversation?.type === 'group' && sender ? `${sender}: ${preview}` : preview,
          tag: message.conversationId,
        },
      );
      notification.onclick = () => {
        window.focus();
        onOpen(message.conversationId);
        notification.close();
      };
    };
    socket.on('message:new', onMessage);
    return () => {
      socket.off('message:new', onMessage);
    };
  }, [socket]);

  const requestPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') return;
    setPermission(await Notification.requestPermission());
  }, []);

  return { permission, requestPermission };
}

const mutedKey = (userId: string) => `letschat:muted:${userId}`;

function loadMuted(userId: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(mutedKey(userId)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    // Blocked or broken storage: no conversation is muted.
    return [];
  }
}

/**
 * The conversations that you muted on this device. Notifications belong to the device, so the
 * browser stores the list. Without storage, a mute lasts until the page reloads.
 */
export function useMutedConversations(userId: string) {
  const [muted, setMuted] = useState(() => loadMuted(userId));

  const toggleMute = useCallback(
    (conversationId: string) => {
      setMuted((current) => {
        const next = current.includes(conversationId)
          ? current.filter((id) => id !== conversationId)
          : [...current, conversationId];
        try {
          localStorage.setItem(mutedKey(userId), JSON.stringify(next));
        } catch {
          // Blocked storage: the mute lasts until the page reloads.
        }
        return next;
      });
    },
    [userId],
  );

  return { muted, toggleMute };
}
