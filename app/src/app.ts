import Fastify, { type FastifyInstance } from 'fastify';
import formbody from '@fastify/formbody';
import cookie from '@fastify/cookie';
import type { Config } from './config.js';
import type { Pool } from './db/pool.js';
import { html, sendPage } from './lib/html.js';

declare module 'fastify' {
  interface FastifyInstance {
    pool: Pool;
    config: Config;
  }
}

export interface AppDeps {
  config: Config;
  pool: Pool;
  /** Log de requisições (o servidor liga; os testes deixam desligado). */
  logger?: boolean;
}

/**
 * Monta a aplicação sem abrir porta (testes usam `app.inject`).
 * Módulos das features são registrados aqui, na ordem:
 * auth (F02) → events (F03) → storefront (F04) → partner (F05) → checkin (F06) → cancellation (F07).
 */
export function buildApp({ config, pool, logger = false }: AppDeps): FastifyInstance {
  const app = Fastify({ logger });

  app.decorate('pool', pool);
  app.decorate('config', config);

  app.register(formbody);
  app.register(cookie);

  // O healthcheck do compose bate aqui a cada 2 s: sem log de requisição.
  app.get('/health', { logLevel: 'warn' }, async () => ({ status: 'ok' }));

  // Placeholder: F04 substitui pela vitrine.
  app.get('/', async (_request, reply) =>
    sendPage(reply, {
      title: 'Catraca',
      body: html`<h1>Catraca</h1><p>Venda de ingressos para eventos pequenos.</p>`,
    }),
  );

  // --- módulos das features (registrados por F02…F07) ---

  app.setNotFoundHandler((_request, reply) =>
    sendPage(reply, {
      title: 'Página não encontrada',
      status: 404,
      body: html`<h1>Página não encontrada</h1><p><a href="/">Voltar ao início</a></p>`,
    }),
  );

  return app;
}
