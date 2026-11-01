import type { ConversationSummary, Presence } from '@letschat/shared';
import {
  avatarColor,
  conversationTitle,
  initials,
  previewText,
  shortTime,
  typingLabel,
} from '@/chat/format';

interface ConversationListProps {
  conversations: ConversationSummary[];
  loaded: boolean;
  error: boolean;
  onRetry(): void;
  selectedId: string | null;
  myUserId: string;
  onSelect(id: string): void;
  /** conversation id → the ids of the users who type. */
  typing: Record<string, string[]>;
  presence: Record<string, Presence>;
  /** Conversations without notifications. */
  muted?: string[];
}

/** The badge shows at most this number. */
const UNREAD_BADGE_MAX = 99;

export function ConversationList({
  conversations,
  loaded,
  error,
  onRetry,
  selectedId,
  myUserId,
  onSelect,
  typing,
  presence,
  muted = [],
}: ConversationListProps) {
  if (error && !loaded) {
    return (
      <div className="space-y-2 p-5 text-sm text-slate-500">
        <p>Could not load your conversations.</p>
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-slate-300 px-3 py-1 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!loaded) return <p className="p-5 text-sm text-slate-400">Loading conversations…</p>;
  if (conversations.length === 0) {
    return (
      <p className="p-5 text-sm text-slate-400">
        No conversations yet. Search for a person to start one.
      </p>
    );
  }

  return (
    <ul className="flex-1 overflow-y-auto" aria-label="Conversations">
      {conversations.map((c) => {
        const title = conversationTitle(c, myUserId);
        const last = c.lastMessage;
        const selected = c.id === selectedId;
        const other = c.members.find((m) => m.id !== myUserId);
        const online = c.type === 'direct' && !!other && presence[other.id]?.online === true;
        const typists = (typing[c.id] ?? []).map(
          (id) => c.members.find((m) => m.id === id)?.displayName ?? 'Someone',
        );
        const typingText = typingLabel(typists, c.type === 'direct');
        // The open conversation is read at once, so a badge there only flickers.
        const unread = selected ? 0 : c.unreadCount;
        return (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => onSelect(c.id)}
              aria-current={selected ? 'true' : undefined}
              className={`flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                selected ? 'bg-indigo-50 dark:bg-indigo-950/50' : ''
              }`}
            >
              <span className="relative shrink-0">
                <span
                  className={`flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold ${avatarColor(
                    c.type === 'group' ? c.id : (other?.id ?? c.id),
                  )}`}
                >
                  {initials(title)}
                </span>
                {online && (
                  <span
                    role="img"
                    aria-label="online"
                    className="absolute right-0 bottom-0 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
                  />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`truncate text-sm ${unread ? 'font-semibold' : 'font-medium'}`}>
                    {title}
                    {muted.includes(c.id) && (
                      <span role="img" aria-label="muted" className="ml-1 text-xs opacity-60">
                        🔕
                      </span>
                    )}
                  </span>
                  {last && (
                    <span className="shrink-0 text-xs text-slate-400">
                      {shortTime(last.createdAt)}
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-2">
                  {typingText ? (
                    <span className="flex-1 truncate text-xs text-indigo-600 italic dark:text-indigo-400">
                      {typingText}
                    </span>
                  ) : (
                    <span
                      className={`flex-1 truncate text-xs ${
                        unread
                          ? 'font-medium text-slate-800 dark:text-slate-100'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {previewText(c, myUserId)}
                    </span>
                  )}
                  {unread > 0 && (
                    <span
                      aria-label={`${unread} unread messages`}
                      className="shrink-0 rounded-full bg-indigo-600 px-1.5 py-0.5 text-[11px] leading-none font-semibold text-white"
                    >
                      {unread > UNREAD_BADGE_MAX ? `${UNREAD_BADGE_MAX}+` : unread}
                    </span>
                  )}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
