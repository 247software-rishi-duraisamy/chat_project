import type { Message } from '@letschat/shared';

/** Sends live updates to users. The socket server implements it; the REST routes use it. */
export interface ChatNotifier {
  messageCreated(message: Message, userIds: string[]): void;
  /** The name or the members changed. The users load the conversation again. */
  conversationChanged(conversationId: string, userIds: string[]): void;
  /** The users are not members any more. */
  conversationRemoved(conversationId: string, userIds: string[]): void;
}

/** A notifier that sends nothing, for an app without a socket server. */
export const silentNotifier: ChatNotifier = {
  messageCreated: () => {},
  conversationChanged: () => {},
  conversationRemoved: () => {},
};
