import type { ConversationSummary } from '@letschat/shared';
import { conversationTitle, initials, shortTime } from '@/chat/format';

interface ConversationListProps {
  conversations: ConversationSummary[];
  loaded: boolean;
  selectedId: string | null;
  myUserId: string;
  onSelect(id: string): void;
}

export function ConversationList({
  conversations,
  loaded,
  selectedId,
  myUserId,
  onSelect,
}: ConversationListProps) {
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
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-sm font-semibold text-indigo-700 dark:bg-indigo-900 dark:text-indigo-200">
                {initials(title)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-medium">{title}</span>
                  {last && (
                    <span className="shrink-0 text-xs text-slate-400">
                      {shortTime(last.createdAt)}
                    </span>
                  )}
                </span>
                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                  {last
                    ? `${last.senderId === myUserId ? 'You: ' : ''}${last.preview}`
                    : 'No messages yet'}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
