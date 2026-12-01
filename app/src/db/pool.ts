import pg from 'pg';

export type Pool = pg.Pool;
export type PoolClient = pg.PoolClient;
/** Qualquer coisa que execute `query` (pool ou cliente dentro de transação). */
export type Queryable = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>;

/**
 * `max` padrão 20: numa rajada de compras simultâneas cada compra segura uma conexão enquanto espera o lock
 * do evento (arquitetura §4); a sessão e o worker do gateway precisam de conexões livres ao mesmo tempo.
 */
export function createPool(connectionString: string, max = 20): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  // Erro em cliente ocioso (ex.: banco reiniciou) não deve derrubar o processo.
  pool.on('error', (err) => {
    console.error('[pg] erro em cliente ocioso:', err.message);
  });
  return pool;
}
