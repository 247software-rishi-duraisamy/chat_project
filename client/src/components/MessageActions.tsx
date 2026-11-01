import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MESSAGE_MAX_LENGTH, REACTION_EMOJIS, type ReactionEmoji } from '@letschat/shared';

/**
 * The ⋯ button of a message, with the actions that the message allows: reactions, Reply, and Edit and
 * Delete for an own message. Delete asks for a confirmation, because the message disappears
 * for all members.
 */
export function MessageMenu({
  mine,
  onReact,
  onReply,
  onEdit,
  onDelete,
}: {
  mine: boolean;
  onReact?(emoji: ReactionEmoji): void;
  onReply?(): void;
  onEdit?(): void;
  onDelete?(): Promise<string | null>;
}) {
  const [open, setOpen] = useState<'closed' | 'menu' | 'confirm'>('closed');
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // A click outside closes the menu.
  useEffect(() => {
    if (open === 'closed') return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen('closed');
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  async function confirmDelete() {
    if (!onDelete) return;
    const failure = await onDelete();
    setError(failure);
    if (!failure) setOpen('closed');
  }

  const panel = `absolute top-full z-20 mt-1 rounded-xl border border-slate-200 bg-white p-1 text-sm text-slate-800 shadow-lg dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 ${
    mine ? 'right-0' : 'left-0'
  }`;
  const item =
    'block w-full rounded-lg px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-700';

  return (
    <div ref={rootRef} className="relative self-center">
      <button
        type="button"
        aria-label="Message options"
        aria-haspopup="menu"
        aria-expanded={open !== 'closed'}
        onClick={() => {
          setError(null);
          setOpen(open === 'closed' ? 'menu' : 'closed');
        }}
        // Shows on hover or focus. A touch screen has no hover, so there it always shows.
        className={`rounded-full px-1.5 text-slate-400 opacity-0 hover:bg-slate-200 group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100 dark:hover:bg-slate-700 ${
          open !== 'closed' ? 'opacity-100' : ''
        }`}
      >
        ⋯
      </button>
      {open === 'menu' && (
        <div role="menu" className={`${panel} min-w-32`}>
          {onReact && (
            <div className="flex gap-0.5 border-b border-slate-100 pb-1 dark:border-slate-700">
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  role="menuitem"
                  aria-label={`React with ${emoji}`}
                  className="rounded-lg p-1 text-lg leading-none hover:bg-slate-100 dark:hover:bg-slate-700"
                  onClick={() => {
                    setOpen('closed');
                    onReact(emoji);
                  }}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
          {onReply && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen('closed');
                onReply();
              }}
            >
              Reply
            </button>
          )}
          {onEdit && (
            <button
              type="button"
              role="menuitem"
              className={item}
              onClick={() => {
                setOpen('closed');
                onEdit();
              }}
            >
              Edit
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              role="menuitem"
              className={`${item} text-rose-600 dark:text-rose-400`}
              onClick={() => setOpen('confirm')}
            >
              Delete
            </button>
          )}
        </div>
      )}
      {open === 'confirm' && (
        <div className={`${panel} w-56 p-3`}>
          <p className="mb-2">Delete this message for everyone?</p>
          {error && (
            <p role="alert" className="mb-2 text-xs text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen('closed')}
              className="rounded-lg px-2 py-1 hover:bg-slate-100 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirmDelete()}
              className="rounded-lg bg-rose-600 px-2 py-1 font-medium text-white hover:bg-rose-500"
            >
              Delete for everyone
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The text box that takes the place of a message while you edit it. Enter saves, Escape cancels.
 * @param allowEmpty True for a message with attachments: their text can be empty.
 */
export function EditBox({
  initialText,
  allowEmpty,
  onSave,
  onCancel,
}: {
  initialText: string;
  allowEmpty: boolean;
  onSave(text: string): Promise<string | null>;
  onCancel(): void;
}) {
  const [text, setText] = useState(initialText);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSave = !saving && (allowEmpty || text.trim().length > 0);

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!canSave) return;
    setSaving(true);
    const failure = await onSave(text);
    setSaving(false);
    // On success the bubble closes this box. On failure the text stays for another try.
    setError(failure);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape') onCancel();
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void save();
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="flex w-72 max-w-full flex-col gap-1">
      <textarea
        aria-label="Edit message"
        autoFocus
        rows={2}
        maxLength={MESSAGE_MAX_LENGTH}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        className="w-full resize-none rounded-xl border border-indigo-400 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500/30 dark:bg-slate-800 dark:text-slate-100"
      />
      {error && (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2 text-xs">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!canSave}
          className="rounded-lg bg-indigo-600 px-3 py-1 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </form>
  );
}
