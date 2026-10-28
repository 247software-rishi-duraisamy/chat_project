import { useEffect, useState } from 'react';
import { USER_SEARCH_MIN_LENGTH, type UserSummary } from '@letschat/shared';
import { initials } from '@/chat/format';
import { chatApi } from '@/lib/chatApi';

const SEARCH_DELAY_MS = 250;

interface PeopleSearchProps {
  label: string;
  placeholder: string;
  /** People who must not show in the results, for example the members that are picked already. */
  excludeIds?: string[];
  /** Called when the user picks a person. The search box empties after the pick. */
  onPick(user: UserSummary): void | Promise<void>;
}

/** Search for people by name or email. */
export function PeopleSearch({ label, placeholder, excludeIds = [], onPick }: PeopleSearchProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSummary[] | null>(null);

  const trimmed = query.trim();
  const searching = trimmed.length >= USER_SEARCH_MIN_LENGTH;
  const shown = results?.filter((u) => !excludeIds.includes(u.id)) ?? null;

  useEffect(() => {
    if (!searching) return;
    let active = true;
    // Wait until the user stops typing, so that each key press does not send a request.
    const timer = setTimeout(() => {
      chatApi.searchUsers(trimmed).then(
        ({ users }) => active && setResults(users),
        () => active && setResults([]),
      );
    }, SEARCH_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [trimmed, searching]);

  async function pick(user: UserSummary) {
    await onPick(user);
    setQuery('');
    setResults(null);
  }

  return (
    <div>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-800"
      />
      {searching && shown && (
        <ul className="mt-2 space-y-1" aria-label="Search results">
          {shown.length === 0 && <li className="px-2 py-1 text-xs text-slate-400">Nobody found</li>}
          {shown.map((user) => (
            <li key={user.id}>
              <button
                type="button"
                onClick={() => void pick(user)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <span
                  aria-hidden="true"
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold dark:bg-slate-700"
                >
                  {initials(user.displayName)}
                </span>
                {user.displayName}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
