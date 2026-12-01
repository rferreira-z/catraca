/**
 * Check-in e painel na página de gestão (F06, P6.1/P6.2, R10/R12/R13).
 *
 * - Seção `checkin` (order 60): resultado do último check-in (`data-testid="checkin-result"`) e formulário com o
 *   campo `code` e o botão "Validar"; em evento cancelado, "Evento cancelado" (`data-testid="checkin-cancelled"`)
 *   no lugar do formulário.
 * - Seção `panel` (order 70): Confirmados, Pendentes, Check-ins, Vagas disponíveis, Receita e Estornados.
 * - `POST /org/events/:id/checkin` (`requireOrganizer`): evento de outro organizador ou inexistente → `404` sem
 *   dados; senão aplica `checkIn` e re-renderiza a página de gestão (200) com a mensagem exata de R10.
 */
import type { FastifyInstance } from 'fastify';
import { html } from '../../lib/html.js';
import { formatBRL } from '../../lib/money.js';
import { requireOrganizer } from '../auth/guards.js';
import { registerManagementSection, sendManagementPage, type ManagementContext } from '../events/management.js';
import { getEventForOrganizer } from '../events/repo.js';
import { sendEventNotFound } from '../events/views.js';
import { CHECKIN_MESSAGES, checkIn, getEventDashboard, type EventDashboard } from './service.js';

export const CHECKIN_SECTION_ID = 'checkin';
export const PANEL_SECTION_ID = 'panel';

function renderCheckinSection({ event, flash }: ManagementContext) {
  const last =
    flash?.section === CHECKIN_SECTION_ID
      ? html`<p class="${flash.message === CHECKIN_MESSAGES.ok ? 'flash' : 'error'}" role="status" data-testid="${flash.testid ?? 'checkin-result'}">${flash.message}</p>`
      : '';
  const body =
    event.status === 'cancelled'
      ? html`<p class="error" data-testid="checkin-cancelled">${CHECKIN_MESSAGES.cancelled}</p>`
      : html`<form method="post" action="/org/events/${event.id}/checkin" data-testid="checkin-form">
          <label for="checkin-code">Código do ingresso</label>
          <input id="checkin-code" name="code" autocomplete="off" autocapitalize="characters" required>
          <button type="submit">Validar</button>
        </form>`;
  return html`<h2>Check-in</h2>${last}${body}`;
}

function renderPanelSection({ data }: ManagementContext) {
  const d = data?.[PANEL_SECTION_ID] as EventDashboard | undefined;
  if (!d) return null;
  return html`<h2>Painel</h2>
    <dl data-testid="panel">
      <dt>Confirmados</dt><dd data-testid="panel-confirmed">${d.confirmed}</dd>
      <dt>Pendentes</dt><dd data-testid="panel-pending">${d.pending}</dd>
      <dt>Check-ins</dt><dd data-testid="panel-checkins">${d.checkins}</dd>
      <dt>Vagas disponíveis</dt><dd data-testid="panel-available">${d.available}</dd>
      <dt>Receita</dt><dd data-testid="panel-revenue">${formatBRL(d.revenueCents)}</dd>
      <dt>Estornados</dt><dd data-testid="panel-refunded">${d.refunded}</dd>
    </dl>`;
}

/** Registra as seções de F06 na página de gestão (idempotente: chamado a cada `buildApp`). */
export function registerCheckinSections(): void {
  registerManagementSection({ id: CHECKIN_SECTION_ID, order: 60, render: renderCheckinSection });
  registerManagementSection({
    id: PANEL_SECTION_ID,
    order: 70,
    load: (ctx) => getEventDashboard(ctx.request.server.pool, ctx.event),
    render: renderPanelSection,
  });
}

export default async function checkinRoutes(app: FastifyInstance): Promise<void> {
  registerCheckinSections();

  app.post<{ Params: { id: string }; Body: { code?: unknown } }>(
    '/org/events/:id/checkin',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      const organizer = request.user!;
      const event = await getEventForOrganizer(app.pool, request.params.id, organizer.id);
      if (!event) return sendEventNotFound(request, reply);

      const body = request.body && typeof request.body === 'object' ? request.body : {};
      const { message } = await checkIn(app.pool, event.id, body.code);
      // Estado atual do evento (pode ter mudado entre a leitura acima e o check-in, ex.: cancelamento).
      const current = (await getEventForOrganizer(app.pool, event.id, organizer.id)) ?? event;
      return sendManagementPage(reply, {
        event: current,
        organizer,
        request,
        flash: { kind: 'info', message, testid: 'checkin-result', section: CHECKIN_SECTION_ID },
      });
    },
  );
}
