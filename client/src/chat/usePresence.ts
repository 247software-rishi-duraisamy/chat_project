import { useEffect, useState } from 'react';
import { PRESENCE_QUERY_MAX, type Presence } from '@letschat/shared';
import type { ChatSocket } from '@/lib/socket';

/**
 * The presence of the users, kept up to date from the server.
 * It asks again on each connect, because presence can change while the socket is offline.
 * @returns user id → presence. A user is missing until the server answers.
 */
export function usePresence(socket: ChatSocket, userIds: string[]): Record<string, Presence> {
  const [presence, setPresence] = useState<Record<string, Presence>>({});
  // A stable key, so that a new array with the same ids does not ask again.
  const key = [...new Set(userIds)].sort().join(',');

  useEffect(() => {
    const ids = key ? key.split(',').slice(0, PRESENCE_QUERY_MAX) : [];
    const request = () => {
      if (ids.length === 0) return;
      socket.emit('presence:get', ids, (list) =>
        setPresence((prev) => ({ ...prev, ...Object.fromEntries(list.map((p) => [p.userId, p])) })),
      );
    };
    const onPresence = (change: Presence) =>
      setPresence((prev) => ({ ...prev, [change.userId]: change }));

    socket.on('connect', request);
    socket.on('presence', onPresence);
    if (socket.connected) request();
    return () => {
      socket.off('connect', request);
      socket.off('presence', onPresence);
    };
  }, [socket, key]);

  return presence;
}
