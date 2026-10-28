import { useState } from 'react';
import type { PublicUser } from '@letschat/shared';
import { avatarColor, conversationTitle, initials } from '@/chat/format';
import { useChat } from '@/chat/useChat';
import { Composer } from '@/components/Composer';
import { ConversationList } from '@/components/ConversationList';
import { MessageThread } from '@/components/MessageThread';
import { NewChat } from '@/components/NewChat';
import { ProfileForm } from '@/components/ProfileForm';
import { StatusBadge } from '@/components/StatusBadge';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { useConversationRoute } from '@/hooks/useConversationRoute';
import { socket } from '@/lib/socket';

interface ChatShellProps {
  user: PublicUser;
  onLogout(): void;
  onUpdateProfile(displayName: string): Promise<void>;
  renewSession(): Promise<boolean>;
}

export function ChatShell({ user, onLogout, onUpdateProfile, renewSession }: ChatShellProps) {
  const status = useConnectionStatus(socket, renewSession);
  const [selectedId, navigate] = useConversationRoute();
  const { state, send, retry, loadOlder, openDirect, reloadConversations } = useChat(
    socket,
    user.id,
    selectedId,
  );
  const [editingProfile, setEditingProfile] = useState(false);

  const selected = state.conversations.find((c) => c.id === selectedId) ?? null;
  // The address names a conversation that the list does not have: it does not exist, or it is not yours.
  const notFound = selectedId !== null && state.conversationsLoaded && !selected;
  const open = selectedId !== null;

  return (
    <div className="flex h-full">
      {/* On a phone, the list and the conversation take the full width, one at a time. */}
      <aside
        className={`w-full flex-col border-r border-slate-200 bg-white md:flex md:w-80 dark:border-slate-800 dark:bg-slate-900 ${
          open ? 'hidden' : 'flex'
        }`}
      >
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-5 dark:border-slate-800">
          <span className="text-lg font-semibold tracking-tight">LetsChat</span>
          <StatusBadge status={status} />
        </header>
        <NewChat onOpen={async (userId) => navigate(await openDirect(userId))} />
        <ConversationList
          conversations={state.conversations}
          loaded={state.conversationsLoaded}
          error={state.conversationsError}
          onRetry={() => void reloadConversations()}
          selectedId={selectedId}
          myUserId={user.id}
          onSelect={navigate}
        />
        {editingProfile ? (
          <ProfileForm
            displayName={user.displayName}
            onSave={onUpdateProfile}
            onDone={() => setEditingProfile(false)}
          />
        ) : (
          <footer className="mt-auto flex items-center gap-3 border-t border-slate-200 px-5 py-3 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setEditingProfile(true)}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:opacity-80"
              title="Edit your profile"
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${avatarColor(user.id)}`}
              >
                {initials(user.displayName)}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{user.displayName}</span>
                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">
                  {user.email}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Log out
            </button>
          </footer>
        )}
      </aside>

      <main className={`min-w-0 flex-1 flex-col ${open ? 'flex' : 'hidden md:flex'}`}>
        {selected ? (
          <>
            <header className="flex h-16 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => navigate(null)}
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
            {/* The key gives each conversation its own scroll state. */}
            <MessageThread
              key={selected.id}
              thread={state.threads[selected.id]}
              myUserId={user.id}
              onLoadOlder={loadOlder}
              onRetry={(clientId) => retry(selected.id, clientId)}
            />
            <Composer key={`composer:${selected.id}`} onSend={send} />
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            {notFound ? (
              <>
                <h1 className="text-xl font-semibold tracking-tight">Conversation not found</h1>
                <button
                  type="button"
                  onClick={() => navigate(null)}
                  className="text-sm text-indigo-600 hover:underline dark:text-indigo-400"
                >
                  Back to your conversations
                </button>
              </>
            ) : open ? (
              <p className="text-sm text-slate-400">Loading…</p>
            ) : (
              <>
                <h1 className="text-2xl font-semibold tracking-tight">
                  Welcome, {user.displayName}
                </h1>
                <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">
                  Select a conversation, or search for a person to start one.
                </p>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
