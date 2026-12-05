import { test } from 'node:test';
import assert from 'node:assert/strict';
import { io as ioClient, type Socket } from 'socket.io-client';
import type { ServerMessage } from '@monkey-type/shared';
import { startServer } from './server.ts';

function serverOrigin(port: number): string {
  return `http://127.0.0.1:${port}`;
}

function portOf(server: { address(): { port: number } | string | null }): number {
  const address = server.address();
  return typeof address === 'object' && address !== null ? address.port : 0;
}

function connect(origin: string): Socket {
  return ioClient(origin, { path: '/socket.io', transports: ['websocket', 'polling'] });
}

function nextMessage(socket: Socket, predicate: (msg: ServerMessage) => boolean): Promise<ServerMessage> {
  return new Promise((resolve) => {
    const onMessage = (msg: ServerMessage): void => {
      if (predicate(msg)) {
        socket.off('message', onMessage);
        resolve(msg);
      }
    };
    socket.on('message', onMessage);
  });
}

test('server starts + room smoke', async () => {
  const server = await startServer({ port: 0, databaseUrl: '', corsOrigins: ['*'] });
  try {
    const origin = serverOrigin(portOf(server.httpServer));

    const health = await fetch(`${origin}/health`, { headers: { connection: 'close' } });
    assert.equal(health.status, 200);
    assert.equal(await health.text(), 'ok');

    const roomsRes = await fetch(`${origin}/rooms`, { headers: { connection: 'close' } });
    assert.equal(roomsRes.status, 200);
    assert.deepEqual(await roomsRes.json(), []);

    const alice = connect(origin);
    const bob = connect(origin);
    try {
      const aliceJoined = nextMessage(alice, (m) => m.type === 'joined');
      const bobJoined = nextMessage(bob, (m) => m.type === 'joined');
      const aliceSeesTwo = nextMessage(
        alice,
        (m) => m.type === 'room_state' && m.room.players.length === 2,
      );

      alice.emit('message', { type: 'join', code: 'SMOKE', nickname: 'alice' });
      const aliceJoinedMsg = await aliceJoined;
      assert.equal(aliceJoinedMsg.type, 'joined');
      assert.equal(aliceJoinedMsg.role, 'host');
      assert.ok(aliceJoinedMsg.hostToken);

      bob.emit('message', { type: 'join', code: 'SMOKE', nickname: 'bob' });
      const bobJoinedMsg = await bobJoined;
      assert.equal(bobJoinedMsg.type, 'joined');
      assert.equal(bobJoinedMsg.role, 'player');
      assert.equal(bobJoinedMsg.room.code, 'SMOKE');
      assert.equal(bobJoinedMsg.room.players.length, 2);

      const roomState = await aliceSeesTwo;
      assert.equal(roomState.type, 'room_state');
      assert.equal(roomState.room.code, 'SMOKE');

      const roomsAfter = await fetch(`${origin}/rooms`, { headers: { connection: 'close' } }).then((r) => r.json() as Promise<unknown[]>);
      assert.ok(roomsAfter.length >= 1);
    } finally {
      alice.disconnect();
      bob.disconnect();
    }
  } finally {
    await server.close();
  }
});

test('rejects invalid room codes', async () => {
  const server = await startServer({ port: 0, databaseUrl: '', corsOrigins: ['*'] });
  try {
    const origin = serverOrigin(portOf(server.httpServer));
    const socket = connect(origin);
    try {
      const err = nextMessage(socket, (m) => m.type === 'error');
      socket.emit('message', { type: 'join', code: '!', nickname: 'x' });
      const msg = await err;
      assert.equal(msg.type, 'error');
    } finally {
      socket.disconnect();
    }
  } finally {
    await server.close();
  }
});

test('time mode: late joiner gets elapsedMs and server ends the race itself', async () => {
  const server = await startServer({ port: 0, databaseUrl: '', corsOrigins: ['*'] });
  try {
    const origin = serverOrigin(portOf(server.httpServer));
    const alice = connect(origin);
    const bob = connect(origin);
    try {
      const aliceJoined = nextMessage(alice, (m) => m.type === 'joined');
      alice.emit('message', { type: 'join', code: 'TIMED', nickname: 'alice' });
      const joined = await aliceJoined;
      assert.equal(joined.type === 'joined' && joined.room.config.mode, 'time');

      const aliceStart = nextMessage(alice, (m) => m.type === 'start');
      const raceEnd = nextMessage(alice, (m) => m.type === 'race_end');
      alice.emit('message', { type: 'start' });
      const start = await aliceStart;
      assert.equal(start.type === 'start' && start.elapsedMs, 0);

      await new Promise((r) => setTimeout(r, 1000));
      const bobStart = nextMessage(bob, (m) => m.type === 'start');
      bob.emit('message', { type: 'join', code: 'TIMED', nickname: 'bob' });
      const late = await bobStart;
      assert.ok(late.type === 'start' && late.elapsedMs >= 900);

      const end = await raceEnd;
      assert.ok(end.type === 'race_end');
      assert.equal(end.results.length, 2);
      for (const r of end.results) assert.equal(r.timeMs, 15000);
    } finally {
      alice.disconnect();
      bob.disconnect();
    }
  } finally {
    await server.close();
  }
});
