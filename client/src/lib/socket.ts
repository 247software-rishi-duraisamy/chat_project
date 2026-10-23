import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@letschat/shared';

export type ChatSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** One socket for the whole app. The Vite dev proxy sends it to the server. */
export const socket: ChatSocket = io({ autoConnect: false });
