import type { MediaService } from './service.js';

/** A file that no message uses after this time counts as abandoned. */
export const ORPHAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Deletes abandoned uploads once an hour, and once at the start.
 * @returns A function that stops the cleanup.
 */
export function startOrphanCleanup(media: MediaService): () => void {
  const run = async () => {
    try {
      const removed = await media.removeOrphans(new Date(Date.now() - ORPHAN_MAX_AGE_MS));
      if (removed > 0) console.log(`[media] deleted ${removed} unused uploads`);
    } catch (err) {
      // The next run tries again. Unused files only use space.
      console.warn('[media] cleanup of unused uploads failed:', (err as Error).message);
    }
  };
  void run();
  const timer = setInterval(() => void run(), CLEANUP_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
