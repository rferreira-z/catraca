import pg from 'pg';

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;
/** Qualquer coisa que execute `query` (pool ou cliente dentro de transação). */
export type Queryable = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>;

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  // Erro em cliente ocioso (ex.: banco reiniciou) não deve derrubar o processo.
  pool.on('error', (err) => {
    console.error('[pg] erro em cliente ocioso:', err.message);
  });
  return pool;
}
