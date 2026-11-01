import { useEffect, useState, type ReactNode } from 'react';
import {
  MESSAGE_SEARCH_MIN_LENGTH,
  messagePreview,
  type ConversationSummary,
  type Message,
} from '@letschat/shared';
import { conversationTitle, shortTime } from '@/chat/format';
import { chatApi } from '@/lib/chatApi';

const SEARCH_DELAY_MS = 300;
/** The number of characters before the match that a result shows. */
const SNIPPET_BEFORE = 30;
const SNIPPET_LENGTH = 90;

/**
 * The part of a text around the first match of the query, with any letter case.
 * Without a match, for example when the file name matched, `before` holds the whole text.
 */
export function searchSnippet(
  text: string,
  query: string,
): { before: string; match: string; after: string } {
  const index = text.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0 || !query) return { before: text, match: '', after: '' };
  const start = Math.max(0, index - SNIPPET_BEFORE);
  const end = index + query.length;
  const afterEnd = Math.max(end, start + SNIPPET_LENGTH);
  return {
    before: (start > 0 ? '…' : '') + text.slice(start, index),
    match: text.slice(index, end),
    after: text.slice(end, afterEnd) + (afterEnd < text.length ? '…' : ''),
  };
}

interface Results {
  query: string;
  messages: Message[];
  nextCursor: string | null;
  failed: boolean;
}

interface MessageSearchProps {
  conversations: ConversationSummary[];
  myUserId: string;
  /** Called with the message that the user picks in the results. */
  onOpen(message: Message): void;
  /** Shows while there is no search, for example the conversation list. */
  children: ReactNode;
}

/** Search in the messages of all your conversations. The results take the place of the children. */
export function MessageSearch({ conversations, myUserId, onOpen, children }: MessageSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const trimmed = query.trim();
  const searching = trimmed.length >= MESSAGE_SEARCH_MIN_LENGTH;
  const current = results?.query === trimmed ? results : null;

  useEffect(() => {
    if (!searching) return;
    let active = true;
    // Wait until the user stops typing, so that each key press does not send a request.
    const timer = setTimeout(() => {
      chatApi.searchMessages(trimmed, undefined).then(
        (page) => active && setResults({ query: trimmed, ...page, failed: false }),
        () =>
          active && setResults({ query: trimmed, messages: [], nextCursor: null, failed: true }),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmed, searching]);

  async function loadMore() {
    if (!current?.nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await chatApi.searchMessages(current.query, current.nextCursor);
      setResults((r) =>
        r?.query === current.query
          ? { ...r, messages: [...r.messages, ...page.messages], nextCursor: page.nextCursor }
          : r,
      );
    } catch {
      setResults((r) => (r?.query === current.query ? { ...r, failed: true } : r));
    } finally {
      setLoadingMore(false);
    }
  }

  function describe(message: Message) {
    const conversation = conversations.find((c) => c.id === message.conversationId);
    const title = conversation ? conversationTitle(conversation, myUserId) : 'Conversation';
    const sender =
      message.senderId === myUserId
        ? 'You'
        : (conversation?.members.find((m) => m.id === message.senderId)?.displayName ??
          'Former member');
    return { title, sender, group: conversation?.type === 'group' };
  }

  return (
    <>
      <div className="relative border-b border-slate-200 p-3 dark:border-slate-800">
        <input
          type="search"
          aria-label="Search messages"
          placeholder="Search messages"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 pr-8 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800"
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setQuery('')}
            className="absolute top-1/2 right-5 -translate-y-1/2 text-slate-400 hover:text-slate-600"
          >
            ✕
          </button>
        )}
      </div>
      {!searching ? (
        children
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto" aria-label="Search results">
          {!current && <p className="p-5 text-sm text-slate-400">Searching…</p>}
          {current?.failed && current.messages.length === 0 && (
            <p className="p-5 text-sm text-rose-600">Could not search. Try again.</p>
          )}
          {current && !current.failed && current.messages.length === 0 && (
            <p className="p-5 text-sm text-slate-400">No messages found</p>
          )}
          <ul>
            {current?.messages.map((message) => {
              const { title, sender, group } = describe(message);
              const snippet = searchSnippet(message.text || messagePreview(message), trimmed);
              return (
                <li key={message.id}>
                  <button
                    type="button"
                    onClick={() => onOpen(message)}
                    className="block w-full border-b border-slate-100 px-5 py-2.5 text-left hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium">{title}</span>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {shortTime(message.createdAt)}
                      </span>
                    </span>
                    <span className="line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                      {(group || sender === 'You') && <span>{sender}: </span>}
                      {snippet.before}
                      {snippet.match && (
                        <mark className="rounded bg-amber-200 px-0.5 text-slate-900 dark:bg-amber-500/40 dark:text-slate-100">
                          {snippet.match}
                        </mark>
                      )}
                      {snippet.after}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {current?.nextCursor && (
            <div className="p-3 text-center">
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
              >
                {loadingMore ? 'Loading…' : 'More results'}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
