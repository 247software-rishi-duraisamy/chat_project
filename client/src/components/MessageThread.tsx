import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Reaction, ReactionEmoji } from '@letschat/shared';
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
  /** User id → display name of all members, to name the sender in the quote of a reply. */
  memberNames?: Record<string, string>;
  onLoadOlder(): Promise<void>;
  onRetry(clientId: string): void;
  /** Called with the newest stored message while the reader can see it. */
  onRead(messageId: string): void;
  /** Without it, messages have no Reply action. */
  onReply?(message: ChatMessage): void;
  /** Without onEdit and onDelete, your messages have no Edit and Delete. They give null, or an error. */
  onEdit?(messageId: string, text: string): Promise<string | null>;
  onDelete?(messageId: string): Promise<string | null>;
  /** Without it, messages have no reactions to add. on: false removes your reaction. */
  onReact?(messageId: string, emoji: ReactionEmoji, on: boolean): void;
  /** A message to scroll to, for example a search result. Older pages load until it is there. */
  jumpToId?: string | null;
  /** Called when the jump is done, or when the message is not in the conversation. */
  onJumped?(): void;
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
  memberNames,
  onLoadOlder,
  onRetry,
  onRead,
  onReply,
  onEdit,
  onDelete,
  onReact,
  jumpToId,
  onJumped,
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
  /** The message that a click on a quote showed. It has a short highlight. */
  const [highlightId, setHighlightId] = useState<string | null>(null);

  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), 1500);
    return () => clearTimeout(timer);
  }, [highlightId]);

  /** Scrolls to the original of a reply. An original in an older page that is not loaded stays hidden. */
  function showMessage(messageId: string) {
    const element = document.getElementById(`message-${messageId}`);
    if (!element) return;
    element.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setHighlightId(messageId);
  }

  const nameOf = (userId: string) =>
    userId === myUserId
      ? 'You'
      : (memberNames?.[userId] ?? senderNames?.[userId] ?? 'Former member');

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

  /** @returns False when the load failed. */
  async function loadOlder(): Promise<boolean> {
    const box = scrollRef.current;
    if (!box || loadingOlderRef.current) return true;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    restoreFromBottomRef.current = box.scrollHeight - box.scrollTop;
    try {
      await onLoadOlder();
      return true;
    } catch {
      restoreFromBottomRef.current = null;
      return false;
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    if (atBottom && pageVisible && newestStoredId) onRead(newestStoredId);
  }, [atBottom, pageVisible, newestStoredId, onRead]);

  /** The last jump that is done, so that each jump runs once. */
  const jumpedRef = useRef<string | null>(null);
  // Runs after each render: each loaded page can bring the message of the jump.
  useEffect(() => {
    if (!jumpToId || !thread?.loaded || jumpedRef.current === jumpToId) return;
    const finish = () => {
      jumpedRef.current = jumpToId;
      onJumped?.();
    };
    if (loadingOlderRef.current) return;
    void (async () => {
      if (document.getElementById(`message-${jumpToId}`)) {
        showMessage(jumpToId);
        finish();
      } else if (!hasOlder) {
        finish();
      } else if (!(await loadOlder())) {
        // A failed load stops the jump, so that a server error does not start a loop.
        finish();
      }
    })();
  });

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
                highlighted={item.message.id === highlightId}
                quoteName={item.message.replyTo ? nameOf(item.message.replyTo.senderId) : null}
                onQuoteClick={showMessage}
                onReply={onReply}
                onEdit={onEdit}
                onDelete={onDelete}
                onReact={onReact}
                myUserId={myUserId}
                nameOf={nameOf}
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
  highlighted: boolean;
  /** The sender name in the quote of a reply. Null for a message that is not a reply. */
  quoteName: string | null;
  onQuoteClick(messageId: string): void;
  onReply?(message: ChatMessage): void;
  onEdit?(messageId: string, text: string): Promise<string | null>;
  onDelete?(messageId: string): Promise<string | null>;
  onReact?(messageId: string, emoji: ReactionEmoji, on: boolean): void;
  myUserId: string;
  /** The display name of a member, "You" for you. */
  nameOf(userId: string): string;
}

