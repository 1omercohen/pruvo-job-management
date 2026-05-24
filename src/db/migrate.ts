import * as fs from 'fs';
import * as path from 'path';
import { getPool, closePool } from './client';

export async function runMigrations(): Promise<void> {
  const migrationsDir = path.join(__dirname, 'migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const pool = getPool();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    await pool.query(sql);
    console.info({ msg: 'migration applied', file });
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.info({ msg: 'all migrations applied' });
      return closePool();
    })
    .catch((err) => {
      console.error({ msg: 'migration failed', err: err.message });
      process.exit(1);
    });
}
