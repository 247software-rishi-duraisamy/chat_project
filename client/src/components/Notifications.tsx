import type { NotificationState } from '@/chat/useNotifications';

/**
 * Asks the user to turn on notifications. Shows only while the browser has not asked yet.
 * "Not now" hides it until the page reloads.
 */
export function NotificationPrompt({
  permission,
  onEnable,
  onDismiss,
}: {
  permission: NotificationState;
  onEnable(): void;
  onDismiss(): void;
}) {
  if (permission !== 'default') return null;
  return (
    <div
      role="region"
      aria-label="Notifications"
      className="flex items-center gap-2 border-b border-slate-200 bg-indigo-50 px-4 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-indigo-950 dark:text-slate-200"
    >
      <span className="flex-1">Get a notification when a message arrives.</span>
      <button
        type="button"
        onClick={onEnable}
        className="rounded-lg bg-indigo-600 px-2 py-1 font-medium text-white hover:bg-indigo-500"
      >
        Turn on
      </button>
      <button
        type="button"
        onClick={onDismiss}
        className="rounded-lg px-2 py-1 text-slate-500 hover:bg-indigo-100 dark:hover:bg-indigo-900"
      >
        Not now
      </button>
    </div>
  );
}

/** Mutes or unmutes the notifications of one conversation. */
export function MuteButton({ muted, onToggle }: { muted: boolean; onToggle(): void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={muted ? 'Unmute notifications' : 'Mute notifications'}
      aria-pressed={muted}
      title={muted ? 'Notifications are off for this conversation' : 'Mute notifications'}
      className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
    >
      {muted ? '🔕' : '🔔'}
    </button>
  );
}
