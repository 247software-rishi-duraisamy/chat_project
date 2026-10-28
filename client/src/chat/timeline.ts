import type { ChatMessage } from './chatReducer';

/** Messages of one sender that are at most this far apart show as one group. */
const GROUP_GAP_MS = 5 * 60 * 1000;

export type TimelineItem =
  | { kind: 'day'; key: string; label: string }
  | {
      kind: 'message';
      key: string;
      message: ChatMessage;
      /** The first message of a group of one sender. */
      firstInGroup: boolean;
      /** The last message of a group. The time shows only under this message. */
      lastInGroup: boolean;
    };

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export function dayLabel(date: Date, now = new Date()): string {
  if (sameDay(date, now)) return 'Today';
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}

/** Adds a day label before each new day, and marks the groups of messages of one sender. */
export function buildTimeline(messages: ChatMessage[], now = new Date()): TimelineItem[] {
  const items: TimelineItem[] = [];
  let previous: { message: ChatMessage; date: Date } | null = null;

  for (const message of messages) {
    const date = new Date(message.createdAt);
    const newDay = !previous || !sameDay(previous.date, date);
    if (newDay) {
      items.push({ kind: 'day', key: `day:${date.toDateString()}`, label: dayLabel(date, now) });
    }

    const continuesGroup =
      !newDay &&
      previous!.message.senderId === message.senderId &&
      date.getTime() - previous!.date.getTime() <= GROUP_GAP_MS;

    if (continuesGroup) {
      const last = items.at(-1);
      if (last?.kind === 'message') last.lastInGroup = false;
    }
    items.push({
      kind: 'message',
      // The clientId stays the same when a sending message becomes a stored message.
      key: `msg:${message.clientId ?? message.id}`,
      message,
      firstInGroup: !continuesGroup,
      lastInGroup: true,
    });
    previous = { message, date };
  }
  return items;
}
