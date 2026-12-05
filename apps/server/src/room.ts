import type { Server, Socket } from 'socket.io';
import {
  COUNTDOWN_SECONDS,
  DEFAULT_RACE_CONFIG,
  generateText,
  type ClientMessage,
  type PlayerPublic,
  type RaceConfig,
  type RaceResult,
  type RoomMeta,
  type RoomPublic,
  type RoomStatus,
  type ServerMessage,
} from '@monkey-type/shared';
import type { RoomRegistry } from './registry.ts';

const TIME_MODE_BUFFER_WORDS = 250;
const TIME_MODE_GRACE_MS = 2000;
const EMPTY_ROOM_TTL_MS = 60_000;

interface PlayerInternal {
  id: string;
  nickname: string;
  ready: boolean;
  charIndex: number;
  wpm: number;
  errors: number;
  finishedAt: number | null;
  timeMs: number | null;
  accuracy: number | null;
  joinedAt: number;
}

export class Room {
  readonly code: string;
  private readonly io: Server;
  private readonly registry: RoomRegistry;
  private readonly onShutdown: (code: string) => void;

  private readonly players = new Map<Socket, PlayerInternal>();
  private readonly spectators = new Set<Socket>();

  private status: RoomStatus = 'lobby';
  private text: string | null = null;
  private startedAt: number | null = null;
  private hostToken: string | null = null;
  private hostPlayerId: string | null = null;
  private config: RaceConfig = { ...DEFAULT_RACE_CONFIG };
  private createdAt: number;

