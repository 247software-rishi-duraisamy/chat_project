import { setTimeout as wait } from 'node:timers/promises';
import type { Presence } from '@letschat/shared';
import type { ChatStore } from '../chat/store.js';
import type { PresenceTracker } from './tracker.js';

export interface PresenceServiceDeps {
  tracker: PresenceTracker;
  chat: Pick<ChatStore, 'contactIds' | 'lastSeen' | 'setLastSeen'>;
  /** The wait after the last connection closes, before the user shows as offline. A reload is shorter. */
  offlineGraceMs: number;
  /** How often the open connections of this server are refreshed in the tracker. */
  refreshIntervalMs?: number;
  now?: () => Date;
  delay?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Gets a presence change and the users who must get it: the contacts of the user. */
export type PresenceListener = (presence: Presence, contactIds: string[]) => void;

const DEFAULT_REFRESH_INTERVAL_MS = 20_000;

/**
 * Decides when a user is online or offline, and tells the listeners about each change.
 * Only users who share a conversation with a user get the presence of that user.
 */
export function createPresenceService(deps: PresenceServiceDeps) {
  const { tracker, chat, offlineGraceMs } = deps;
  const now = deps.now ?? (() => new Date());
  const delay = deps.delay ?? ((ms, signal) => wait(ms, undefined, { signal }));
  const stopping = new AbortController();
  const listeners: PresenceListener[] = [];
  /** The connections of this server: socket id → user id. */
  const local = new Map<string, string>();
  /** The work in progress, so that stop() can wait for it. */
  const pending = new Set<Promise<unknown>>();

  function track<T>(work: Promise<T>): Promise<T> {
    pending.add(work);
    const done = () => pending.delete(work);
    work.then(done, done);
    return work;
  }

  async function announce(presence: Presence): Promise<void> {
    const contacts = await chat.contactIds(presence.userId);
    if (contacts.length === 0) return;
    for (const listener of listeners) listener(presence, contacts);
  }

  async function goOfflineLater(userId: string): Promise<void> {
    try {
      await delay(offlineGraceMs, stopping.signal);
    } catch (err) {
      if (stopping.signal.aborted) return;
      throw err;
    }
    // The user connected again during the wait, possibly to another server.
    if ((await tracker.onlineUsers([userId])).has(userId)) return;
    const at = now();
    await chat.setLastSeen(userId, at);
    await announce({ userId, online: false, lastSeenAt: at.toISOString() });
  }

  const refreshTimer = setInterval(() => {
    const connections = [...local].map(([socketId, userId]) => ({ userId, socketId }));
    tracker.refresh(connections).catch((err: unknown) => {
      console.warn('[presence] refresh failed:', (err as Error).message);
    });
  }, deps.refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS);
  refreshTimer.unref();

  return {
    onChange(listener: PresenceListener): void {
      listeners.push(listener);
    },

    /** Records a new connection. Tells the contacts when the user just came online. */
    connected(userId: string, socketId: string): Promise<void> {
      local.set(socketId, userId);
      return track(
        (async () => {
          if (await tracker.connect(userId, socketId)) {
            await announce({ userId, online: true, lastSeenAt: null });
          }
        })(),
      );
    },

    /**
     * Removes a connection. When it was the last one, waits offlineGraceMs, then stores the last seen time
     * and tells the contacts. The promise resolves after the wait.
     */
    disconnected(userId: string, socketId: string): Promise<void> {
      local.delete(socketId);
      return track(
        (async () => {
          if (await tracker.disconnect(userId, socketId)) await goOfflineLater(userId);
        })(),
      );
    },

    /** @returns The presence of the users from the list who share a conversation with the requester. */
    async get(requesterId: string, userIds: string[]): Promise<Presence[]> {
      const contacts = new Set(await chat.contactIds(requesterId));
      const ids = [...new Set(userIds)].filter((id) => contacts.has(id));
      if (ids.length === 0) return [];
      const [online, seen] = await Promise.all([tracker.onlineUsers(ids), chat.lastSeen(ids)]);
      return ids.map((userId) => ({
        userId,
        online: online.has(userId),
        lastSeenAt: online.has(userId) ? null : (seen.get(userId) ?? null),
      }));
    },

    /** Stops the timers and waits for the work in progress. Call it before the database closes. */
    async stop(): Promise<void> {
      clearInterval(refreshTimer);
      stopping.abort();
      await Promise.allSettled(pending);
    },
  };
}

export type PresenceService = ReturnType<typeof createPresenceService>;
