import { act, renderHook } from '@testing-library/react';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { SOCKET_UNAUTHORIZED } from '@letschat/shared';
import { useConnectionStatus } from '@/hooks/useConnectionStatus';
import type { ChatSocket } from '@/lib/socket';

function fakeSocket() {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    connected: false,
    connect: vi.fn(),
    disconnect: vi.fn(),
  }) as unknown as ChatSocket & EventEmitter;
}

describe('useConnectionStatus', () => {
  it('connects on mount and follows socket events', () => {
    const socket = fakeSocket();
    const { result, unmount } = renderHook(() => useConnectionStatus(socket));

    expect(result.current).toBe('connecting');
    expect(socket.connect).toHaveBeenCalledOnce();

    act(() => void socket.emit('connect'));
    expect(result.current).toBe('connected');

    act(() => void socket.emit('disconnect'));
    expect(result.current).toBe('disconnected');

    unmount();
    expect(socket.disconnect).toHaveBeenCalledOnce();
  });

  it('connects again when the server closes the connection, for example at token expiry', () => {
    const socket = fakeSocket();
    const { result } = renderHook(() => useConnectionStatus(socket));
    act(() => void socket.emit('connect'));
    vi.mocked(socket.connect).mockClear();

    act(() => void socket.emit('disconnect', 'io server disconnect'));
    expect(socket.connect).toHaveBeenCalledOnce();
    expect(result.current).toBe('connecting');

    // Other reasons: Socket.IO connects again by itself.
    act(() => void socket.emit('disconnect', 'transport close'));
    expect(socket.connect).toHaveBeenCalledOnce();
    expect(result.current).toBe('disconnected');
  });

  it('renews the session and connects again after an unauthorized error', async () => {
    const socket = fakeSocket();
    const renew = vi.fn().mockResolvedValue(true);
    renderHook(() => useConnectionStatus(socket, renew));

    await act(async () => void socket.emit('connect_error', new Error(SOCKET_UNAUTHORIZED)));

    expect(renew).toHaveBeenCalledOnce();
    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it('tries the renewal only once until a connection succeeds', async () => {
    const socket = fakeSocket();
    const renew = vi.fn().mockResolvedValue(true);
    renderHook(() => useConnectionStatus(socket, renew));

    await act(async () => void socket.emit('connect_error', new Error(SOCKET_UNAUTHORIZED)));
    await act(async () => void socket.emit('connect_error', new Error(SOCKET_UNAUTHORIZED)));
    expect(renew).toHaveBeenCalledOnce();

    act(() => void socket.emit('connect'));
    await act(async () => void socket.emit('connect_error', new Error(SOCKET_UNAUTHORIZED)));
    expect(renew).toHaveBeenCalledTimes(2);
  });

  it('does not renew the session for other connection errors', async () => {
    const socket = fakeSocket();
    const renew = vi.fn().mockResolvedValue(true);
    const { result } = renderHook(() => useConnectionStatus(socket, renew));

    await act(async () => void socket.emit('connect_error', new Error('xhr poll error')));

    expect(renew).not.toHaveBeenCalled();
    expect(result.current).toBe('disconnected');
  });
});
