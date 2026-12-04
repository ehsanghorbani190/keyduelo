/**
 * Public client config. Anything here ends up in the browser bundle, so
 * never put secrets in this file.
 *
 * `NEXT_PUBLIC_SERVER_WS_URL` overrides the default; the legacy
 * `NEXT_PUBLIC_WORKER_WS_URL` name is accepted as a fallback.
 */
export const SERVER_WS_URL: string =
  process.env.NEXT_PUBLIC_SERVER_WS_URL ??
  process.env.NEXT_PUBLIC_WORKER_WS_URL ??
  'ws://localhost:8787';

/**
 * HTTP(S) variant of the server URL for non-WebSocket endpoints (`/rooms`,
 * `/health`). Derived by swapping the protocol so we don't need a second
 * env var that could drift out of sync.
 */
export const SERVER_HTTP_URL: string = SERVER_WS_URL.replace(/^ws/, 'http');

export const WORKER_HTTP_URL: string = SERVER_HTTP_URL;

export const SOCKET_IO_PATH = '/socket.io';

export const SERVER_ORIGIN: string = SERVER_HTTP_URL;

export function buildRoomWsUrl(code: string): string {
  void code;
  return `${SERVER_ORIGIN}${SOCKET_IO_PATH}`;
}
