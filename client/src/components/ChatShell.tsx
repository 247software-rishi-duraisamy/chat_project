import type { PublicUser } from '@letschat/shared';
import { conversationTitle } from '@/chat/format';
import { useChat } from '@/chat/useChat';
import { Composer } from '@/components/Composer';
import { ConversationList } from '@/components/ConversationList';
import { MessageThread } from '@/components/MessageThread';
import { NewChat } from '@/components/NewChat';
import { StatusBadge } from '@/components/StatusBadge';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { socket } from '@/lib/socket';

interface ChatShellProps {
  user: PublicUser;
  onLogout(): void;
  renewSession(): Promise<boolean>;
}

export function ChatShell({ user, onLogout, renewSession }: ChatShellProps) {
  const status = useConnectionStatus(socket, renewSession);
  const { state, selectedId, select, send, retry, loadOlder, openDirect } = useChat(
    socket,
    user.id,
  );
  const selected = state.conversations.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="flex h-full">
      {/* On a phone, the list and the conversation take the full width, one at a time. */}
      <aside
        className={`w-full flex-col border-r border-slate-200 bg-white md:flex md:w-80 dark:border-slate-800 dark:bg-slate-900 ${
          selected ? 'hidden' : 'flex'
        }`}
      >
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <span className="text-lg font-semibold tracking-tight">LetsChat</span>
          <StatusBadge status={status} />
        </header>
        <NewChat onOpen={openDirect} />
        <ConversationList
          conversations={state.conversations}
          loaded={state.conversationsLoaded}
          selectedId={selectedId}
          myUserId={user.id}
          onSelect={select}
        />
        <footer className="mt-auto flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{user.displayName}</p>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Log out
          </button>
        </footer>
      </aside>

      <main className={`min-w-0 flex-1 flex-col ${selected ? 'flex' : 'hidden md:flex'}`}>
        {selected ? (
          <>
            <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => select(null)}
                className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 md:hidden dark:hover:bg-slate-800"
                aria-label="Back to conversations"
              >
                ←
              </button>
              <h1 className="truncate font-semibold">{conversationTitle(selected, user.id)}</h1>
              <span className="ml-auto md:hidden">
                <StatusBadge status={status} />
              </span>
            </header>
            <MessageThread
              thread={state.threads[selected.id]}
              myUserId={user.id}
              onLoadOlder={loadOlder}
              onRetry={(clientId) => retry(selected.id, clientId)}
            />
            <Composer key={selected.id} onSend={send} />
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <h1 className="text-2xl font-semibold tracking-tight">Welcome, {user.displayName}</h1>
            <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">
              Select a conversation, or search for a person to start one.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
