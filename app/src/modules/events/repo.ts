/**
 * Repositório de eventos (F03, P3.4). Toda função recebe `db`: o pool ou o cliente de uma transação.
 *
 * Consumidores: F04 (`findPublicEvents`, `getPublicEvent`, `lockEvent`), F05 (`findPublicEvents`),
 * F06/F07 (`getEventForOrganizer`, `lockEvent`).
 */
import type { PoolClient, Queryable } from '../../db/pool.js';
import { newId } from '../../lib/ids.js';

export type EventStatus = 'draft' | 'published' | 'cancelled';

/** Rótulos de interface do status do evento (spec F03 §2). */
export const EVENT_STATUS_LABEL: Record<EventStatus, string> = {
  draft: 'rascunho',
  published: 'publicado',
  cancelled: 'cancelado',
};

/** Evento como o código o enxerga (colunas de `events` em camelCase; datas como `Date`). */
export interface EventRecord {
  id: string;
  organizerId: string;
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
  status: EventStatus;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  cancelledAt: Date | null;
}

interface EventRow {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: Date;
  venue: string;
  capacity: number;
  price_cents: number;
  status: EventStatus;
  created_at: Date;
  updated_at: Date;
  published_at: Date | null;
  cancelled_at: Date | null;
}

/** Converte uma linha de `events` (snake_case) em `EventRecord`. */
export function toEventRecord(row: EventRow): EventRecord {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    name: row.name,
    startsAt: row.starts_at,
    venue: row.venue,
    capacity: row.capacity,
    priceCents: row.price_cents,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at,
    cancelledAt: row.cancelled_at,
  };
}

/** Campos editáveis de um evento. */
export interface EventData {
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
}

/** Cria um evento em rascunho (`evt_` + 8 base36). */
export async function insertEvent(
  db: Queryable,
  organizerId: string,
  data: EventData,
  id: string = newId('evt', 8),
): Promise<EventRecord> {
  const { rows } = await db.query<EventRow>(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
     RETURNING *`,
    [id, organizerId, data.name, data.startsAt, data.venue, data.capacity, data.priceCents],
  );
  return toEventRecord(rows[0]!);
}

/** Atualiza os campos editáveis. Não toca em `tickets` (preço novo vale só para compras novas, R03). */
export async function updateEvent(db: Queryable, id: string, data: EventData): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>(
    `UPDATE events
        SET name = $2, starts_at = $3, venue = $4, capacity = $5, price_cents = $6, updated_at = now()
      WHERE id = $1
      RETURNING *`,
    [id, data.name, data.startsAt, data.venue, data.capacity, data.priceCents],
  );
  return rows[0] ? toEventRecord(rows[0]) : null;
}

/**
 * Muda o status do evento e carimba `published_at`/`cancelled_at` conforme o novo status.
 * Não valida a transição: quem chama decide (ex.: `publishEvent` só aceita draft → published).
 */
export async function setStatus(db: Queryable, id: string, status: EventStatus): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>(
    `UPDATE events
        SET status = $2::text,
            updated_at = now(),
            published_at = CASE WHEN $2::text = 'published' THEN now() ELSE published_at END,
            cancelled_at = CASE WHEN $2::text = 'cancelled' THEN now() ELSE cancelled_at END
      WHERE id = $1
      RETURNING *`,
    [id, status],
  );
  return rows[0] ? toEventRecord(rows[0]) : null;
}

/** Evento por id, de qualquer organizador e status. */
export async function getEventById(db: Queryable, id: string): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>('SELECT * FROM events WHERE id = $1', [id]);
  return rows[0] ? toEventRecord(rows[0]) : null;
}

/** Evento só se pertencer ao organizador; de outro dono ou inexistente → `null` (R13: responda 404). */
export async function getEventForOrganizer(
  db: Queryable,
  id: string,
  organizerId: string,
): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>('SELECT * FROM events WHERE id = $1 AND organizer_id = $2', [
    id,
    organizerId,
  ]);
  return rows[0] ? toEventRecord(rows[0]) : null;
}

/** Eventos do organizador (todos os status), por data de início. */
export async function listEventsByOrganizer(db: Queryable, organizerId: string): Promise<EventRecord[]> {
  const { rows } = await db.query<EventRow>(
    'SELECT * FROM events WHERE organizer_id = $1 ORDER BY starts_at, created_at, id',
    [organizerId],
  );
  return rows.map(toEventRecord);
}

/** Eventos à venda: só `published` (nunca draft/cancelled), por data de início (R02). */
export async function findPublicEvents(db: Queryable): Promise<EventRecord[]> {
  const { rows } = await db.query<EventRow>(
    `SELECT * FROM events WHERE status = 'published' ORDER BY starts_at, created_at, id`,
  );
  return rows.map(toEventRecord);
}

/** Evento só se estiver `published`; rascunho, cancelado ou inexistente → `null` (R02). */
export async function getPublicEvent(db: Queryable, id: string): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>(`SELECT * FROM events WHERE id = $1 AND status = 'published'`, [id]);
  return rows[0] ? toEventRecord(rows[0]) : null;
}

/**
 * `SELECT * FROM events WHERE id = $1 FOR UPDATE` — lock da linha do evento (arquitetura §4).
 * Use **dentro** de `withTx` antes de qualquer mudança de status de ingresso ou de lotação do evento:
 * serializa compra (F04), resposta do gateway (F04), edição de lotação (F03), check-in (F06) e cancelamento (F07).
 * Retorna o evento já travado (estado atual, após esperar outras transações) ou `null` se não existe.
 */
export async function lockEvent(tx: PoolClient, id: string): Promise<EventRecord | null> {
  const { rows } = await tx.query<EventRow>('SELECT * FROM events WHERE id = $1 FOR UPDATE', [id]);
  return rows[0] ? toEventRecord(rows[0]) : null;
}
