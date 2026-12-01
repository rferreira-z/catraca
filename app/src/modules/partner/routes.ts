/**
 * API de parceiros (F05, contrato fixo do brief; arquitetura §8). Plugin encapsulado, registrado com
 * `prefix: '/api/partner'`:
 *
 *   GET  /events                       → 200 [{ id, name, startsAt, priceCents, availableSeats }]
 *   POST /events/:eventId/purchases    → 202 { ticketId, code, status: "pending" }
 *   GET  /tickets/:ticketId            → 200 { ticketId, code, eventId, status, checkedIn }
 *
 * Ordem de verificação: chave (401) → corpo (422) → evento (404) → vaga (409).
 * Toda resposta é JSON; nenhum erro do Fastify (400/415/413) escapa destas rotas.
 */
import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export const PARTNER_ERRORS = {
  unauthorized: { error: 'unauthorized' },
  invalidRequest: { error: 'invalid_request' },
  eventNotAvailable: { error: 'event_not_available' },
  soldOut: { error: 'sold_out' },
  ticketNotFound: { error: 'ticket_not_found' },
  notFound: { error: 'not_found' },
  internal: { error: 'internal_error' },
} as const;

/** Compara a chave recebida com a configurada em tempo constante; tamanhos diferentes → falso. */
export function isValidApiKey(received: unknown, expected: string): boolean {
  if (typeof received !== 'string') return false;
  const a = Buffer.from(received, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function partnerRoutes(app: FastifyInstance): Promise<void> {
  // P5.4 — chave antes de tudo: `onRequest` roda antes de qualquer parsing do corpo (inclusive JSON inválido).
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isValidApiKey(request.headers['x-api-key'], app.config.partnerApiKey)) {
      return reply.code(401).send(PARTNER_ERRORS.unauthorized);
    }
  });

  // Rota desconhecida sob o prefixo (com chave válida) → 404 JSON, nunca a página HTML do produto.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send(PARTNER_ERRORS.notFound));
}
