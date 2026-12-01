/**
 * Cancelamento de evento (F07, P7.2, regras R05/R11; arquitetura §4).
 *
 * Uma única transação, serializada no lock da linha do evento (o mesmo de compra, gateway, edição e check-in):
 *
 *   BEGIN; lockEvent;
 *   inexistente ou de outro organizador → `not_found` (R13);
 *   status ≠ 'published' → `invalid_status` (rascunho não cancela; cancelado de novo também não — irreversível);
 *   UPDATE events SET status = 'cancelled', cancelled_at = now();
 *   UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END
 *    WHERE event_id = $1 AND status IN ('pending', 'confirmed');
 *   COMMIT.
 *
 * As transições acontecem na própria requisição (≪ 10 s de R11). Resposta do gateway que chegue depois não muda nada:
 * o worker (F04) só altera ingresso `pending`, também sob `lockEvent`. Ingresso confirmado com check-in vira `refunded`
 * e mantém `checked_in_at`.
 */
import type { Pool } from '../../db/pool.js';
import { withTx } from '../../db/tx.js';
import { lockEvent, setStatus, type EventRecord } from '../events/repo.js';

/** Mensagens exatas (spec F07 §5). */
export const CANCELLATION_MESSAGES = {
  onlyPublishedCancellable: 'Só eventos publicados podem ser cancelados',
  irreversible: 'O cancelamento é irreversível',
} as const;

export type CancelEventResult =
  | { ok: true; event: EventRecord; refunded: number; cancelled: number }
  | { ok: false; error: 'not_found' }
  | { ok: false; error: 'invalid_status'; event: EventRecord };

export async function cancelEvent(pool: Pool, organizerId: string, eventId: string): Promise<CancelEventResult> {
  return withTx(pool, async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!event || event.organizerId !== organizerId) return { ok: false, error: 'not_found' } as const;
    if (event.status !== 'published') return { ok: false, error: 'invalid_status', event } as const;

    const cancelled = await setStatus(tx, eventId, 'cancelled');
    const { rows } = await tx.query<{ refunded: number; cancelled: number }>(
      `WITH changed AS (
         UPDATE tickets
            SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END,
                updated_at = now()
          WHERE event_id = $1 AND status IN ('pending', 'confirmed')
          RETURNING status
       )
       SELECT count(*) FILTER (WHERE status = 'refunded')::int  AS refunded,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled
         FROM changed`,
      [eventId],
    );
    return { ok: true, event: cancelled!, refunded: rows[0]!.refunded, cancelled: rows[0]!.cancelled } as const;
  });
}
