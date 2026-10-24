import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, Thread } from '@/chat/chatReducer';
import { shortTime } from '@/chat/format';

interface MessageThreadProps {
  thread: Thread | undefined;
  myUserId: string;
  onLoadOlder(): Promise<void>;
  onRetry(clientId: string): void;
}

export function MessageThread({ thread, myUserId, onLoadOlder, onRetry }: MessageThreadProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const messages = thread?.messages ?? [];
  const newestId = messages.at(-1)?.id;

  // Scroll to the newest message when it changes, but not when older messages are added at the top.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [newestId]);

  async function loadOlder() {
    setLoadingOlder(true);
    try {
      await onLoadOlder();
    } finally {
      setLoadingOlder(false);
    }
  }

  if (!thread?.loaded) {
    return (
      <div className="flex flex-1 items-center justify-center text-sm text-slate-400">
        Loading messages…
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4" aria-label="Messages" role="log">
      {thread.nextCursor && (
        <div className="mb-4 text-center">
          <button
            type="button"
            onClick={() => void loadOlder()}
            disabled={loadingOlder}
            className="rounded-full border border-slate-200 px-3 py-1 text-xs text-slate-500 hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:hover:bg-slate-800"
          >
            {loadingOlder ? 'Loading…' : 'Load older messages'}
          </button>
        </div>
      )}
      {messages.length === 0 && (
        <p className="mt-10 text-center text-sm text-slate-400">No messages yet. Say hello!</p>
      )}
      <ul className="space-y-2">
        {messages.map((m) => (
          <MessageBubble
            key={m.clientId ?? m.id}
            message={m}
            mine={m.senderId === myUserId}
            onRetry={onRetry}
          />
        ))}
      </ul>
      <div ref={bottomRef} />
    </div>
  );
}

function MessageBubble({
  message,
  mine,
  onRetry,
}: {
  message: ChatMessage;
  mine: boolean;
  onRetry(clientId: string): void;
}) {
  const failed = message.status === 'failed';
  const colors = failed
    ? 'bg-rose-600 text-white'
    : mine
      ? 'bg-indigo-600 text-white'
      : 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-slate-100';
  return (
    <li className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div className="max-w-[75%]">
        <div
          className={`whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm ${colors} ${
            mine ? 'rounded-br-md' : 'rounded-bl-md'
          } ${message.status === 'sending' ? 'opacity-70' : ''}`}
        >
          {message.text}
        </div>
        <div className={`mt-0.5 text-[11px] text-slate-400 ${mine ? 'text-right' : ''}`}>
          {message.status === 'sending' && 'Sending…'}
          {message.status === 'sent' && shortTime(message.createdAt)}
          {failed && (
            <button
              type="button"
              onClick={() => onRetry(message.clientId!)}
              className="text-rose-600 hover:underline"
            >
              Not sent. Retry
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
