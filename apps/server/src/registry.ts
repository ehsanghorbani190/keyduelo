import type { RoomMeta, RoomStatus } from '@monkey-type/shared';

export class RoomRegistry {
  private readonly rooms = new Map<string, RoomMeta>();

  upsert(meta: RoomMeta): void {
    this.rooms.set(meta.code, meta);
  }

  unregister(code: string): void {
    this.rooms.delete(code);
  }

  list(): RoomMeta[] {
    return Array.from(this.rooms.values()).sort(compareRoomsForDisplay);
  }
}

const STATUS_ORDER: Record<RoomStatus, number> = {
  lobby: 0,
  countdown: 1,
  racing: 2,
  finished: 3,
};

function compareRoomsForDisplay(a: RoomMeta, b: RoomMeta): number {
  const byStatus = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
  if (byStatus !== 0) return byStatus;
  return b.createdAt - a.createdAt;
}
