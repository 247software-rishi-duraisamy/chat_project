import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessage, Thread } from '@/chat/chatReducer';
import { shortTime } from '@/chat/format';
import { splitLinks } from '@/chat/linkify';
import { isNearBottom } from '@/chat/scroll';
import { buildTimeline } from '@/chat/timeline';
import { Attachments } from '@/components/Attachments';
import { EditBox, MessageMenu } from '@/components/MessageActions';
import { usePageVisible } from '@/hooks/usePageVisible';

interface MessageThreadProps {
  thread: Thread | undefined;
  myUserId: string;
  /** Your messages up to this id are read by all other members. */
  readUpTo: string | null;
  /** For a group: user id → display name, to name the sender of each group of messages. */
  senderNames?: Record<string, string>;
  onLoadOlder(): Promise<void>;
  onRetry(clientId: string): void;
  /** Called with the newest stored message while the reader can see it. */
  onRead(messageId: string): void;
  /** Without onEdit and onDelete, your messages have no options. They give null, or an error. */
  onEdit?(messageId: string, text: string): Promise<string | null>;
  onDelete?(messageId: string): Promise<string | null>;
}

/**
 * The messages of one conversation.
 * - Stays at the bottom while the reader is at the bottom.
 * - When the reader scrolled up, a new message shows a "New messages" button instead of a jump.
 * - Older messages load at the top without a change of the reading position.
 * - The newest message counts as read only at the bottom of a visible page.
 */
export function MessageThread({
  thread,
  myUserId,
  readUpTo,
  senderNames,
  onLoadOlder,
  onRetry,
  onRead,
  onEdit,
  onDelete,
}: MessageThreadProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  /** The distance from the bottom before older messages were added at the top. */
  const restoreFromBottomRef = useRef<number | null>(null);
  const loadingOlderRef = useRef(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  // Updated only by scroll events. The layout effect reads atBottomRef, because it runs before the next render.
  const [atBottom, setAtBottom] = useState(true);
  const [seenNewestId, setSeenNewestId] = useState<string | null>(null);
  const pageVisible = usePageVisible();

  const messages = useMemo(() => thread?.messages ?? [], [thread?.messages]);
  const timeline = useMemo(() => buildTimeline(messages), [messages]);
  const newest = messages.at(-1);
  const newestStoredId = messages.filter((m) => m.status === 'sent').at(-1)?.id;
  const hasOlder = Boolean(thread?.nextCursor);
  const unseen =
    !atBottom && !!newest && newest.senderId !== myUserId && newest.id !== seenNewestId;

  function scrollToBottom() {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }

  function onScroll() {
    const box = scrollRef.current;
    if (!box) return;
    const near = isNearBottom(box);
    atBottomRef.current = near;
    setAtBottom(near);
    if (near) setSeenNewestId(newest?.id ?? null);
  }

  // Runs before the browser paints, so that the reader does not see a jump.
  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    if (restoreFromBottomRef.current !== null) {
      box.scrollTop = box.scrollHeight - restoreFromBottomRef.current;
      restoreFromBottomRef.current = null;
      return;
    }
    // Always follow your own new message. Follow others' messages only at the bottom.
    if (atBottomRef.current || newest?.senderId === myUserId) {
      box.scrollTop = box.scrollHeight;
      atBottomRef.current = true;
    }
  }, [newest?.id, newest?.senderId, myUserId, thread?.loaded]);

  async function loadOlder() {
    const box = scrollRef.current;
    if (!box || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    restoreFromBottomRef.current = box.scrollHeight - box.scrollTop;
    try {
      await onLoadOlder();
    } catch {
      restoreFromBottomRef.current = null;
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    if (atBottom && pageVisible && newestStoredId) onRead(newestStoredId);
  }, [atBottom, pageVisible, newestStoredId, onRead]);

  // Load older messages when the top of the list becomes visible.
  useEffect(() => {
    const top = topRef.current;
    if (!top || !hasOlder || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) void loadOlder();
      },
      { root: scrollRef.current, rootMargin: '200px 0px 0px 0px' },
    );
    observer.observe(top);
    return () => observer.disconnect();
  });

  if (!thread?.loaded) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
        Loading messages…
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="flex-1 overflow-y-auto px-4 pb-4"
        aria-label="Messages"
        role="log"
      >
        <div ref={topRef} />
        {hasOlder && (
          <div className="py-3 text-center">
            <button
              type="button"
              onClick={() => void loadOlder()}
              disabled={loadingOlder}
              className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {loadingOlder ? 'Loading…' : 'Load older messages'}
            </button>
          </div>
        )}
        {timeline.length === 0 && (
          <p className="mt-10 text-center text-sm text-slate-400">No messages yet. Say hello!</p>
        )}
        <ul>
          {timeline.map((item) =>
            item.kind === 'day' ? (
              <li key={item.key} className="sticky top-0 z-10 flex justify-center py-3">
                <span className="rounded-full bg-slate-200/90 px-3 py-0.5 text-xs font-medium text-slate-600 backdrop-blur dark:bg-slate-800/90 dark:text-slate-300">
                  {item.label}
                </span>
              </li>
            ) : item.kind === 'system' ? (
              <li key={item.key} className="my-2 flex justify-center px-6 text-center">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {item.message.text}
                </span>
              </li>
            ) : (
              <MessageBubble
                key={item.key}
                message={item.message}
                mine={item.message.senderId === myUserId}
                firstInGroup={item.firstInGroup}
                lastInGroup={item.lastInGroup}
                read={readUpTo !== null && item.message.id <= readUpTo}
                senderName={
                  senderNames && item.firstInGroup && item.message.senderId !== myUserId
                    ? (senderNames[item.message.senderId] ?? 'Former member')
                    : null
                }
                onRetry={onRetry}
                onEdit={onEdit}
                onDelete={onDelete}
              />
            ),
          )}
        </ul>
      </div>

      {unseen && (
        <button
          type="button"
          onClick={scrollToBottom}
          className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white shadow-lg hover:bg-indigo-500"
        >
          New messages ↓
        </button>
      )}
    </div>
  );
}

