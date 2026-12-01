/**
 * Check-in e painel do evento (F06, P6.3, regras R10 e R12).
 *
 * Consumidores: rotas de F06 (`POST /org/events/:id/checkin`, seções da página de gestão) e F07 (testes de
 * integração do cancelamento: check-in em evento cancelado → "Evento cancelado"; painel com estornados).
 */
import type { Pool, Queryable } from '../../db/pool.js';
import { withTx } from '../../db/tx.js';
import { lockEvent, type EventRecord } from '../events/repo.js';
import { getSeatSummary } from '../events/seats.js';

/** Mensagens exatas de R10, na ordem de precedência (a primeira situação verdadeira vence). */
export const CHECKIN_MESSAGES = {
  invalid: 'Ingresso inválido para este evento',
  cancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  alreadyUsed: 'Ingresso já utilizado',
  ok: 'Entrada liberada',
} as const;

export type CheckInResult = keyof typeof CHECKIN_MESSAGES;

export interface CheckInOutcome {
  result: CheckInResult;
  message: (typeof CHECKIN_MESSAGES)[CheckInResult];
}

function outcome(result: CheckInResult): CheckInOutcome {
  return { result, message: CHECKIN_MESSAGES[result] };
}

/** Código digitado → forma canônica (`" c1ab "` → `"C1AB"`); valor que não é texto vira `""`. */
export function normalizeCode(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toUpperCase() : '';
}

/**
 * Check-in de um código no evento `eventId` (R10). Não verifica o dono do evento: a rota faz isso antes
 * (`getEventForOrganizer`, R13).
 *
 * Em transação, depois de `lockEvent` (serializa com compra, gateway, edição e cancelamento — arquitetura §4):
 *   1. código vazio, inexistente ou de outro evento (ou evento inexistente) → `invalid`;
 *   2. evento cancelado → `cancelled`;
 *   3. ingresso não `confirmed` → `notConfirmed`;
 *   4. `checked_in_at` preenchido → `alreadyUsed`;
 *   5. `checked_in_at = now()` → `ok`.
 * Dois check-ins simultâneos do mesmo código: o segundo espera o lock e vê o primeiro → só um `ok`.
 */
export async function checkIn(pool: Pool, eventId: string, rawCode: unknown): Promise<CheckInOutcome> {
  const code = normalizeCode(rawCode);
  return withTx(pool, async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!event || code === '') return outcome('invalid');

    const { rows } = await tx.query<{ id: string; event_id: string; status: string; checked_in_at: Date | null }>(
      'SELECT id, event_id, status, checked_in_at FROM tickets WHERE code = $1',
      [code],
    );
    const ticket = rows[0];
    if (!ticket || ticket.event_id !== event.id) return outcome('invalid');
    if (event.status === 'cancelled') return outcome('cancelled');
    if (ticket.status !== 'confirmed') return outcome('notConfirmed');
    if (ticket.checked_in_at !== null) return outcome('alreadyUsed');

    const updated = await tx.query(
      'UPDATE tickets SET checked_in_at = now(), updated_at = now() WHERE id = $1 AND checked_in_at IS NULL',
      [ticket.id],
    );
    return outcome(updated.rowCount ? 'ok' : 'alreadyUsed');
  });
}

/** Números do painel (R12). */
export interface EventDashboard {
  /** Ingressos `confirmed`, inclusive os que já passaram pelo check-in. */
  confirmed: number;
  /** Ingressos `pending`. */
  pending: number;
  /** Ingressos `confirmed` com `checked_in_at` preenchido. */
  checkins: number;
  /** Vagas disponíveis conforme R05 (`getSeatSummary`; 0 em evento cancelado). */
  available: number;
  /** Soma de `tickets.price_cents` (preço de cada compra) só dos `confirmed`; nunca soma `refunded`. */
  revenueCents: number;
  /** Ingressos `refunded`. */
  refunded: number;
}

/** Painel do evento (R12). Aceita o evento já carregado (evita uma consulta) ou o id; id inexistente lança erro. */
export async function getEventDashboard(db: Queryable, eventOrId: EventRecord | string): Promise<EventDashboard> {
  const seats = await getSeatSummary(db, eventOrId);
  const eventId = typeof eventOrId === 'string' ? eventOrId : eventOrId.id;
  const { rows } = await db.query<Omit<EventDashboard, 'available'>>(
    `SELECT count(*) FILTER (WHERE status = 'confirmed')::int                              AS confirmed,
            count(*) FILTER (WHERE status = 'pending')::int                                AS pending,
            count(*) FILTER (WHERE status = 'confirmed' AND checked_in_at IS NOT NULL)::int AS checkins,
            COALESCE(sum(price_cents) FILTER (WHERE status = 'confirmed'), 0)::int          AS "revenueCents",
            count(*) FILTER (WHERE status = 'refunded')::int                               AS refunded
       FROM tickets
      WHERE event_id = $1`,
    [eventId],
  );
  const row = rows[0]!;
  return {
    confirmed: row.confirmed,
    pending: row.pending,
    checkins: row.checkins,
    available: seats.available,
    revenueCents: row.revenueCents,
    refunded: row.refunded,
  };
}
