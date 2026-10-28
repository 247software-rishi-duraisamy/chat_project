import { useState, type FormEvent } from 'react';
import { GROUP_NAME_MAX_LENGTH, type UserSummary } from '@letschat/shared';
import { PeopleSearch } from '@/components/PeopleSearch';
import { ApiRequestError } from '@/lib/api';

interface NewGroupProps {
  onCreate(name: string, memberIds: string[]): Promise<void>;
  onCancel(): void;
}

/** A form that creates a group: a name and at least one other person. */
export function NewGroup({ onCreate, onCancel }: NewGroupProps) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<UserSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const ready = name.trim().length > 0 && picked.length > 0 && !saving;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready) return;
    setSaving(true);
    setError(null);
    try {
      await onCreate(
        name.trim(),
        picked.map((u) => u.id),
      );
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not create the group');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 border-b border-slate-200 p-3 dark:border-slate-800"
    >
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Group name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={GROUP_NAME_MAX_LENGTH}
          autoFocus
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-800"
        />
      </label>

      {picked.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Picked people">
          {picked.map((user) => (
            <li
              key={user.id}
              className="flex items-center gap-1 rounded-full bg-indigo-50 py-0.5 pr-1 pl-2.5 text-xs text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200"
            >
              {user.displayName}
              <button
                type="button"
                aria-label={`Remove ${user.displayName}`}
                onClick={() => setPicked((list) => list.filter((u) => u.id !== user.id))}
                className="rounded-full px-1 hover:bg-indigo-100 dark:hover:bg-indigo-900"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <PeopleSearch
        label="Add people"
        placeholder="Search people to add"
        excludeIds={picked.map((u) => u.id)}
        onPick={(user) => setPicked((list) => [...list, user])}
      />

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!ready}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          Create group
        </button>
      </div>
    </form>
  );
}
