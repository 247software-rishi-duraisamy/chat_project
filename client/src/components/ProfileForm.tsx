import { useState, type FormEvent } from 'react';
import { DISPLAY_NAME_MAX_LENGTH } from '@letschat/shared';
import { ApiRequestError } from '@/lib/api';

interface ProfileFormProps {
  displayName: string;
  onSave(displayName: string): Promise<void>;
  /** Called after a save and after Cancel. */
  onDone(): void;
}

export function ProfileForm({ displayName, onSave, onDone }: ProfileFormProps) {
  const [value, setValue] = useState(displayName);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await onSave(value);
      onDone();
    } catch (err) {
      setError(
        err instanceof ApiRequestError
          ? (err.fields.displayName ?? err.message)
          : 'Could not save the name',
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-2 border-t border-slate-200 px-5 py-3 dark:border-slate-800"
    >
      <label className="block space-y-1">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Display name</span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          aria-invalid={error ? true : undefined}
          autoFocus
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 aria-[invalid=true]:border-rose-500 dark:border-slate-700 dark:bg-slate-800"
        />
      </label>
      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
        >
          Save
        </button>
      </div>
    </form>
  );
}
