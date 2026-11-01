import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/chat/chatReducer';
import { buildTimeline, dayLabel } from '@/chat/timeline';

// Local times, so that the tests do not depend on the time zone of the computer.
const NOW = new Date(2026, 5, 15, 12, 0);
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 5, day, hour, minute).toISOString();

let seq = 0;
function msg(senderId: string, createdAt: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  seq += 1;
  return {
    id: `m${seq}`,
    conversationId: 'c1',
    senderId,
    type: 'text',
    text: `text ${seq}`,
    replyToId: null,
    replyTo: null,
    clientId: null,
    editedAt: null,
    deletedAt: null,
    createdAt,
    attachments: [],
    reactions: [],
    status: 'sent',
    ...extra,
  };
}

/** A short form of the timeline: a day label, or the sender with [ for the first and ] for the last of a group. */
function shape(messages: ChatMessage[]) {
  return buildTimeline(messages, NOW).map((item) =>
    item.kind === 'day'
      ? item.label
      : item.kind === 'system'
        ? 'system'
        : `${item.firstInGroup ? '[' : ''}${item.message.senderId}${item.lastInGroup ? ']' : ''}`,
  );
}

describe('dayLabel', () => {
  it('says Today and Yesterday', () => {
    expect(dayLabel(new Date(2026, 5, 15, 0, 1), NOW)).toBe('Today');
    expect(dayLabel(new Date(2026, 5, 14, 23, 59), NOW)).toBe('Yesterday');
  });

  it('shows the year only for another year', () => {
    expect(dayLabel(new Date(2026, 0, 3), NOW)).not.toMatch(/2026/);
    expect(dayLabel(new Date(2025, 0, 3), NOW)).toMatch(/2025/);
  });
});

describe('buildTimeline', () => {
  it('returns nothing for no messages', () => {
    expect(buildTimeline([], NOW)).toEqual([]);
  });

  it('puts a day label before the first message of each day', () => {
    expect(shape([msg('a', at(14, 9)), msg('a', at(15, 9)), msg('a', at(15, 9, 1))])).toEqual([
      'Yesterday',
      '[a]',
      'Today',
      '[a',
      'a]',
    ]);
  });

  it('groups messages of one sender that are at most 5 minutes apart', () => {
    expect(
      shape([
        msg('a', at(15, 9, 0)),
        msg('a', at(15, 9, 5)),
        msg('a', at(15, 9, 11)),
        msg('b', at(15, 9, 12)),
        msg('a', at(15, 9, 13)),
      ]),
    ).toEqual(['Today', '[a', 'a]', '[a]', '[b]', '[a]']);
  });

  it('puts a message that is still sending in the group of the same sender', () => {
    const items = shape([
      msg('me', at(15, 9)),
      msg('me', at(15, 9, 1), { status: 'sending', id: 'local:1' }),
    ]);
    expect(items).toEqual(['Today', '[me', 'me]']);
  });

  it('gives each item a stable key', () => {
    const items = buildTimeline([msg('a', at(15, 9), { clientId: 'x' }), msg('b', at(15, 9))], NOW);
    const keys = items.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('msg:x');
  });

  it('shows a system message on its own line, between groups of messages', () => {
    const items = buildTimeline(
      [
        msg('a', at(15, 9)),
        msg('b', at(15, 9, 1), { type: 'system', text: 'b added c' }),
        msg('a', at(15, 9, 2)),
      ],
      NOW,
    );
    expect(
      items.map((i) => (i.kind === 'message' ? `${i.message.senderId}:${i.firstInGroup}` : i.kind)),
    ).toEqual(['day', 'a:true', 'system', 'a:true']);
  });
});