interface MessageBubbleProps {
  message: ChatMessage;
  mine: boolean;
  firstInGroup: boolean;
  lastInGroup: boolean;
  read: boolean;
  /** The name above the bubble, for the first message of a group from another member. */
  senderName: string | null;
  onRetry(clientId: string): void;
  onEdit?(messageId: string, text: string): Promise<string | null>;
  onDelete?(messageId: string): Promise<string | null>;
}

function MessageBubble({
  message,
  mine,
  firstInGroup,
  lastInGroup,
  read,
  senderName,
  onRetry,
  onEdit,
  onDelete,
}: MessageBubbleProps) {
  const [editing, setEditing] = useState(false);
  const failed = message.status === 'failed';
  const deleted = message.deletedAt !== null;
  const canChange = mine && message.status === 'sent' && !deleted && onEdit && onDelete;
  const colors = failed
    ? 'bg-rose-600 text-white'
    : mine
      ? 'bg-indigo-600 text-white'
      : 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100';
  // The corner next to the sender's side is square for all bubbles of a group except the last one.
  const corner = lastInGroup ? (mine ? 'rounded-br-md' : 'rounded-bl-md') : '';
  const linkColor =
    mine || failed ? 'text-white underline' : 'text-indigo-600 underline dark:text-indigo-400';

  return (
    <li
      className={`group flex items-start gap-1 ${mine ? 'justify-end' : 'justify-start'} ${firstInGroup ? 'mt-3' : 'mt-0.5'}`}
    >
      {canChange && !editing && (
        <MessageMenu
          mine={mine}
          onEdit={() => setEditing(true)}
          onDelete={() => onDelete(message.id)}
        />
      )}
      <div className={`flex max-w-[75%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
        {senderName && (
          <span className="mb-0.5 ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            {senderName}
          </span>
        )}
        {deleted && (
          <div
            className={`rounded-2xl border border-slate-200 px-3.5 py-2 text-sm italic text-slate-400 dark:border-slate-700 ${corner}`}
          >
            This message was deleted
          </div>
        )}
        {message.attachments.length > 0 && (
          <div className={`mb-0.5 ${message.status === 'sending' ? 'opacity-70' : ''}`}>
            <Attachments attachments={message.attachments} mine={mine} />
          </div>
        )}
        {editing && canChange ? (
          <EditBox
            initialText={message.text}
            allowEmpty={message.attachments.length > 0}
            onCancel={() => setEditing(false)}
            onSave={async (text) => {
              const failure = await onEdit(message.id, text);
              if (!failure) setEditing(false);
              return failure;
            }}
          />
        ) : (
          message.text && (
            <div
              className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm ${colors} ${corner} ${
                message.status === 'sending' ? 'opacity-70' : ''
              }`}
            >
              {splitLinks(message.text).map((part, i) =>
                part.type === 'link' ? (
                  <a
                    key={i}
                    href={part.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkColor}
                  >
                    {part.text}
                  </a>
                ) : (
                  <span key={i}>{part.text}</span>
                ),
              )}
            </div>
          )
        )}
        {(lastInGroup || message.status !== 'sent' || (message.editedAt && !deleted)) && (
          <div className="mt-0.5 text-[11px] text-slate-400">
            {message.editedAt && !deleted && <span className="mr-1">edited</span>}
            {message.status === 'sending' && 'Sending…'}
            {message.status === 'sent' && shortTime(message.createdAt)}
            {message.status === 'sent' && mine && (
              <span
                role="img"
                aria-label={read ? 'Read' : 'Sent'}
                className={`ml-1 ${read ? 'text-sky-500' : ''}`}
              >
                {read ? '✓✓' : '✓'}
              </span>
            )}
            {failed && (
              <button
                type="button"
                onClick={() => onRetry(message.clientId!)}
                className="text-rose-600 hover:underline"
              >
                Not sent. Retry
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
