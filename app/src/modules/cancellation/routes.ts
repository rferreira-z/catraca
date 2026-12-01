/**
 * Cancelamento na página de gestão (F07, P7.1/P7.3, R04/R11/R13).
 *
 * - Seção `cancel` (order 40): evento publicado → aviso "O cancelamento é irreversível" e botão "Cancelar evento";
 *   evento cancelado → `data-testid="event-cancelled"` "Evento cancelado em dd/mm/aaaa HH:MM"; rascunho → nada.
 * - `POST /org/events/:id/cancel` (`requireOrganizer`): ok → `303 /org/events/:id`; inexistente ou de outro
 *   organizador → `404` "Evento não encontrado" sem dados; rascunho/cancelado → `409` com a página de gestão e
 *   "Só eventos publicados podem ser cancelados".
 */
import type { FastifyInstance } from 'fastify';
import { formatDateTimeBR } from '../../lib/dates.js';
import { html } from '../../lib/html.js';
import { requireOrganizer } from '../auth/guards.js';
import { registerManagementSection, sendManagementPage, type ManagementContext } from '../events/management.js';
import { sendEventNotFound } from '../events/views.js';
import { CANCELLATION_MESSAGES, cancelEvent } from './service.js';

export const CANCEL_SECTION_ID = 'cancel';

export function renderCancelSection({ event }: ManagementContext) {
  if (event.status === 'cancelled') {
    const when = event.cancelledAt ?? event.updatedAt;
    return html`<h2>Cancelamento</h2>
      <p class="error" data-testid="event-cancelled">Evento cancelado em ${formatDateTimeBR(when)}</p>`;
  }
  if (event.status !== 'published') return null;
  return html`<h2>Cancelamento</h2>
    <p class="error" data-testid="cancel-warning">${CANCELLATION_MESSAGES.irreversible}</p>
    <p>O evento sai da vitrine e da API e não vende mais; não pode ser editado nem republicado. Ingressos confirmados
      passam a estornados e pendentes, a cancelados.</p>
    <form method="post" action="/org/events/${event.id}/cancel" data-testid="cancel-form">
      <button type="submit">Cancelar evento</button>
    </form>`;
}

/** Registra a seção de F07 na página de gestão (idempotente: chamado a cada `buildApp`). */
export function registerCancelSection(): void {
  registerManagementSection({ id: CANCEL_SECTION_ID, order: 40, render: renderCancelSection });
}

export default async function cancellationRoutes(app: FastifyInstance): Promise<void> {
  registerCancelSection();

  app.post<{ Params: { id: string } }>(
    '/org/events/:id/cancel',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const organizer = request.user!;
      const result = await cancelEvent(app.pool, organizer.id, request.params.id);
      if (result.ok) return reply.redirect(`/org/events/${result.event.id}`, 303);
      if (result.error === 'not_found') return sendEventNotFound(request, reply);
      return sendManagementPage(
        reply,
        {
          event: result.event,
          organizer,
          request,
          flash: { kind: 'error', message: CANCELLATION_MESSAGES.onlyPublishedCancellable },
        },
        409,
      );
    },
  );
}
