process.env.NODE_ENV = 'test';

import { Pool } from 'pg';
import * as fs from 'fs';
import * as path from 'path';

const DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://pruvo:pruvo_secret@localhost:5433/pruvo_jobs_test';

let testPool: Pool | null = null;

export function getTestPool(): Pool {
  if (!testPool) {
    testPool = new Pool({ connectionString: DB_URL, max: 5 });
  }
  return testPool;
}

export async function setupTestDb(): Promise<void> {
  const pool = getTestPool();

  await pool.query('DROP TRIGGER IF EXISTS jobs_set_updated_at ON jobs');
  await pool.query('DROP TABLE IF EXISTS jobs CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS set_updated_at CASCADE');

  const migrationPath = path.join(__dirname, '../../src/db/migrations/001_create_jobs.sql');
  const sql = fs.readFileSync(migrationPath, 'utf-8');
  await pool.query(sql);
}

export async function teardownTestDb(): Promise<void> {
  if (testPool) {
    await testPool.end();
    testPool = null;
  }
}

export async function clearJobs(): Promise<void> {
  await getTestPool().query('TRUNCATE TABLE jobs RESTART IDENTITY CASCADE');
}
