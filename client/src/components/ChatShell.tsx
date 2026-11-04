import { useEffect, useMemo, useState } from 'react';
import {
  messagePreview,
  type ConversationSummary,
  type Presence,
  type PublicUser,
  type ReplyPreview,
} from '@letschat/shared';
import {
  avatarColor,
  conversationTitle,
  initials,
  lastSeenLabel,
  othersReadUpTo,
  typingLabel,
} from '@/chat/format';
import { useCall } from '@/calls/useCall';
import { useCallAlerts } from '@/calls/useCallAlerts';
import { useChat } from '@/chat/useChat';
import { useMutedConversations, useNotifications } from '@/chat/useNotifications';
import { usePresence } from '@/chat/usePresence';
import { useTyping } from '@/chat/useTyping';
import { CallView } from '@/components/CallView';
import { Composer } from '@/components/Composer';
import { ConversationList } from '@/components/ConversationList';
import { GroupInfo } from '@/components/GroupInfo';
import { MessageSearch } from '@/components/MessageSearch';
import { MessageThread } from '@/components/MessageThread';
import { MuteButton, NotificationPrompt } from '@/components/Notifications';
import { NewChat } from '@/components/NewChat';
import { NewGroup } from '@/components/NewGroup';
import { ProfileForm } from '@/components/ProfileForm';
import { StatusBadge } from '@/components/StatusBadge';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import { useConversationRoute } from '@/hooks/useConversationRoute';
import { socket } from '@/lib/socket';
import { uploadFile } from '@/lib/uploads';

interface ChatShellProps {
  user: PublicUser;
  onLogout(): void;
  onUpdateProfile(displayName: string): Promise<void>;
  renewSession(): Promise<boolean>;
}

const APP_TITLE = 'LetsChat';

/** The line under the conversation name: who types, or the presence of the other person. */
function headerStatus(
  conversation: ConversationSummary,
  myUserId: string,
  typists: string[],
  presence: Record<string, Presence>,
): string | null {
  const direct = conversation.type === 'direct';
  const names = typists.map(
    (id) => conversation.members.find((m) => m.id === id)?.displayName ?? 'Someone',
  );
  const typing = typingLabel(names, direct);
  if (typing) return typing;
  if (!direct) return `${conversation.members.length} members`;
  const other = conversation.members.find((m) => m.id !== myUserId);
  const status = other ? presence[other.id] : undefined;
  if (!status) return null;
  return status.online ? 'online' : lastSeenLabel(status.lastSeenAt);
}