  private countdownTimer: ReturnType<typeof setTimeout> | null = null;
  private raceTimer: ReturnType<typeof setTimeout> | null = null;
  private emptyRoomTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    code: string,
    io: Server,
    registry: RoomRegistry,
    onShutdown: (code: string) => void,
  ) {
    this.code = code;
    this.io = io;
    this.registry = registry;
    this.onShutdown = onShutdown;
    this.createdAt = Date.now();
  }

  handleMessage(socket: Socket, msg: ClientMessage): void {
    void this.dispatch(socket, msg);
  }

  private async dispatch(socket: Socket, msg: ClientMessage): Promise<void> {
    switch (msg.type) {
      case 'join':
        return this.handleJoin(socket, msg);
      case 'ready':
        return this.handleReady(socket, msg.ready);
      case 'start':
        return this.handleStart(socket);
      case 'kick':
        return this.handleKick(socket, msg.targetPlayerId);
      case 'update_config':
        return this.handleUpdateConfig(socket, msg.config);
      case 'progress':
        return this.handleProgress(socket, msg);
      case 'finish':
        return this.handleFinish(socket, msg);
      case 'next_race':
        return this.handleNextRace(socket);
    }
  }

  private async handleJoin(
    socket: Socket,
    msg: { nickname: string; hostToken?: string; asSpectator?: boolean },
  ): Promise<void> {
    if (this.players.has(socket) || this.spectators.has(socket)) return;

    const nickname = sanitizeName(msg.nickname);

    if (msg.asSpectator) {
      this.spectators.add(socket);
      await socket.join(this.code);
      this.send(socket, {
        type: 'joined',
        playerId: '',
        role: 'spectator',
        room: this.snapshot(),
      });
      this.sendStartIfRacing(socket);
      this.broadcastRoomState(socket);
      this.notifyRegistry();
      return;
    }

    this.clearEmptyRoomTimer();

    const now = Date.now();
    const player: PlayerInternal = {
      id: crypto.randomUUID(),
      nickname,
      ready: false,
      charIndex: 0,
      wpm: 0,
      errors: 0,
      finishedAt: null,
      timeMs: null,
      accuracy: null,
      joinedAt: now,
    };
    this.players.set(socket, player);
    await socket.join(this.code);

    let role: 'host' | 'player' = 'player';
    let tokenToReturn: string | undefined;

    const tokenMatches =
      msg.hostToken !== undefined &&
      this.hostToken !== null &&
      msg.hostToken === this.hostToken;

    if (tokenMatches || this.hostPlayerId === null) {
      role = 'host';
      this.hostToken = generateHostToken();
      this.hostPlayerId = player.id;
      tokenToReturn = this.hostToken;
    }

    this.send(socket, {
      type: 'joined',
      playerId: player.id,
      role,
      ...(tokenToReturn !== undefined && { hostToken: tokenToReturn }),
      room: this.snapshot(),
    });

    this.sendStartIfRacing(socket);

    this.broadcastRoomState(socket);
    this.notifyRegistry();
  }

  private async handleReady(socket: Socket, ready: boolean): Promise<void> {
    if (this.status !== 'lobby') return;

    const player = this.players.get(socket);
    if (!player) return;
    if (player.ready === ready) return;

    player.ready = ready;
    this.broadcastRoomState();
  }

  private async handleStart(socket: Socket): Promise<void> {
    if (!this.isHost(socket)) {
      this.send(socket, { type: 'error', code: 'NOT_HOST', message: 'Only the host can start the race' });
      return;
    }
    if (this.status !== 'lobby') {
      this.send(socket, { type: 'error', code: 'BAD_STATE', message: 'Can only start from lobby' });
      return;
    }
    if (this.players.size === 0) return;
    this.startCountdown();
    this.notifyRegistry();
  }

  private async handleUpdateConfig(socket: Socket, config: RaceConfig): Promise<void> {
    if (!this.isHost(socket)) {
      this.send(socket, { type: 'error', code: 'NOT_HOST', message: 'Only the host can change config' });
      return;
    }
    if (this.status !== 'lobby') {
      this.send(socket, { type: 'error', code: 'BAD_STATE', message: 'Config can only change in lobby' });
      return;
    }
    const sanitized = sanitizeConfig(config);
    this.config = sanitized;
    this.broadcastAll({ type: 'config_updated', config: sanitized });
    this.broadcastRoomState();
    this.notifyRegistry();
  }

  private async handleKick(socket: Socket, targetPlayerId: string): Promise<void> {
    if (!this.isHost(socket)) {
      this.send(socket, { type: 'error', code: 'NOT_HOST', message: 'Only the host can kick' });
      return;
    }
    if (targetPlayerId === this.hostPlayerId) {
      this.send(socket, { type: 'error', code: 'CANT_KICK_HOST', message: 'Host cannot kick themselves' });
      return;
    }
    const targetSocket = this.findPlayerSocket(targetPlayerId);
    if (!targetSocket) return;

    this.send(targetSocket, { type: 'kicked', reason: 'Removed by host' });
    try {
      await targetSocket.leave(this.code);
      targetSocket.disconnect(true);
    } catch {
    }
    await this.removeSocket(targetSocket);
  }

  private startCountdown(): void {
    this.status = 'countdown';
    this.broadcastRoomState();

    let secondsLeft = COUNTDOWN_SECONDS;

    const tick = (): void => {
      if (this.status !== 'countdown') return;
      this.broadcastAll({ type: 'countdown', secondsLeft });
      if (secondsLeft === 0) {
        this.startRace();
        return;
      }
      secondsLeft--;
      this.countdownTimer = setTimeout(tick, 1000);
    };

    tick();
  }

  private startRace(): void {
    this.countdownTimer = null;

    const wordCount =
      this.config.mode === 'time' ? TIME_MODE_BUFFER_WORDS : this.config.wordCount;
    this.text = generateText(wordCount, { punctuation: this.config.punctuation });
    this.startedAt = Date.now();
    this.status = 'racing';

    for (const [, p] of this.players) {
      p.charIndex = 0;
      p.wpm = 0;
      p.errors = 0;
      p.finishedAt = null;
      p.timeMs = null;
      p.accuracy = null;
    }

    this.broadcastAll({ type: 'start', startedAt: this.startedAt, elapsedMs: 0, text: this.text });
    this.broadcastRoomState();
    this.notifyRegistry();

    if (this.config.mode === 'time') {
      this.raceTimer = setTimeout(() => {
        this.raceTimer = null;
        void this.endTimedRace();
      }, this.config.timeSeconds * 1000 + TIME_MODE_GRACE_MS);
    }
  }

  private sendStartIfRacing(socket: Socket): void {
    if (this.status !== 'racing' || this.text === null || this.startedAt === null) return;
    this.send(socket, {
      type: 'start',
      startedAt: this.startedAt,
      elapsedMs: Math.max(0, Date.now() - this.startedAt),
      text: this.text,
    });
  }

  private async endTimedRace(): Promise<void> {
    if (this.status !== 'racing') return;
    const now = Date.now();
    const limitMs = this.config.timeSeconds * 1000;
    for (const p of this.players.values()) {
      if (p.finishedAt !== null) continue;
      p.finishedAt = now;
      p.timeMs = limitMs;
    }
    await this.endRace();
  }

  private clearRaceTimer(): void {
    if (this.raceTimer !== null) {
      clearTimeout(this.raceTimer);
      this.raceTimer = null;
    }
  }

  private handleProgress(
    socket: Socket,
    msg: { charIndex: number; errors: number; wpm: number },
  ): void {
    if (this.status !== 'racing') return;
    const player = this.players.get(socket);
    if (!player || player.finishedAt !== null) return;

    player.charIndex = clampInt(msg.charIndex, 0, this.text?.length ?? 0);
    player.errors = nonNegInt(msg.errors);
    player.wpm = nonNegInt(msg.wpm);

    const payload: ServerMessage = {
      type: 'peer_progress',
      playerId: player.id,
      charIndex: player.charIndex,
      wpm: player.wpm,
    };

    for (const peerSocket of this.players.keys()) {
      if (peerSocket === socket) continue;
      this.send(peerSocket, payload);
    }
    for (const specSocket of this.spectators) {
      this.send(specSocket, payload);
    }
  }

  private async handleFinish(
    socket: Socket,
    msg: { timeMs: number; wpm: number; accuracy: number },
  ): Promise<void> {
    if (this.status !== 'racing') return;
    const player = this.players.get(socket);
    if (!player || player.finishedAt !== null) return;

    player.finishedAt = Date.now();
    player.timeMs = this.startedAt !== null
      ? Math.max(1, player.finishedAt - this.startedAt)
      : Math.max(1, nonNegInt(msg.timeMs));
    player.wpm = nonNegInt(msg.wpm);
    const accuracy = Number.isFinite(msg.accuracy) ? msg.accuracy : 0;
    player.accuracy = Math.max(0, Math.min(100, accuracy));

    this.broadcastRoomState();
    await this.maybeEndRace();
  }

  private async maybeEndRace(): Promise<void> {
    if (this.status !== 'racing') return;
    const allFinished = Array.from(this.players.values()).every(
      (p) => p.finishedAt !== null,
    );
    if (allFinished) await this.endRace();
  }

  private async endRace(): Promise<void> {
    this.clearRaceTimer();
    this.status = 'finished';

    const isTimeMode = this.config.mode === 'time';
    const results: RaceResult[] = Array.from(this.players.values())
      .map((p) => ({
        playerId: p.id,
        nickname: p.nickname,
        finished: p.finishedAt !== null,
        timeMs: p.timeMs ?? 0,
        wpm: p.wpm,
        accuracy: p.accuracy ?? 0,
        rank: 0,
      }))
      .sort((a, b) => {
        if (isTimeMode) {
          if (b.wpm !== a.wpm) return b.wpm - a.wpm;
          return b.accuracy - a.accuracy;
        }
        if (a.finished !== b.finished) return a.finished ? -1 : 1;
        if (a.finished) return a.timeMs - b.timeMs;
        return b.wpm - a.wpm;
      });

    results.forEach((r, i) => { r.rank = i + 1; });

    this.broadcastAll({ type: 'race_end', results });
    this.broadcastRoomState();
    this.notifyRegistry();
  }

  private async handleNextRace(socket: Socket): Promise<void> {
    if (!this.isHost(socket)) {
      this.send(socket, { type: 'error', code: 'NOT_HOST', message: 'Only the host can start the next race' });
      return;
    }
    if (this.status !== 'finished') return;
    await this.resetToLobby();
  }

  private async resetToLobby(): Promise<void> {
    if (this.countdownTimer !== null) {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.clearRaceTimer();
    this.status = 'lobby';
    this.text = null;
    this.startedAt = null;
    for (const [, p] of this.players) {
      p.ready = false;
      p.charIndex = 0;
      p.wpm = 0;
      p.errors = 0;
      p.finishedAt = null;
      p.timeMs = null;
      p.accuracy = null;
    }
    this.broadcastRoomState();
    this.notifyRegistry();
  }

  async removeSocket(socket: Socket): Promise<void> {
    if (this.spectators.delete(socket)) {
      this.broadcastRoomState();
      this.notifyRegistry();
      return;
    }

    const player = this.players.get(socket);
    if (!player) return;
    this.players.delete(socket);

    const wasHost = player.id === this.hostPlayerId;

    if (wasHost) {
      await this.shutdown('Host left the room');
      return;
    }

    if (this.players.size === 0) {
      this.hostPlayerId = null;
      this.hostToken = null;
      await this.resetToLobby();
      this.armEmptyRoomTimer();
      return;
    }

    this.broadcastRoomState();

    if (this.status === 'racing') {
      await this.maybeEndRace();
    }

    this.notifyRegistry();
  }

  private armEmptyRoomTimer(): void {
    this.clearEmptyRoomTimer();
    this.emptyRoomTimer = setTimeout(() => {
      void this.shutdown('Room closed (no players)');
    }, EMPTY_ROOM_TTL_MS);
  }

  private clearEmptyRoomTimer(): void {
    if (this.emptyRoomTimer !== null) {
      clearTimeout(this.emptyRoomTimer);
      this.emptyRoomTimer = null;
    }
  }

  private async shutdown(reason: string): Promise<void> {
    this.clearEmptyRoomTimer();
    this.clearRaceTimer();
    if (this.countdownTimer !== null) {
      clearTimeout(this.countdownTimer);
      this.countdownTimer = null;
    }

    const allSockets = [...this.players.keys(), ...this.spectators];
    for (const socket of allSockets) {
      try {
        this.send(socket, { type: 'kicked', reason });
        socket.disconnect(true);
      } catch {
      }
    }
    this.players.clear();
    this.spectators.clear();

    this.hostToken = null;
    this.hostPlayerId = null;
    this.config = { ...DEFAULT_RACE_CONFIG };
    this.createdAt = Date.now();
    this.text = null;
    this.startedAt = null;
    this.status = 'lobby';

    this.registry.unregister(this.code);
    this.onShutdown(this.code);
  }

  private notifyRegistry(): void {
    this.registry.upsert(this.toMeta());
  }

  private toMeta(): RoomMeta {
    const host = this.hostPlayerId !== null
      ? Array.from(this.players.values()).find((p) => p.id === this.hostPlayerId)
      : undefined;
    return {
      code: this.code,
      hostNickname: host?.nickname ?? 'unknown',
      status: this.status,
      playerCount: this.players.size,
      spectatorCount: this.spectators.size,
      config: this.config,
      createdAt: this.createdAt,
    };
  }

  private isHost(socket: Socket): boolean {
    const player = this.players.get(socket);
    return player !== undefined && player.id === this.hostPlayerId;
  }

  private findPlayerSocket(playerId: string): Socket | null {
    for (const [socket, p] of this.players) {
      if (p.id === playerId) return socket;
    }
    return null;
  }

  private snapshot(): RoomPublic {
    return {
      code: this.code,
      status: this.status,
      hostPlayerId: this.hostPlayerId,
      config: this.config,
      text: this.status === 'racing' ? this.text : null,
      startedAt: this.startedAt,
      players: Array.from(this.players.values(), toPlayerPublic),
      spectatorCount: this.spectators.size,
    };
  }

  private send(socket: Socket, msg: ServerMessage): void {
    try {
      socket.emit('message', msg);
    } catch {
    }
  }

  private broadcastAll(msg: ServerMessage): void {
    this.io.to(this.code).emit('message', msg);
  }

  private broadcastRoomState(except?: Socket): void {
    const msg: ServerMessage = { type: 'room_state', room: this.snapshot() };
    for (const socket of this.players.keys()) {
      if (socket === except) continue;
      this.send(socket, msg);
    }
    for (const socket of this.spectators) {
      if (socket === except) continue;
      this.send(socket, msg);
    }
  }
}

