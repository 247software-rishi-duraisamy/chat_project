import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_TYPES,
  MESSAGE_MAX_ATTACHMENTS,
  MESSAGE_MAX_LENGTH,
  isImageType,
  isVideoType,
  type Attachment,
} from '@letschat/shared';
import { fileSize } from '@/chat/format';

export type UploadFile = (
  file: File,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
) => Promise<Attachment>;

interface ComposerProps {
  onSend(text: string, attachments: Attachment[]): void;
  /** Gets the text after each change, and empty text after a send or when the box closes. */
  onTyping?(text: string): void;
  /** Without it, the composer has no attach button. */
  uploadFile?: UploadFile;
}

interface PendingFile {
  key: string;
  file: File;
  /** A local address for the preview of an image. */
  previewUrl: string | null;
  progress: number;
  attachment: Attachment | null;
  error: string | null;
  controller: AbortController;
}

/** The box grows with the text up to this height, then it scrolls. */
const MAX_HEIGHT_PX = 160;

let nextKey = 0;

/** The reason why the file cannot go in a message, or null when it can. */
function refusal(file: File): string | null {
  if (!ATTACHMENT_TYPES.includes(file.type)) return 'this file type is not allowed';
  if (file.size > ATTACHMENT_MAX_BYTES) {
    return `the file is too large (at most ${fileSize(ATTACHMENT_MAX_BYTES)})`;
  }
  if (file.size === 0) return 'the file is empty';
  return null;
}

/** Stops the upload of a file and frees its preview. */
function discard(item: PendingFile) {
  item.controller.abort();
  if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
}

/** Enter sends. Shift+Enter starts a new line. Files upload at once, and the message waits for them. */
export function Composer({ onSend, onTyping, uploadFile }: ComposerProps) {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const pickerRef = useRef<HTMLInputElement>(null);
  const onTypingRef = useRef(onTyping);
  const filesRef = useRef(files);
  useEffect(() => {
    onTypingRef.current = onTyping;
    filesRef.current = files;
  });

  // A closed box, for example after a switch to another conversation, ends the typing and the uploads.
  useEffect(
    () => () => {
      onTypingRef.current?.('');
      for (const f of filesRef.current) discard(f);
    },
    [],
  );

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${Math.min(box.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [text]);

  function change(value: string) {
    setText(value);
    onTyping?.(value);
  }

  const update = (key: string, change: Partial<PendingFile>) =>
    setFiles((list) => list.map((f) => (f.key === key ? { ...f, ...change } : f)));

  function addFiles(list: FileList | File[]) {
    if (!uploadFile) return;
    const room = MESSAGE_MAX_ATTACHMENTS - filesRef.current.length;
    const added = [...list].slice(0, Math.max(room, 0)).map((file): PendingFile => {
      const error = refusal(file);
      const canPreview =
        !error && isImageType(file.type) && typeof URL.createObjectURL === 'function';
      return {
        key: `file-${(nextKey += 1)}`,
        file,
        previewUrl: canPreview ? URL.createObjectURL(file) : null,
        progress: 0,
        attachment: null,
        error,
        controller: new AbortController(),
      };
    });
    setFiles((current) => [...current, ...added]);

    for (const item of added) {
      if (item.error) continue;
      uploadFile(
        item.file,
        (progress) => update(item.key, { progress }),
        item.controller.signal,
      ).then(
        (attachment) => update(item.key, { attachment, progress: 1 }),
        () => {
          if (!item.controller.signal.aborted) update(item.key, { error: 'upload failed' });
        },
      );
    }
  }

  function remove(item: PendingFile) {
    discard(item);
    setFiles((list) => list.filter((f) => f.key !== item.key));
  }

  const trimmed = text.trim();
  const uploadsReady = files.every((f) => f.attachment && !f.error);
  const canSend = (trimmed.length > 0 || files.length > 0) && uploadsReady;

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    onSend(
      trimmed,
      files.map((f) => f.attachment!),
    );
    for (const f of files) if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
    setFiles([]);
    change('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // isComposing: the user is still typing with an input method, for example Japanese.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  function onDrop(event: DragEvent) {
    if (!uploadFile || event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    addFiles(event.dataTransfer.files);
  }

  return (
    <form
      onSubmit={submit}
      onDragOver={(e) => uploadFile && e.preventDefault()}
      onDrop={onDrop}
      className="border-t border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
    >
      {files.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label="Attachments">
          {files.map((item) => (
            <PendingFileView key={item.key} item={item} onRemove={() => remove(item)} />
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        {uploadFile && (
          <>
            <button
              type="button"
              onClick={() => pickerRef.current?.click()}
              aria-label="Attach files"
              title="Attach files"
              className="h-10 rounded-xl px-3 text-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              📎
            </button>
            <input
              ref={pickerRef}
              type="file"
              multiple
              hidden
              aria-label="Choose files"
              accept={ATTACHMENT_TYPES.join(',')}
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </>
        )}
        <textarea
          ref={boxRef}
          aria-label="Message"
          placeholder="Write a message…"
          rows={1}
          maxLength={MESSAGE_MAX_LENGTH}
          value={text}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            if (uploadFile && e.clipboardData.files.length > 0) {
              e.preventDefault();
              addFiles(e.clipboardData.files);
            }
          }}
          className="min-h-10 flex-1 resize-none rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-800"
        />
        <button
          type="submit"
          disabled={!canSend}
          className="h-10 rounded-xl bg-indigo-600 px-4 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          Send
        </button>
      </div>
    </form>
  );
}

function PendingFileView({ item, onRemove }: { item: PendingFile; onRemove(): void }) {
  const { file, error, attachment, progress } = item;
  return (
    <li
      className={`relative flex w-44 items-center gap-2 overflow-hidden rounded-lg border p-1.5 text-xs ${
        error
          ? 'border-rose-300 bg-rose-50 dark:border-rose-800 dark:bg-rose-950'
          : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800'
      }`}
    >
      {item.previewUrl ? (
        <img src={item.previewUrl} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center text-lg"
        >
          {isVideoType(file.type) ? '🎬' : '📄'}
        </span>
      )}
      <span className="min-w-0 flex-1">
        {error ? (
          <span className="block text-rose-700 dark:text-rose-300">
            {file.name}: {error}
          </span>
        ) : (
          <>
            <span className="block truncate font-medium">{file.name}</span>
            <span className="block text-slate-500">{fileSize(file.size)}</span>
          </>
        )}
      </span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${file.name}`}
        className="shrink-0 rounded px-1 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
      >
        ×
      </button>
      {!error && !attachment && (
        <div
          role="progressbar"
          aria-label={`Uploading ${file.name}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="absolute inset-x-0 bottom-0 h-0.5 bg-slate-200 dark:bg-slate-700"
        >
          <div className="h-full bg-indigo-500" style={{ width: `${progress * 100}%` }} />
        </div>
      )}
    </li>
  );
}
