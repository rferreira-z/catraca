/**
 * Pedaços de HTML compartilhados pelas páginas de eventos (F03): campos do formulário e o 404 de evento.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { toInputValue } from '../../lib/dates.js';
import { html, sendPage, type SafeHtml } from '../../lib/html.js';
import type { EventRecord } from './repo.js';
import type { EventFieldErrors, EventFormValues } from './validation.js';

/** Centavos → valor do campo de preço (`10000` → `100,00`). */
export function priceInputValue(cents: number): string {
  return `${Math.floor(cents / 100)},${(cents % 100).toString().padStart(2, '0')}`;
}

/** Valores do formulário pré-preenchidos com o evento atual. */
export function eventToFormValues(event: EventRecord): EventFormValues {
  return {
    name: event.name,
    startsAt: toInputValue(event.startsAt),
    venue: event.venue,
    capacity: String(event.capacity),
    price: priceInputValue(event.priceCents),
  };
}

function fieldError(message: string | undefined) {
  return message ? html`<p class="error" data-testid="field-error">${message}</p>` : '';
}

/** Campos `name`, `startsAt`, `venue`, `capacity`, `price` (criação e edição). `prefix` deixa os ids únicos. */
export function renderEventFields(values: EventFormValues, errors: EventFieldErrors = {}, prefix = 'event'): SafeHtml {
  return html`
    <label for="${prefix}-name">Nome</label>
    <input id="${prefix}-name" name="name" value="${values.name}" required>
    ${fieldError(errors.name)}
    <label for="${prefix}-startsAt">Data e hora de início</label>
    <input id="${prefix}-startsAt" name="startsAt" type="datetime-local" value="${values.startsAt}" required>
    ${fieldError(errors.startsAt)}
    <label for="${prefix}-venue">Local</label>
    <input id="${prefix}-venue" name="venue" value="${values.venue}" required>
    ${fieldError(errors.venue)}
    <label for="${prefix}-capacity">Lotação</label>
    <input id="${prefix}-capacity" name="capacity" type="number" min="1" step="1" value="${values.capacity}" required>
    ${fieldError(errors.capacity)}
    <label for="${prefix}-price">Preço (R$)</label>
    <input id="${prefix}-price" name="price" inputmode="decimal" placeholder="100,00" value="${values.price}" required>
    ${fieldError(errors.price)}`;
}

/**
 * `404` "Evento não encontrado" sem nenhum dado do evento (R13). Use para evento inexistente **e** de outro
 * organizador — F06/F07 reaproveitam nas suas rotas sob `/org/events/:id/...`.
 */
export function sendEventNotFound(request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return sendPage(reply, {
    title: 'Evento não encontrado',
    status: 404,
    user: request.user,
    body: html`<h1 data-testid="event-not-found">Evento não encontrado</h1>
      <p><a href="/org">Voltar para Meus eventos</a></p>`,
  });
}