function toPlayerPublic(p: PlayerInternal): PlayerPublic {
  return {
    id: p.id,
    nickname: p.nickname,
    ready: p.ready,
    charIndex: p.charIndex,
    wpm: p.wpm,
    errors: p.errors,
    finishedAt: p.finishedAt,
  };
}

function sanitizeName(input: string): string {
  const raw = typeof input === 'string' ? input : '';
  const trimmed = raw.trim().slice(0, 20);
  return trimmed.length > 0 ? trimmed : 'guest';
}

const ALLOWED_WORD_COUNTS = new Set([10, 25, 50, 100]);
const ALLOWED_TIME_SECONDS = new Set([15, 30, 60]);

function sanitizeConfig(c: RaceConfig): RaceConfig {
  if (c === null || typeof c !== 'object') return { ...DEFAULT_RACE_CONFIG };
  const mode: RaceConfig['mode'] = c.mode === 'time' ? 'time' : 'words';
  const wordCount = ALLOWED_WORD_COUNTS.has(c.wordCount) ? c.wordCount : 25;
  const timeSeconds = ALLOWED_TIME_SECONDS.has(c.timeSeconds) ? c.timeSeconds : 30;
  return {
    mode,
    wordCount,
    timeSeconds,
    punctuation: Boolean(c.punctuation),
  };
}

function generateHostToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function nonNegInt(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.floor(n));
}

function clampInt(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  const v = Math.floor(n);
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

const ROOM_CODE_PATTERN = /^[A-Z0-9]{4,8}$/;

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_PATTERN.test(code);
}

export function normalizeRoomCode(code: string): string {
  return code.trim().toUpperCase();
}
