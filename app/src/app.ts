import Fastify, { type FastifyInstance } from 'fastify';
import formbody from '@fastify/formbody';
import cookie from '@fastify/cookie';
import type { Config } from './config.js';
import type { Pool } from './db/pool.js';
import { html, sendPage } from './lib/html.js';
import authSession from './modules/auth/plugin.js';
import authRoutes from './modules/auth/routes.js';
import cancellationRoutes from './modules/cancellation/routes.js';
import checkinRoutes from './modules/checkin/routes.js';
import eventsRoutes from './modules/events/routes.js';
import { createSimulatedGateway, type PaymentGateway } from './modules/sales/gateway.js';
import storefrontRoutes from './modules/storefront/routes.js';
import partnerRoutes from './modules/partner/routes.js';

declare module 'fastify' {
  interface FastifyInstance {
    pool: Pool;
    config: Config;
    /** Gateway de pagamento (F04): simulado, com `config.gatewayDelayScale`. Use com `purchaseTicket`. */
    gateway: PaymentGateway;
  }
}

export interface AppDeps {
  config: Config;
  pool: Pool;
  /** Log de requisições (o servidor liga; os testes deixam desligado). */
  logger?: boolean;
  /** Gateway de pagamento; padrão: simulado com `config.gatewayDelayScale` (testes podem injetar outro). */
  gateway?: PaymentGateway;
}

/**
 * Monta a aplicação sem abrir porta (testes usam `app.inject`).
 * Módulos das features são registrados aqui, na ordem:
 * auth (F02) → events (F03) → storefront (F04) → partner (F05) → checkin (F06) → cancellation (F07).
 */
export function buildApp({ config, pool, logger = false, gateway }: AppDeps): FastifyInstance {
  const app = Fastify({ logger });

  app.decorate('pool', pool);
  app.decorate('config', config);
  app.decorate('gateway', gateway ?? createSimulatedGateway({ delayScale: config.gatewayDelayScale }));

  app.register(formbody);
  app.register(cookie);
  // Sessão (F02): preenche `request.user` em todas as rotas, inclusive no 404.
  app.register(authSession);

  // O healthcheck do compose bate aqui a cada 2 s: sem log de requisição.
  app.get('/health', { logLevel: 'warn' }, async () => ({ status: 'ok' }));

  // --- módulos das features (registrados por F02…F07) ---
  app.register(authRoutes);
  app.register(eventsRoutes);
  app.register(storefrontRoutes); // F04: vitrine `/`, `/events/:id`, compra e `/me/tickets`
  app.register(partnerRoutes, { prefix: '/api/partner' }); // F05: API de parceiros (JSON, X-Api-Key)
  app.register(checkinRoutes); // F06: check-in e painel na página de gestão
  app.register(cancellationRoutes); // F07: cancelamento (seção e POST /org/events/:id/cancel)

  app.setNotFoundHandler((request, reply) =>
    sendPage(reply, {
      title: 'Página não encontrada',
      user: request.user,
      status: 404,
      body: html`<h1>Página não encontrada</h1><p><a href="/">Voltar ao início</a></p>`,
    }),
  );

  return app;
}
