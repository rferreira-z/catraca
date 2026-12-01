/**
 * Entrypoint do container: migra → seed → HTTP → jobs de fundo. Encerra com SIGTERM/SIGINT.
 */
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { startGatewayWorker } from './modules/sales/worker.js';
import { runSeed } from './seed.js';

/** Um job de fundo recebe a app (com `app.pool`/`app.config`) e devolve a função que o para. */
export type BackgroundJob = (app: FastifyInstance) => () => void | Promise<void>;

/** Jobs iniciados após o `listen`. */
const BACKGROUND_JOBS: BackgroundJob[] = [
  // F04: aplica as respostas vencidas do gateway simulado a cada GATEWAY_POLL_MS (padrão 250 ms).
  (app) => startGatewayWorker({ pool: app.pool, intervalMs: app.config.gatewayPollMs, log: app.log }),
];

export function startBackgroundJobs(app: FastifyInstance): Array<() => void | Promise<void>> {
  return BACKGROUND_JOBS.map((job) => job(app));
}

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);

  const applied = await migrate(pool);
  console.log(`migrações: ${applied.length ? applied.join(', ') : 'nada novo'}`);
  const inserted = await runSeed(pool);
  console.log(`seed: ${inserted} conta(s) criada(s)`);

  const app = buildApp({ config, pool, logger: true });
  await app.listen({ host: '0.0.0.0', port: config.port });
  const stopJobs = startBackgroundJobs(app);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal} recebido, encerrando`);
    try {
      await Promise.all(stopJobs.map((stop) => stop()));
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      console.error('erro ao encerrar:', err);
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('falha ao iniciar:', err);
    process.exit(1);
  });
}
