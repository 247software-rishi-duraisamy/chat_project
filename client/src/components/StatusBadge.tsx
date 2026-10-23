import type { ConnectionStatus } from '@/hooks/useConnectionStatus';

const styles: Record<ConnectionStatus, { dot: string; label: string }> = {
  connected: { dot: 'bg-emerald-500', label: 'Connected' },
  connecting: { dot: 'bg-amber-400 animate-pulse', label: 'Connecting…' },
  disconnected: { dot: 'bg-rose-500', label: 'Offline' },
};

export function StatusBadge({ status }: { status: ConnectionStatus }) {
  const { dot, label } = styles[status];
  return (
    <span
      role="status"
      className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
    >
      <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}
