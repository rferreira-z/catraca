/**
 * Vitrine e área do participante (F04, arquitetura §8):
 * `GET /`, `GET /events/:id`, `POST /events/:id/purchase` (requireParticipant), `GET /me/tickets` (requireParticipant).
 * Só evento `published` aparece e vende (R02); a compra passa por `purchaseTicket` (R05–R07).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sendPage } from '../../lib/html.js';
import { requireParticipant } from '../auth/guards.js';
import { findPublicEvents, getPublicEvent, type EventRecord } from '../events/repo.js';
import { getSeatSummary } from '../events/seats.js';
import { listTicketsByUser, purchaseTicket, SALES_MESSAGES } from '../sales/service.js';
import { renderEventNotFound, renderEventPage, renderMyTickets, renderStorefront } from './views.js';

type IdParams = { Params: { id: string } };

function formField(request: FastifyRequest, name: string): string {
  const body = request.body;
  if (!body || typeof body !== 'object') return '';
  const value = (body as Record<string, unknown>)[name];
  return typeof value === 'string' ? value.trim() : '';
}

function sendNotFound(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return sendPage(reply, {
    title: SALES_MESSAGES.eventNotFound,
    status: 404,
    user: request.user,
    body: renderEventNotFound(),
  });
}

async function sendEventPage(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  event: EventRecord,
  status = 200,
  error?: string,
): Promise<FastifyReply> {
  const seats = await getSeatSummary(app.pool, event);
  return sendPage(reply, {
    title: event.name,
    status,
    user: request.user,
    body: renderEventPage({ event, seats, user: request.user, error }),
  });
}

export default async function storefrontRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (request, reply) => {
    const events = await findPublicEvents(app.pool);
    return sendPage(reply, { title: 'Vitrine', user: request.user, body: renderStorefront(events) });
  });

  app.get<IdParams>('/events/:id', async (request, reply) => {
    const event = await getPublicEvent(app.pool, request.params.id);
    if (!event) return sendNotFound(request, reply);
    return sendEventPage(app, request, reply, event);
  });

  app.post<IdParams>('/events/:id/purchase', { preHandler: requireParticipant }, async (request, reply) => {
    const user = request.user!;
    const event = await getPublicEvent(app.pool, request.params.id);
    if (!event) return sendNotFound(request, reply);

    const result = await purchaseTicket(
      { pool: app.pool, gateway: app.gateway },
      {
        eventId: event.id,
        channel: 'storefront',
        buyerUserId: user.id,
        buyerEmail: user.email,
        cardNumber: formField(request, 'cardNumber'),
      },
    );
    if (result.ok) return reply.redirect('/me/tickets', 303);

    switch (result.error) {
      case 'invalid_card':
        return sendEventPage(app, request, reply, event, 422, SALES_MESSAGES.invalidCard);
      case 'sold_out': {
        // A página sem vaga mostra "Ingressos esgotados" no lugar do formulário (R07).
        const current = (await getPublicEvent(app.pool, event.id)) ?? event;
        return sendPage(reply, {
          title: current.name,
          status: 409,
          user,
          body: renderEventPage({
            event: current,
            seats: { capacity: current.capacity, occupied: current.capacity, available: 0 },
            user,
          }),
        });
      }
      case 'event_not_available':
        return sendNotFound(request, reply);
    }
  });

  app.get('/me/tickets', { preHandler: requireParticipant }, async (request, reply) => {
    const tickets = await listTicketsByUser(app.pool, request.user!.id);
    return sendPage(reply, { title: 'Meus ingressos', user: request.user, body: renderMyTickets(tickets) });
  });
}
