import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { Pool } from 'pg';

const INIT_SQL_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'sql',
  'init.sql',
);

export type Db = Pool;

export function createPool(databaseUrl: string): Pool {
  return new Pool({ connectionString: databaseUrl });
}

export async function migrate(pool: Pool): Promise<void> {
  const sql = await readFile(INIT_SQL_PATH, 'utf8');
  await pool.query(sql);
}