export function ChatShell({ user, onLogout, onUpdateProfile, renewSession }: ChatShellProps) {
  const status = useConnectionStatus(socket, renewSession);
  const [selectedId, navigate] = useConversationRoute();
  const {
    state,
    send,
    retry,
    editMessage,
    deleteMessage,
    reactToMessage,
    loadOlder,
    markRead,
    openDirect,
    createGroup,
    applyConversation,
    removeConversation,
    reloadConversations,
  } = useChat(socket, user.id, selectedId);
  const [creatingGroup, setCreatingGroup] = useState(false);
  /** The id of the group whose info panel is open. */
  const [infoFor, setInfoFor] = useState<string | null>(null);
  const { typing, notifyTyping } = useTyping(socket);
  const contactIds = useMemo(
    () =>
      state.conversations.flatMap((c) => c.members.map((m) => m.id)).filter((id) => id !== user.id),
    [state.conversations, user.id],
  );
  const presence = usePresence(socket, contactIds);
  const [editingProfile, setEditingProfile] = useState(false);
  /** The message that the next message answers. It belongs to one conversation. */
  const [reply, setReply] = useState<{ conversationId: string; replyTo: ReplyPreview } | null>(
    null,
  );

  /** A search result to show in its conversation. */
  const [jump, setJump] = useState<{ conversationId: string; messageId: string } | null>(null);

  const { muted, toggleMute } = useMutedConversations(user.id);
  const { permission, requestPermission } = useNotifications(socket, {
    myUserId: user.id,
    conversations: state.conversations,
    selectedId,
    muted,
    onOpen: navigate,
  });
  const [promptDismissed, setPromptDismissed] = useState(false);
  const calls = useCall(socket);
  const { call } = calls;
  const callPeerName =
    call.phase === 'idle'
      ? ''
      : (state.conversations
          .find((c) => c.id === call.conversationId)
          ?.members.find((m) => m.id === call.peerId)?.displayName ?? 'Someone');
  useCallAlerts(call, callPeerName);
  const canCall = status === 'connected' && (call.phase === 'idle' || call.phase === 'ended');

  const totalUnread = state.conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) ${APP_TITLE}` : APP_TITLE;
  }, [totalUnread]);

  const selected = state.conversations.find((c) => c.id === selectedId) ?? null;
  // The address names a conversation that the list does not have: it does not exist, or it is not yours.
  const notFound = selectedId !== null && state.conversationsLoaded && !selected;
  const open = selectedId !== null;
  const infoOpen = selected?.type === 'group' && infoFor === selected.id;
  const memberNames = useMemo(
    () => (selected ? Object.fromEntries(selected.members.map((m) => [m.id, m.displayName])) : {}),
    [selected],
  );
  const senderNames = selected?.type === 'group' ? memberNames : undefined;
  const replyTo = reply && reply.conversationId === selected?.id ? reply.replyTo : null;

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
        {!promptDismissed && (
          <NotificationPrompt
            permission={permission}
            onEnable={() => void requestPermission()}
            onDismiss={() => setPromptDismissed(true)}
          />
        )}
        {creatingGroup ? (
          <NewGroup
            onCreate={async (name, memberIds) => {
              navigate(await createGroup(name, memberIds));
              setCreatingGroup(false);
            }}
            onCancel={() => setCreatingGroup(false)}
          />
        ) : (
          <NewChat
            onOpen={async (userId) => navigate(await openDirect(userId))}
            onNewGroup={() => setCreatingGroup(true)}
          />
        )}
        <MessageSearch
          conversations={state.conversations}
          myUserId={user.id}
          onOpen={(message) => {
            setJump({ conversationId: message.conversationId, messageId: message.id });
            navigate(message.conversationId);
          }}
        >
          <ConversationList
            conversations={state.conversations}
            loaded={state.conversationsLoaded}
            error={state.conversationsError}
            onRetry={() => void reloadConversations()}
            selectedId={selectedId}
            myUserId={user.id}
            onSelect={navigate}
            typing={typing}
            presence={presence}
            muted={muted}
          />
        </MessageSearch>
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

      <main className={`min-w-0 flex-1 flex-col ${open && !infoOpen ? 'flex' : 'hidden md:flex'}`}>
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
              <div className="min-w-0">
                <h1 className="truncate font-semibold">{conversationTitle(selected, user.id)}</h1>
                <HeaderStatus
                  text={headerStatus(selected, user.id, typing[selected.id] ?? [], presence)}
                />
              </div>
              {selected.type === 'direct' &&
                (['audio', 'video'] as const).map((kind) => {
                  const peer = selected.members.find((m) => m.id !== user.id);
                  return (
                    <button
                      key={kind}
                      type="button"
                      disabled={!canCall || !peer}
                      onClick={() => peer && void calls.start(selected.id, peer.id, kind)}
                      aria-label={kind === 'video' ? 'Video call' : 'Voice call'}
                      title={kind === 'video' ? 'Video call' : 'Voice call'}
                      className={`${kind === 'audio' ? 'ml-auto' : ''} rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800`}
                    >
                      {kind === 'video' ? '🎥' : '📞'}
                    </button>
                  );
                })}
              <span className={selected.type === 'direct' ? '' : 'ml-auto'}>
                <MuteButton
                  muted={muted.includes(selected.id)}
                  onToggle={() => toggleMute(selected.id)}
                />
              </span>
              {selected.type === 'group' && (
                <button
                  type="button"
                  onClick={() => setInfoFor(infoOpen ? null : selected.id)}
                  aria-label="Group info"
                  aria-expanded={infoOpen}
                  className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  ⓘ
                </button>
              )}
              <span className="md:hidden">
                <StatusBadge status={status} />
              </span>
            </header>
            {/* The key gives each conversation its own scroll state. */}
            <MessageThread
              key={selected.id}
              thread={state.threads[selected.id]}
              myUserId={user.id}
              readUpTo={othersReadUpTo(selected, user.id)}
              senderNames={senderNames}
              memberNames={memberNames}
              onLoadOlder={loadOlder}
              onRetry={(clientId) => retry(selected.id, clientId)}
              onRead={(messageId) => markRead(selected.id, messageId)}
              onReply={(message) =>
                setReply({
                  conversationId: selected.id,
                  replyTo: {
                    id: message.id,
                    senderId: message.senderId,
                    preview: messagePreview(message),
                    deleted: false,
                  },
                })
              }
              onEdit={editMessage}
              onDelete={deleteMessage}
              onReact={reactToMessage}
              jumpToId={jump?.conversationId === selected.id ? jump.messageId : null}
              onJumped={() => setJump(null)}
            />
            <Composer
              key={`composer:${selected.id}`}
              onSend={(text, attachments) => {
                send(text, attachments, replyTo ?? undefined);
                setReply(null);
              }}
              replyTo={
                replyTo && {
                  senderName:
                    replyTo.senderId === user.id
                      ? 'yourself'
                      : (memberNames[replyTo.senderId] ?? 'Former member'),
                  preview: replyTo.preview,
                }
              }
              onCancelReply={() => setReply(null)}
              onTyping={(text) => notifyTyping(selected.id, text)}
              uploadFile={(file, onProgress, signal, details) =>
                uploadFile(selected.id, file, onProgress, signal, details)
              }
            />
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

      {infoOpen && (
        <GroupInfo
          key={selected.id}
          conversation={selected}
          myUserId={user.id}
          presence={presence}
          onClose={() => setInfoFor(null)}
          onChanged={applyConversation}
          onLeft={() => {
            removeConversation(selected.id);
            setInfoFor(null);
            navigate(null);
          }}
        />
      )}
      {call.phase !== 'idle' && (
        <CallView
          call={call}
          peerName={callPeerName}
          localStream={calls.localStream}
          remoteStream={calls.remoteStream}
          muted={calls.muted}
          cameraOff={calls.cameraOff}
          onAccept={() => void calls.accept()}
          onDecline={calls.decline}
          onHangUp={calls.hangUp}
          onToggleMute={calls.toggleMute}
          onToggleCamera={calls.toggleCamera}
        />
      )}
    </div>
  );
}

function HeaderStatus({ text }: { text: string | null }) {
  if (!text) return null;
  const highlighted = text === 'online' || text.endsWith('typing…');
  return (
    <p
      className={`truncate text-xs ${
        highlighted ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'
      }`}
    >
      {text}
    </p>
  );
}
