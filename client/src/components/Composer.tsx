import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { MESSAGE_MAX_LENGTH } from '@letschat/shared';

interface ComposerProps {
  onSend(text: string): void;
  /** Gets the text after each change, and empty text after a send or when the box closes. */
  onTyping?(text: string): void;
}

/** The box grows with the text up to this height, then it scrolls. */
const MAX_HEIGHT_PX = 160;

/** Enter sends. Shift+Enter starts a new line. */
export function Composer({ onSend, onTyping }: ComposerProps) {
  const [text, setText] = useState('');
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const onTypingRef = useRef(onTyping);
  useEffect(() => {
    onTypingRef.current = onTyping;
  });

  // A closed box, for example after a switch to another conversation, ends the typing.
  useEffect(() => () => onTypingRef.current?.(''), []);

  function change(value: string) {
    setText(value);
    onTyping?.(value);
  }

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [text]);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed);
    change('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: the user is still typing with an input method, for example Japanese.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex items-end gap-2 border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
    >
      <textarea
        ref={boxRef}
        aria-label="Message"
        placeholder="Write a message…"
        rows={1}
        maxLength={MESSAGE_MAX_LENGTH}
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={onKeyDown}
        className="min-h-10 flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-800"
      />
      <button
        type="submit"
        disabled={!text.trim()}
        className="h-10 rounded-xl bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
      >
        Send
      </button>
    </form>
  );
}
