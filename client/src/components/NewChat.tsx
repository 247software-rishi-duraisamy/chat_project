import { useState } from 'react';
import { PeopleSearch } from '@/components/PeopleSearch';

interface NewChatProps {
  onOpen(userId: string): Promise<void>;
  onNewGroup(): void;
}

/** Search for a person by name or email, and open the conversation with them. */
export function NewChat({ onOpen, onNewGroup }: NewChatProps) {
  const [error, setError] = useState<string | null>(null);

  async function open(userId: string) {
    setError(null);
    try {
      await onOpen(userId);
    } catch {
      setError('Could not open the conversation');
    }
  }

  return (
    <div className="space-y-2 border-b border-slate-200 p-3 dark:border-slate-800">
      <PeopleSearch
        label="Search people"
        placeholder="Search people by name or email"
        onPick={(user) => open(user.id)}
      />
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <button
        type="button"
        onClick={onNewGroup}
        className="w-full rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        + New group
      </button>
    </div>
  );
}
