import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server } from 'socket.io';
import type { Socket } from 'socket.io';
import type { ClientMessage } from '@monkey-type/shared';
import { Room, isValidRoomCode, normalizeRoomCode } from './room.ts';
import { RoomRegistry } from './registry.ts';
import { createPool, migrate, type Db } from './db.ts';

export interface StartServerOptions {
  port?: number;
  host?: string;
  databaseUrl?: string;
  corsOrigins?: string[];
}

export interface RunningServer {
  httpServer: ReturnType<typeof createServer>;
  io: Server;
  rooms: Map<string, Room>;
  registry: RoomRegistry;
  db: Db | null;
  close: () => Promise<void>;
}

const DEFAULT_PORT = 8787;
const SOCKET_IO_PATH = '/socket.io';

export async function startServer(options: StartServerOptions = {}): Promise<RunningServer> {
  const corsOrigins = options.corsOrigins ?? parseCorsOrigins(process.env.CORS_ORIGINS);
  const registry = new RoomRegistry();
  const rooms = new Map<string, Room>();
  const socketRooms = new Map<string, Room>();

  let db: Db | null = null;
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (databaseUrl !== undefined && databaseUrl !== '') {
    db = createPool(databaseUrl);
    await migrate(db);
  }

  const httpServer = createServer((req, res) => {
    handleHttp(req, res, registry, corsOrigins);
  });

  const io = new Server(httpServer, {
    cors: { origin: corsOriginValue(corsOrigins), methods: ['GET', 'POST'] },
    path: SOCKET_IO_PATH,
    transports: ['websocket', 'polling'],
  });

  const getOrCreateRoom = (code: string): Room => {
    let room = rooms.get(code);
    if (room === undefined) {
      room = new Room(code, io, registry, (closedCode) => {
        rooms.delete(closedCode);
      });
      rooms.set(code, room);
    }
    return room;
  };

  io.on('connection', (socket: Socket) => {
    socket.on('message', (raw: unknown) => {
      void routeMessage(socket, raw, socketRooms, getOrCreateRoom);
    });
    socket.on('disconnect', () => {
      const room = socketRooms.get(socket.id);
      socketRooms.delete(socket.id);
      if (room !== undefined) void room.removeSocket(socket);
    });
    socket.on('error', () => {
      const room = socketRooms.get(socket.id);
      socketRooms.delete(socket.id);
      if (room !== undefined) void room.removeSocket(socket);
    });
  });

  const port = options.port ?? parsePort(process.env.PORT);
  const host = options.host ?? process.env.HOST;
  await new Promise<void>((resolve) => {
    if (host !== undefined && host !== '') {
      httpServer.listen(port, host, resolve);
    } else {
      httpServer.listen(port, resolve);
    }
  });

  const close = async (): Promise<void> => {
    for (const socket of io.sockets.sockets.values()) socket.disconnect(true);
    await new Promise<void>((resolve) => {
      io.close(() => resolve());
    });
    if (db !== null) await db.end();
  };

  return { httpServer, io, rooms, registry, db, close };
}

async function routeMessage(
  socket: Socket,
  raw: unknown,
  socketRooms: Map<string, Room>,
  getOrCreateRoom: (code: string) => Room,
): Promise<void> {
  const msg = parseClientMessage(raw);
  if (msg === null) {
    socket.emit('message', { type: 'error', code: 'BAD_JSON', message: 'Invalid JSON' });
    return;
  }

  if (msg.type === 'join') {
    const code = normalizeRoomCode(typeof msg.code === 'string' ? msg.code : '');
    if (!isValidRoomCode(code)) {
      socket.emit('message', { type: 'error', code: 'BAD_ROOM_CODE', message: 'Invalid room code' });
      return;
    }

    const previous = socketRooms.get(socket.id);
    if (previous !== undefined && previous.code !== code) {
      socketRooms.delete(socket.id);
      await socket.leave(previous.code);
      await previous.removeSocket(socket);
    }

    const room = getOrCreateRoom(code);
    socketRooms.set(socket.id, room);
    room.handleMessage(socket, msg);
    return;
  }

  const room = socketRooms.get(socket.id);
  if (room === undefined) {
    socket.emit('message', { type: 'error', code: 'NOT_IN_ROOM', message: 'Join a room first' });
    return;
  }
  room.handleMessage(socket, msg);
}

function parseClientMessage(raw: unknown): ClientMessage | null {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed !== null && typeof parsed === 'object' ? (parsed as ClientMessage) : null;
    } catch {
      return null;
    }
  }
  if (raw !== null && typeof raw === 'object') return raw as ClientMessage;
  return null;
}

function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  registry: RoomRegistry,
  corsOrigins: string[],
): void {
  const origin = req.headers.origin;
  applyCors(res, corsOrigins, origin);

  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (path === '/health') {
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.end('Method not allowed');
      return;
    }
    res.statusCode = 200;
    res.setHeader('content-type', 'text/plain');
    res.end('ok');
    return;
  }

  if (path === '/rooms') {
    if (req.method !== 'GET') {
      res.statusCode = 405;
      res.setHeader('access-control-allow-origin', corsOriginFor(corsOrigins, origin));
      res.end('Method not allowed');
      return;
    }
    const body = JSON.stringify(registry.list());
    res.statusCode = 200;
    res.setHeader('content-type', 'application/json');
    res.setHeader('cache-control', 'no-store');
    res.end(body);
    return;
  }

  res.statusCode = 404;
  res.end('Not found');
}

function applyCors(res: ServerResponse, corsOrigins: string[], origin: string | undefined): void {
  res.setHeader('access-control-allow-origin', corsOriginFor(corsOrigins, origin));
  res.setHeader('access-control-allow-methods', 'GET, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type');
}

function corsOriginFor(corsOrigins: string[], origin: string | undefined): string {
  if (corsOrigins.includes('*')) return '*';
  if (origin !== undefined && corsOrigins.includes(origin)) return origin;
  return corsOrigins[0] ?? '*';
}

function corsOriginValue(corsOrigins: string[]): string[] | '*' {
  return corsOrigins.includes('*') ? '*' : corsOrigins;
}

function parseCorsOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return ['*'];
  const parts = raw.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  return parts.length > 0 ? parts : ['*'];
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_PORT;
}
