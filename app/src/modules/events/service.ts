/**
 * Ciclo de vida do evento (F03, P3.2): criar (rascunho), editar (R01/R03) e publicar (R02).
 * Edição e publicação rodam em transação com `lockEvent` (arquitetura §4).
 */
import type { Pool } from '../../db/pool.js';
import { withTx } from '../../db/tx.js';
import { insertEvent, lockEvent, setStatus, updateEvent, type EventRecord } from './repo.js';
import { countOccupied } from './seats.js';
import type { EventInput } from './validation.js';

/** Mensagens exatas das regras de ciclo de vida (spec F03 §3). */
export const EVENT_MESSAGES = {
  notFound: 'Evento não encontrado',
  cancelledNotEditable: 'Evento cancelado não pode ser editado',
  onlyDraftPublishable: 'Só eventos em rascunho podem ser publicados',
  capacityBelowOccupied: (occupied: number) =>
    `A lotação não pode ser menor que as vagas ocupadas (${occupied})`,
} as const;

/** Cria o evento em rascunho para o organizador. `input` já validado (`validateEventInput`). */
export async function createEvent(pool: Pool, organizerId: string, input: EventInput): Promise<EventRecord> {
  return insertEvent(pool, organizerId, input);
}

export type EditEventResult =
  | { ok: true; event: EventRecord }
  | { ok: false; error: 'not_found' }
  | { ok: false; error: 'cancelled'; event: EventRecord }
  | { ok: false; error: 'capacity_below_occupied'; occupied: number; event: EventRecord };

/**
 * Edita todos os campos. Em transação: `lockEvent` → dono confere senão `not_found` → cancelado → `cancelled`
 * → `capacity < ocupadas` → `capacity_below_occupied` (R03/R05) → UPDATE. Ingressos existentes mantêm
 * o `price_cents` da compra (R03).
 */
export async function editEvent(
  pool: Pool,
  organizerId: string,
  eventId: string,
  input: EventInput,
): Promise<EditEventResult> {
  return withTx(pool, async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!event || event.organizerId !== organizerId) return { ok: false, error: 'not_found' };
    if (event.status === 'cancelled') return { ok: false, error: 'cancelled', event };
    const occupied = await countOccupied(tx, eventId);
    if (input.capacity < occupied) return { ok: false, error: 'capacity_below_occupied', occupied, event };
    const updated = await updateEvent(tx, eventId, input);
    return { ok: true, event: updated! };
  });
}

export type PublishEventResult =
  | { ok: true; event: EventRecord }
  | { ok: false; error: 'not_found' }
  | { ok: false; error: 'invalid_status'; event: EventRecord };

/** Só `draft → published` (R02). Publicado ou cancelado → `invalid_status`. */
export async function publishEvent(pool: Pool, organizerId: string, eventId: string): Promise<PublishEventResult> {
  return withTx(pool, async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!event || event.organizerId !== organizerId) return { ok: false, error: 'not_found' };
    if (event.status !== 'draft') return { ok: false, error: 'invalid_status', event };
    const published = await setStatus(tx, eventId, 'published');
    return { ok: true, event: published! };
  });
}
