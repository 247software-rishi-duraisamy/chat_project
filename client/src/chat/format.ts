import type { ConversationSummary } from '@letschat/shared';

/** The group name, or the name of the other person in a direct conversation. */
export function conversationTitle(conversation: ConversationSummary, myUserId: string): string {
  if (conversation.name) return conversation.name;
  const others = conversation.members.filter((m) => m.id !== myUserId);
  return others.map((m) => m.displayName).join(', ') || 'Only you';
}

/** A time for today, otherwise a short date. */
export function shortTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const sameDay = date.toDateString() === now.toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function initials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || '?'
  );
}
