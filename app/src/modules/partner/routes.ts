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
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { toIsoBR } from '../../lib/dates.js';
import { isEmail, normalizeEmail } from '../../lib/validation.js';
import { findPublicEvents } from '../events/repo.js';
import { getSeatSummary } from '../events/seats.js';
import { isValidCardNumber } from '../sales/cards.js';
import { getTicketById, purchaseTicket } from '../sales/service.js';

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

/** Item de `GET /api/partner/events` (contrato fixo). */
export interface PartnerEvent {
  id: string;
  name: string;
  /** ISO 8601 com offset `-03:00`. */
  startsAt: string;
  priceCents: number;
  /** Vagas disponíveis de R05: lotação − (pendentes + confirmados), nunca negativo. */
  availableSeats: number;
}

export interface PurchaseBody {
  buyerEmail: string;
  cardNumber: string;
}

/**
 * Corpo da compra: objeto JSON com `buyerEmail` (string, e-mail bem formado) e `cardNumber` (string com exatamente
 * 16 dígitos). Campos extras são ignorados. Qualquer outra coisa → `null` (→ 422 `invalid_request`).
 */
export function parsePurchaseBody(body: unknown): PurchaseBody | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const { buyerEmail, cardNumber } = body as Record<string, unknown>;
  if (!isEmail(buyerEmail) || !isValidCardNumber(cardNumber)) return null;
  return { buyerEmail: normalizeEmail(buyerEmail), cardNumber };
}

/** Marca de corpo que não é JSON válido (o handler responde 422; o Fastify nunca responde 400 sozinho). */
const INVALID_JSON = Symbol('invalid_json');

type EventParams = { Params: { eventId: string } };
type TicketParams = { Params: { ticketId: string } };

export default async function partnerRoutes(app: FastifyInstance): Promise<void> {
  // P5.4 — chave antes de tudo: `onRequest` roda antes de qualquer parsing do corpo (inclusive JSON inválido).
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!isValidApiKey(request.headers['x-api-key'], app.config.partnerApiKey)) {
      return reply.code(401).send(PARTNER_ERRORS.unauthorized);
    }
  });

  // Corpo: qualquer content-type é lido como texto e interpretado como JSON aqui mesmo. JSON malformado, corpo vazio
  // ou content-type estranho não viram 400/415 do Fastify: viram um corpo inválido e, portanto, 422.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(null, INVALID_JSON);
    }
  });

  // Rede de segurança: erro de cliente que ainda escape do Fastify (corpo grande demais, encoding inválido…)
  // é corpo inválido → 422; erro interno → 500 JSON.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) return reply.code(422).send(PARTNER_ERRORS.invalidRequest);
    request.log.error(error);
    return reply.code(500).send(PARTNER_ERRORS.internal);
  });

  // P5.1 — eventos à venda: só `published` (rascunho e cancelado nunca aparecem, R02), com vagas de R05.
  app.get('/events', async (): Promise<PartnerEvent[]> => {
    const events = await findPublicEvents(app.pool);
    return Promise.all(
      events.map(async (event) => ({
        id: event.id,
        name: event.name,
        startsAt: toIsoBR(event.startsAt),
        priceCents: event.priceCents,
        availableSeats: (await getSeatSummary(app.pool, event)).available,
      })),
    );
  });

  // P5.2 — compra: corpo (422) → evento (404) → vaga (409) → 202 pendente, sem esperar o gateway (R06, R07).
  app.post<EventParams>('/events/:eventId/purchases', async (request, reply) => {
    const body = parsePurchaseBody(request.body);
    if (!body) return reply.code(422).send(PARTNER_ERRORS.invalidRequest);

    const result = await purchaseTicket(
      { pool: app.pool, gateway: app.gateway },
      { eventId: request.params.eventId, channel: 'partner', buyerEmail: body.buyerEmail, cardNumber: body.cardNumber },
    );
    if (result.ok) {
      return reply.code(202).send({ ticketId: result.ticket.id, code: result.ticket.code, status: result.ticket.status });
    }
    switch (result.error) {
      case 'invalid_card':
        return reply.code(422).send(PARTNER_ERRORS.invalidRequest);
      case 'event_not_available':
        return reply.code(404).send(PARTNER_ERRORS.eventNotAvailable);
      case 'sold_out':
        return reply.code(409).send(PARTNER_ERRORS.soldOut);
    }
  });

  // P5.3 — ingresso de qualquer canal (vitrine ou parceiro).
  app.get<TicketParams>('/tickets/:ticketId', async (request, reply) => {
    const ticket = await getTicketById(app.pool, request.params.ticketId);
    if (!ticket) return reply.code(404).send(PARTNER_ERRORS.ticketNotFound);
    return {
      ticketId: ticket.id,
      code: ticket.code,
      eventId: ticket.eventId,
      status: ticket.status,
      checkedIn: ticket.checkedInAt !== null,
    };
  });

  // Rota desconhecida sob o prefixo (com chave válida) → 404 JSON, nunca a página HTML do produto.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send(PARTNER_ERRORS.notFound));
}
