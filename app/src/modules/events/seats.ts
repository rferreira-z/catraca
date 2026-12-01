/**
 * Vagas de um evento (F03, P3.5, regra R05).
 *
 *   ocupadas    = ingressos `pending` + `confirmed`
 *   disponíveis = evento cancelado ? 0 : max(lotação − ocupadas, 0)
 *
 * Para decidir uma venda sem overbooking (R07), chame dentro de `withTx` depois de `lockEvent`.
 */
import type { Queryable } from '../../db/pool.js';
import { getEventById, type EventRecord } from './repo.js';

/** Status de ingresso que ocupam vaga. */
export const OCCUPYING_STATUSES = ['pending', 'confirmed'] as const;

export interface SeatSummary {
  capacity: number;
  occupied: number;
  available: number;
}

/** Nº de ingressos `pending` + `confirmed` do evento. */
export async function countOccupied(db: Queryable, eventId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
  return rows[0]?.n ?? 0;
}

/** Disponíveis a partir de status, lotação e ocupadas (R05). */
export function availableSeats(event: Pick<EventRecord, 'status' | 'capacity'>, occupied: number): number {
  return event.status === 'cancelled' ? 0 : Math.max(event.capacity - occupied, 0);
}

/**
 * Resumo de vagas. Aceita o evento já carregado (evita uma consulta) ou o id.
 * Lança erro se o id não existir.
 */
export async function getSeatSummary(db: Queryable, eventOrId: EventRecord | string): Promise<SeatSummary> {
  const event = typeof eventOrId === 'string' ? await getEventById(db, eventOrId) : eventOrId;
  if (!event) throw new Error(`getSeatSummary: evento ${String(eventOrId)} não existe`);
  const occupied = await countOccupied(db, event.id);
  return { capacity: event.capacity, occupied, available: availableSeats(event, occupied) };
}