function MessageBubble({
  message,
  mine,
  firstInGroup,
  lastInGroup,
  read,
  senderName,
  onRetry,
  highlighted,
  quoteName,
  onQuoteClick,
  onReply,
  onEdit,
  onDelete,
  onReact,
  myUserId,
  nameOf,
}: MessageBubbleProps) {
  const [editing, setEditing] = useState(false);
  const failed = message.status === 'failed';
  const deleted = message.deletedAt !== null;
  const canChange = mine && message.status === 'sent' && !deleted && onEdit && onDelete;
  const canReply = message.status === 'sent' && !deleted && onReply;
  const canReact = message.status === 'sent' && !deleted && onReact;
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
      id={`message-${message.id}`}
      className={`group flex items-start gap-1 rounded-lg transition-colors duration-700 ${mine ? 'justify-end' : 'justify-start'} ${firstInGroup ? 'mt-3' : 'mt-0.5'} ${
        highlighted ? 'bg-indigo-100 dark:bg-indigo-950' : ''
      }`}
    >
      {(canChange || canReply || canReact) && !editing && (
        <MessageMenu
          mine={mine}
          onReact={canReact ? (emoji) => onReact(message.id, emoji, true) : undefined}
          onReply={canReply ? () => onReply(message) : undefined}
          onEdit={canChange ? () => setEditing(true) : undefined}
          onDelete={canChange ? () => onDelete(message.id) : undefined}
        />
      )}
      <div className={`flex max-w-[75%] flex-col ${mine ? 'items-end' : 'items-start'}`}>
        {senderName && (
          <span className="mb-0.5 ml-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            {senderName}
          </span>
        )}
        {message.replyTo && quoteName && !deleted && (
          <button
            type="button"
            onClick={() => onQuoteClick(message.replyTo!.id)}
            aria-label={`Reply to ${quoteName}: ${message.replyTo.preview}`}
            className="mb-0.5 max-w-full rounded-xl border-l-4 border-indigo-400 bg-slate-100 px-3 py-1 text-left text-xs hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
          >
            <span className="block font-medium text-indigo-600 dark:text-indigo-400">
              {quoteName}
            </span>
            <span
              className={`block truncate text-slate-500 ${message.replyTo.deleted ? 'italic' : ''}`}
            >
              {message.replyTo.preview}
            </span>
          </button>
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
        {message.reactions.length > 0 && !deleted && (
          <Reactions
            reactions={message.reactions}
            myUserId={myUserId}
            nameOf={nameOf}
            onToggle={canReact ? (emoji, on) => onReact(message.id, emoji, on) : undefined}
          />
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

/**
 * The reactions under a message: each emoji with its count. A click adds your reaction, or
 * removes it when you reacted with that emoji already.
 * @param onToggle Without it, the chips only show the reactions.
 */
function Reactions({
  reactions,
  myUserId,
  nameOf,
  onToggle,
}: {
  reactions: Reaction[];
  myUserId: string;
  nameOf(userId: string): string;
  onToggle?(emoji: ReactionEmoji, on: boolean): void;
}) {
  return (
    <div className="mt-0.5 flex flex-wrap gap-1">
      {reactions.map(({ emoji, userIds }) => {
        const reacted = userIds.includes(myUserId);
        const names = userIds.map(nameOf).join(', ');
        return (
          <button
            key={emoji}
            type="button"
            aria-pressed={reacted}
            aria-label={`${emoji} ${userIds.length}: ${names}`}
            title={names}
            disabled={!onToggle}
            onClick={() => onToggle?.(emoji, !reacted)}
            className={`flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
              reacted
                ? 'border-indigo-400 bg-indigo-50 text-indigo-700 dark:border-indigo-500 dark:bg-indigo-950 dark:text-indigo-300'
                : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
            } ${onToggle ? 'hover:border-indigo-400' : ''}`}
          >
            <span className="text-sm leading-none">{emoji}</span>
            {userIds.length}
          </button>
        );
      })}
    </div>
  );
}
