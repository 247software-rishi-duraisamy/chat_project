import { useState, type FormEvent } from 'react';
import {
  GROUP_NAME_MAX_LENGTH,
  canChangeRoles,
  canEditGroup,
  canRemoveMember,
  type ConversationMember,
  type ConversationResponse,
  type ConversationSummary,
  type Presence,
} from '@letschat/shared';
import { avatarColor, initials } from '@/chat/format';
import { PeopleSearch } from '@/components/PeopleSearch';
import { ApiRequestError } from '@/lib/api';
import { chatApi } from '@/lib/chatApi';

interface GroupInfoProps {
  conversation: ConversationSummary;
  myUserId: string;
  presence: Record<string, Presence>;
  onClose(): void;
  /** Gets the group after a change, for the conversation list. */
  onChanged(conversation: ConversationSummary): void;
  onLeft(): void;
}

const ROLE_ORDER = { owner: 0, admin: 1, member: 2 } as const;

/** The members of a group, and the actions that the role of the user allows. */
export function GroupInfo({
  conversation,
  myUserId,
  presence,
  onClose,
  onChanged,
  onLeft,
}: GroupInfoProps) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(conversation.name ?? '');
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { id } = conversation;
  const myRole = conversation.members.find((m) => m.id === myUserId)?.role ?? 'member';
  const members = [...conversation.members].sort(
    (a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.displayName.localeCompare(b.displayName),
  );

  /** Runs a change on the server, then reports the changed group. Shows the error of a refusal. */
  async function run(action: () => Promise<ConversationResponse | undefined>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result) onChanged(result.conversation);
      return true;
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'The change did not work');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function rename(event: FormEvent) {
    event.preventDefault();
    if (await run(() => chatApi.renameGroup(id, name))) setRenaming(false);
  }

  async function leave() {
    if (await run(() => chatApi.removeMember(id, myUserId))) onLeft();
  }

  return (
    <aside
      aria-label="Group info"
      className="flex h-full w-full flex-col border-l border-slate-200 bg-white md:w-80 dark:border-slate-800 dark:bg-slate-900"
    >
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-4 dark:border-slate-800">
        <h2 className="font-semibold">Group info</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close group info"
          className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          ✕
        </button>
      </header>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {renaming ? (
          <form onSubmit={rename} className="space-y-2">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Group name
              </span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={GROUP_NAME_MAX_LENGTH}
                autoFocus
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-800"
              />
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenaming(false)}
                className="rounded-lg px-3 py-1 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="rounded-lg bg-indigo-600 px-3 py-1 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-lg font-semibold">{conversation.name}</p>
            {canEditGroup(myRole) && (
              <button
                type="button"
                onClick={() => {
                  setName(conversation.name ?? '');
                  setRenaming(true);
                }}
                className="shrink-0 text-sm text-indigo-600 hover:underline dark:text-indigo-400"
              >
                Rename
              </button>
            )}
          </div>
        )}

        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        {canEditGroup(myRole) && (
          <PeopleSearch
            label="Add people"
            placeholder="Add people to the group"
            excludeIds={conversation.members.map((m) => m.id)}
            onPick={(user) => void run(() => chatApi.addMembers(id, [user.id]))}
          />
        )}

        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-slate-500 uppercase dark:text-slate-400">
            {conversation.members.length} members
          </h3>
          <ul aria-label="Members" className="space-y-1">
            {members.map((member) => (
              <MemberRow
                key={member.id}
                member={member}
                me={member.id === myUserId}
                online={presence[member.id]?.online === true}
                canRemove={member.id !== myUserId && canRemoveMember(myRole, member.role)}
                canSetRole={
                  canChangeRoles(myRole) && member.role !== 'owner' && member.id !== myUserId
                }
                busy={busy}
                onRemove={() => void run(() => chatApi.removeMember(id, member.id))}
                onSetRole={(role) => void run(() => chatApi.setRole(id, member.id, role))}
              />
            ))}
          </ul>
        </section>
      </div>

      <footer className="border-t border-slate-200 p-4 dark:border-slate-800">
        {confirmLeave ? (
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm">Leave this group?</span>
            <span className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmLeave(false)}
                className="rounded-lg px-3 py-1 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void leave()}
                className="rounded-lg bg-rose-600 px-3 py-1 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
              >
                Yes, leave
              </button>
            </span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmLeave(true)}
            className="text-sm font-medium text-rose-600 hover:underline dark:text-rose-400"
          >
            Leave group
          </button>
        )}
      </footer>
    </aside>
  );
}

interface MemberRowProps {
  member: ConversationMember;
  me: boolean;
  online: boolean;
  canRemove: boolean;
  canSetRole: boolean;
  busy: boolean;
  onRemove(): void;
  onSetRole(role: 'admin' | 'member'): void;
}

function MemberRow({
  member,
  me,
  online,
  canRemove,
  canSetRole,
  busy,
  onRemove,
  onSetRole,
}: MemberRowProps) {
  const name = member.displayName;
  const actionClass =
    'rounded px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-50 dark:hover:bg-slate-800';

  return (
    <li className="flex items-center gap-3 rounded-lg px-1 py-1.5">
      <span className="relative shrink-0">
        <span
          aria-hidden="true"
          className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold ${avatarColor(member.id)}`}
        >
          {initials(name)}
        </span>
        {online && (
          <span
            role="img"
            aria-label="online"
            className="absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-900"
          />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm">
        {name}
        {me && <span className="text-slate-400"> (you)</span>}
      </span>
      {member.role !== 'member' && (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {member.role}
        </span>
      )}
      {canSetRole &&
        (member.role === 'admin' ? (
          <button
            type="button"
            disabled={busy}
            aria-label={`Remove ${name} as admin`}
            onClick={() => onSetRole('member')}
            className={actionClass}
          >
            Remove admin
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            aria-label={`Make ${name} an admin`}
            onClick={() => onSetRole('admin')}
            className={actionClass}
          >
            Make admin
          </button>
        ))}
      {canRemove && (
        <button
          type="button"
          disabled={busy}
          aria-label={`Remove ${name}`}
          onClick={onRemove}
          className={`${actionClass} hover:text-rose-600`}
        >
          Remove
        </button>
      )}
    </li>
  );
}
