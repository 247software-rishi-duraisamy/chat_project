import type { PublicUser } from '@letschat/shared';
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

  return (
    <div className="flex h-full">
      <aside className="hidden w-80 flex-col border-r border-slate-200 bg-white md:flex dark:border-slate-800 dark:bg-slate-900">
        <header className="flex h-16 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <span className="text-lg font-semibold tracking-tight">LetsChat</span>
          <StatusBadge status={status} />
        </header>
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-slate-400">
          Conversations will appear here
        </div>
        <footer className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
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

      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="flex items-center gap-3 md:hidden">
          <StatusBadge status={status} />
          <button
            type="button"
            onClick={onLogout}
            className="text-sm text-slate-500 hover:underline"
          >
            Log out
          </button>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {user.displayName}</h1>
        <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">
          Select a conversation to start messaging.
        </p>
      </main>
    </div>
  );
}
