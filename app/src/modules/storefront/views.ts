/**
 * HTML da vitrine e da área do participante (F04, arquitetura §8). Textos entre aspas na arquitetura são exatos.
 */
import { formatDateTimeBR } from '../../lib/dates.js';
import { html, type PageUser, type SafeHtml } from '../../lib/html.js';
import { formatBRL } from '../../lib/money.js';
import type { EventRecord } from '../events/repo.js';
import type { SeatSummary } from '../events/seats.js';
import { SALES_MESSAGES, TICKET_STATUS_LABEL, type UserTicket } from '../sales/service.js';

export function renderStorefront(events: EventRecord[]): SafeHtml {
  const list =
    events.length === 0
      ? html`<p data-testid="no-events">Nenhum evento à venda</p>`
      : events.map(
          (e) => html`<article class="event-card" data-testid="event-card" data-event-id="${e.id}">
            <h2><a href="/events/${e.id}" data-testid="event-card-link">${e.name}</a></h2>
            <p>
              <span data-testid="event-card-starts-at">${formatDateTimeBR(e.startsAt)}</span> ·
              <span data-testid="event-card-venue">${e.venue}</span> ·
              <span data-testid="event-card-price">${formatBRL(e.priceCents)}</span>
            </p>
          </article>`,
        );
  return html`<h1>Vitrine</h1>${list}`;
}

export interface EventPageOptions {
  event: EventRecord;
  seats: SeatSummary;
  user: PageUser | null;
  /** Mensagem de erro da última tentativa de compra (ex.: cartão inválido). */
  error?: string;
}

function purchaseSection({ event, seats, user }: EventPageOptions): SafeHtml {
  if (seats.available <= 0) return html`<p data-testid="sold-out">${SALES_MESSAGES.soldOut}</p>`;
  if (!user) return html`<p><a href="/login" data-testid="login-to-buy">Entre para comprar</a></p>`;
  if (user.role !== 'participant') return html``;
  return html`<form method="post" action="/events/${event.id}/purchase" data-testid="purchase-form">
    <label for="cardNumber">Número do cartão (16 dígitos)</label>
    <input id="cardNumber" name="cardNumber" inputmode="numeric" autocomplete="cc-number" placeholder="4000000000000001" required>
    <p><button type="submit">Comprar</button></p>
  </form>`;
}

export function renderEventPage(options: EventPageOptions): SafeHtml {
  const { event, seats, error } = options;
  return html`<p><a href="/">← Vitrine</a></p>
    <h1 data-testid="event-name">${event.name}</h1>
    <dl>
      <dt>Data e hora</dt><dd data-testid="event-starts-at">${formatDateTimeBR(event.startsAt)}</dd>
      <dt>Local</dt><dd data-testid="event-venue">${event.venue}</dd>
      <dt>Preço</dt><dd data-testid="event-price">${formatBRL(event.priceCents)}</dd>
      <dt>Vagas disponíveis</dt><dd data-testid="event-available">${seats.available}</dd>
    </dl>
    ${error ? html`<p class="error" data-testid="purchase-error">${error}</p>` : ''}
    <section data-testid="purchase">${purchaseSection(options)}</section>`;
}

export function renderMyTickets(tickets: UserTicket[]): SafeHtml {
  if (tickets.length === 0) {
    return html`<h1>Meus ingressos</h1><p data-testid="no-tickets">Você ainda não tem ingressos.</p>`;
  }
  return html`<h1>Meus ingressos</h1>
    <table data-testid="ticket-list">
      <thead><tr><th>Evento</th><th>Data</th><th>Status</th><th>Código</th><th>Valor</th><th>Ingresso</th></tr></thead>
      <tbody>
        ${tickets.map(
          (t) => html`<tr data-testid="ticket-row" data-ticket-id="${t.id}">
            <td data-testid="ticket-event">${t.eventName}</td>
            <td>${formatDateTimeBR(t.eventStartsAt)}</td>
            <td><span data-testid="ticket-status">${TICKET_STATUS_LABEL[t.status]}</span></td>
            <td><code data-testid="ticket-code">${t.code}</code></td>
            <td>${formatBRL(t.priceCents)}</td>
            <td><code data-testid="ticket-id">${t.id}</code></td>
          </tr>`,
        )}
      </tbody>
    </table>
    <p>Recarregue a página para ver o status atualizado.</p>`;
}

export function renderEventNotFound(): SafeHtml {
  return html`<h1 data-testid="event-not-found">${SALES_MESSAGES.eventNotFound}</h1><p><a href="/">Voltar à vitrine</a></p>`;
}
