/** Events that the server sends to a client. */
export interface ServerToClientEvents {
  'server:welcome': (payload: { socketId: string; userId: string; serverTime: string }) => void;
}

/** Events that a client sends to the server. */
export interface ClientToServerEvents {
  'client:ping': (ack: (payload: { serverTime: string }) => void) => void;
}
