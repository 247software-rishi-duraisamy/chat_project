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

const AVATAR_COLORS = [
  'bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-200',
  'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  'bg-rose-100 text-rose-700 dark:bg-rose-900 dark:text-rose-200',
  'bg-sky-100 text-sky-700 dark:bg-sky-900 dark:text-sky-200',
  'bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-200',
  'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-200',
  'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200',
];

/** Tailwind classes for an avatar. The same id always gets the same colour. */
export function avatarColor(id: string): string {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]!;
}

const timeOfDay = (date: Date) =>
  date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** For example "last seen today at 14:32". Null means that the time is not known. */
export function lastSeenLabel(iso: string | null, now = new Date()): string {
  if (!iso) return 'offline';
  const date = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return `last seen today at ${timeOfDay(date)}`;
  if (date.toDateString() === yesterday.toDateString()) {
    return `last seen yesterday at ${timeOfDay(date)}`;
  }
  return `last seen ${date.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

/**
 * The text for the people who type. A direct conversation has only one other person, so it needs no name.
 * @returns Null when nobody types.
 */
export function typingLabel(names: string[], direct: boolean): string | null {
  if (names.length === 0) return null;
  if (direct) return 'typing…';
  if (names.length === 1) return `${names[0]} is typing…`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`;
  return `${names.length} people are typing…`;
}

/**
 * The newest message that all other members have read. Your messages up to this id show as read.
 * @returns Null when at least one other member has read nothing.
 */
export function othersReadUpTo(conversation: ConversationSummary, myUserId: string): string | null {
  const positions = conversation.members.filter((m) => m.id !== myUserId).map((m) => m.lastReadId);
  if (positions.length === 0 || positions.includes(null)) return null;
  return (positions as string[]).reduce((oldest, id) => (id < oldest ? id : oldest));
}

/** The text under the conversation name in the list. In a group, the first name of the sender comes first. */
export function previewText(conversation: ConversationSummary, myUserId: string): string {
  const last = conversation.lastMessage;
  if (!last) return 'No messages yet';
  if (last.type === 'system') return last.preview;
  if (last.senderId === myUserId) return `You: ${last.preview}`;
  if (conversation.type !== 'group') return last.preview;
  const sender = conversation.members.find((m) => m.id === last.senderId)?.displayName;
  return `${sender?.split(/\s+/)[0] ?? 'Former member'}: ${last.preview}`;
}

/** For example "512 B", "1.5 KB" or "3.4 MB". */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A length as minutes and seconds, for example "0:04" or "1:05". */
export function clockTime(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
