/** Roda uma vez antes de todos os arquivos de teste: aplica as migrações no banco de testes. */
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { migrate } from '../src/db/migrate.js';

export default async function setup(): Promise<void> {
  const pool = createPool(loadConfig().databaseUrl, 1);
  try {
    await migrate(pool);
  } finally {
    await pool.end();
  }
}
