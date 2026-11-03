import { useEffect, useState } from 'react';
import { SOCKET_UNAUTHORIZED } from '@letschat/shared';
import type { ChatSocket } from '@/lib/socket';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

/**
 * Connects the socket while the component is mounted.
 * When the server rejects the access token, calls renewSession and connects again if it returns true.
 * renewSession must be stable (for example from useCallback), or the socket reconnects on each render.
 */
export function useConnectionStatus(
  socket: ChatSocket,
  renewSession?: () => Promise<boolean>,
): ConnectionStatus {
  const [status, setStatus] = useState<ConnectionStatus>(
    socket.connected ? 'connected' : 'connecting',
  );

  useEffect(() => {
    // Only one renewal until a connection succeeds, so that a rejected token cannot cause a loop.
    let renewalTried = false;

    const onConnect = () => {
      renewalTried = false;
      setStatus('connected');
    };
    const onDisconnect = (reason?: string) => {
      // The server closes the socket when the access token expires or the session ends. Socket.IO
      // does not connect again after this, so connect here. An expired token then gets renewed.
      if (reason === 'io server disconnect') {
        setStatus('connecting');
        socket.connect();
        return;
      }
      setStatus('disconnected');
    };
    const onConnectError = (err: Error) => {
      if (err.message === SOCKET_UNAUTHORIZED && renewSession && !renewalTried) {
        renewalTried = true;
        setStatus('connecting');
        void renewSession().then((renewed) => {
          if (renewed) socket.connect();
          else setStatus('disconnected');
        });
        return;
      }
      setStatus('disconnected');
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.connect();

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.disconnect();
    };
  }, [socket, renewSession]);

  return status;
}
