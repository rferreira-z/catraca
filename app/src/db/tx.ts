import type { Pool, PoolClient } from './pool.js';

/**
 * Executa `fn` numa transação: BEGIN → fn(client) → COMMIT, ou ROLLBACK se `fn` lançar.
 * Toda mudança de status de ingresso usa isto junto com `lockEvent` (arquitetura §4).
 */
export async function withTx<T>(pool: Pool, fn: (tx: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // conexão perdida: o erro original é o que importa
    }
    throw err;
  } finally {
    client.release();
  }
}
