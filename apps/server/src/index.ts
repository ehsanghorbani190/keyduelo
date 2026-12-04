import { startServer } from './server.ts';

export { Room } from './room.ts';
export { RoomRegistry } from './registry.ts';
export { startServer } from './server.ts';

async function main(): Promise<void> {
  await startServer();
}

void main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
