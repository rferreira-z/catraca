/**
 * Rotas do organizador (F03, arquitetura §8), todas sob `requireOrganizer`:
 * `GET /org`, `GET /org/events/new`, `POST /org/events`, `GET /org/events/:id`, `POST /org/events/:id`,
 * `POST /org/events/:id/publish`. Evento inexistente ou de outro organizador → `404` sem dados (R13).
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { formatDateTimeBR } from '../../lib/dates.js';
import { html, sendPage } from '../../lib/html.js';
import { formatBRL } from '../../lib/money.js';
import { requireOrganizer } from '../auth/guards.js';
import { sendManagementPage, type ManagementContext, type ManagementFlash } from './management.js';
import { EVENT_STATUS_LABEL, getEventForOrganizer, listEventsByOrganizer, type EventRecord } from './repo.js';
import { createEvent, editEvent, EVENT_MESSAGES, publishEvent } from './service.js';
import { eventFormValues, validateEventInput, type EventFieldErrors, type EventFormValues } from './validation.js';
import { renderEventFields, sendEventNotFound } from './views.js';

type IdParams = { Params: { id: string } };
type EditFormState = NonNullable<ManagementContext['editForm']>;

function formBody(request: FastifyRequest): Record<string, unknown> {
  const body = request.body;
  return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
}

function renderEventList(events: EventRecord[]) {
  if (events.length === 0) {
    return html`<p data-testid="no-events">Você ainda não tem eventos.</p>`;
  }
  return html`<table data-testid="event-list">
    <thead><tr><th>Evento</th><th>Data</th><th>Local</th><th>Preço</th><th>Status</th></tr></thead>
    <tbody>
      ${events.map(
        (e) => html`<tr data-testid="event-row" data-event-id="${e.id}">
          <td><a href="/org/events/${e.id}">${e.name}</a></td>
          <td>${formatDateTimeBR(e.startsAt)}</td>
          <td>${e.venue}</td>
          <td>${formatBRL(e.priceCents)}</td>
          <td><span data-testid="event-row-status">${EVENT_STATUS_LABEL[e.status]}</span></td>
        </tr>`,
      )}
    </tbody>
  </table>`;
}

const EMPTY_FORM: EventFormValues = { name: '', startsAt: '', venue: '', capacity: '', price: '' };

function newEventForm(values: EventFormValues = EMPTY_FORM, errors: EventFieldErrors = {}) {
  return html`<p><a href="/org">← Meus eventos</a></p>
    <h1>Novo evento</h1>
    <form method="post" action="/org/events" data-testid="new-event-form">
      ${renderEventFields(values, errors, 'new')}
      <p><button type="submit">Criar evento</button></p>
    </form>`;
}

export default async function eventsRoutes(app: FastifyInstance): Promise<void> {
  const guarded = { preHandler: requireOrganizer };

  app.get('/org', guarded, async (request, reply) => {
    const events = await listEventsByOrganizer(app.pool, request.user!.id);
    return sendPage(reply, {
      title: 'Meus eventos',
      user: request.user,
      body: html`<h1>Meus eventos</h1>
        <p><a href="/org/events/new" data-testid="new-event-link">Criar evento</a></p>
        ${renderEventList(events)}`,
    });
  });

  app.get('/org/events/new', guarded, async (request, reply) =>
    sendPage(reply, { title: 'Novo evento', user: request.user, body: newEventForm() }),
  );

  app.post('/org/events', guarded, async (request, reply) => {
    const result = validateEventInput(formBody(request));
    if (!result.ok) {
      return sendPage(reply, {
        title: 'Novo evento',
        user: request.user,
        status: 422,
        body: newEventForm(result.values, result.errors),
      });
    }
    const event = await createEvent(app.pool, request.user!.id, result.value);
    return reply.redirect(`/org/events/${event.id}`, 303);
  });

  app.get<IdParams>('/org/events/:id', guarded, async (request, reply) => {
    const organizer = request.user!;
    const event = await getEventForOrganizer(app.pool, request.params.id, organizer.id);
    if (!event) return sendEventNotFound(request, reply);
    return sendManagementPage(reply, { event, organizer, request });
  });

  app.post<IdParams>('/org/events/:id', guarded, async (request, reply) => {
    const organizer = request.user!;
    const event = await getEventForOrganizer(app.pool, request.params.id, organizer.id);
    if (!event) return sendEventNotFound(request, reply);

    // Erro de regra/validação: re-renderiza a página de gestão com o flash (e o formulário digitado).
    const errorPage = (current: EventRecord, status: number, flash: ManagementFlash, editForm?: EditFormState) =>
      sendManagementPage(reply, { event: current, organizer, request, flash, editForm }, status);

    if (event.status === 'cancelled') {
      return errorPage(event, 409, { kind: 'error', message: EVENT_MESSAGES.cancelledNotEditable });
    }
    const body = formBody(request);
    const validation = validateEventInput(body);
    if (!validation.ok) {
      const messages = Object.values(validation.errors).join(' · ');
      return errorPage(event, 422, { kind: 'error', message: messages }, {
        values: validation.values,
        errors: validation.errors,
      });
    }

    const result = await editEvent(app.pool, organizer.id, event.id, validation.value);
    if (result.ok) return reply.redirect(`/org/events/${event.id}`, 303);
    switch (result.error) {
      case 'not_found':
        return sendEventNotFound(request, reply);
      case 'cancelled':
        return errorPage(result.event, 409, { kind: 'error', message: EVENT_MESSAGES.cancelledNotEditable });
      case 'capacity_below_occupied':
        return errorPage(
          result.event,
          422,
          { kind: 'error', message: EVENT_MESSAGES.capacityBelowOccupied(result.occupied) },
          { values: eventFormValues(body), errors: {} },
        );
    }
  });

  app.post<IdParams>('/org/events/:id/publish', guarded, async (request, reply) => {
    const organizer = request.user!;
    const result = await publishEvent(app.pool, organizer.id, request.params.id);
    if (result.ok) return reply.redirect(`/org/events/${result.event.id}`, 303);
    if (result.error === 'not_found') return sendEventNotFound(request, reply);
    return sendManagementPage(
      reply,
      { event: result.event, organizer, request, flash: { kind: 'error', message: EVENT_MESSAGES.onlyDraftPublishable } },
      409,
    );
  });
}
