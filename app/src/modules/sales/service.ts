/**
 * Serviço de vendas (F04, P4.2/P4.4/P4.6): compra atômica de um ingresso e consultas de ingressos.
 *
 * Consumidores: vitrine (F04, canal `storefront`), API de parceiros (F05, canal `partner`), check-in/painel (F06),
 * cancelamento (F07). Toda mudança de status de ingresso serializa no lock da linha do evento (arquitetura §4).
 */
import type { Pool, PoolClient, Queryable } from '../../db/pool.js';
import { withTx } from '../../db/tx.js';
import { newId } from '../../lib/ids.js';
import { lockEvent } from '../events/repo.js';
import { countOccupied } from '../events/seats.js';
import { isValidCardNumber, last4 } from './cards.js';
import { generateTicketCode } from './codes.js';
import type { PaymentGateway } from './gateway.js';

export type TicketStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';
export type TicketChannel = 'storefront' | 'partner';

/** Rótulos de interface (arquitetura §8). Na API vale o próprio valor (`pending`, …). */
export const TICKET_STATUS_LABEL: Record<TicketStatus, string> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};

/** Mensagens exatas da vitrine (arquitetura §8, brief R07). */
export const SALES_MESSAGES = {
  soldOut: 'Ingressos esgotados',
  invalidCard: 'Número do cartão inválido',
  eventNotFound: 'Evento não encontrado',
} as const;

export interface Ticket {
  id: string;
  eventId: string;
  code: string;
  status: TicketStatus;
  /** Preço vigente no momento da compra (R03/R12). */
  priceCents: number;
  channel: TicketChannel;
  buyerUserId: string | null;
  buyerEmail: string;
  cardLast4: string;
  checkedInAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserTicket extends Ticket {
  eventName: string;
  eventStartsAt: Date;
}

interface TicketRow {
  id: string;
  event_id: string;
  code: string;
  status: TicketStatus;
  price_cents: number;
  channel: TicketChannel;
  buyer_user_id: string | null;
  buyer_email: string;
  card_last4: string;
  checked_in_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id,
    eventId: row.event_id,
    code: row.code,
    status: row.status,
    priceCents: row.price_cents,
    channel: row.channel,
    buyerUserId: row.buyer_user_id,
    buyerEmail: row.buyer_email,
    cardLast4: row.card_last4,
    checkedInAt: row.checked_in_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface SalesDeps {
  pool: Pool;
  gateway: PaymentGateway;
  /** Gerador de código (padrão `generateTicketCode`); injetável para testar o retry de colisão. */
  generateCode?: () => string;
}

export interface PurchaseInput {
  eventId: string;
  channel: TicketChannel;
  /** Participante logado (vitrine); ausente nas compras da API de parceiros. */
  buyerUserId?: string | null;
  buyerEmail: string;
  cardNumber: string;
}

export type PurchaseError = 'invalid_card' | 'event_not_available' | 'sold_out';
export type PurchaseResult = { ok: true; ticket: Ticket } | { ok: false; error: PurchaseError };

/** Tentativas de gerar um código livre antes de desistir (colisão é ~impossível: 32^8 ≈ 10^12). */
export const CODE_ATTEMPTS = 5;

const UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION;
}

/** INSERT do ingresso `pending` com código novo; colisão de unique → `ROLLBACK TO SAVEPOINT` e tenta outro. */
async function insertPendingTicket(
  tx: PoolClient,
  input: PurchaseInput,
  priceCents: number,
  generateCode: () => string,
): Promise<Ticket> {
  for (let attempt = 1; ; attempt++) {
    await tx.query('SAVEPOINT ticket_insert');
    try {
      const { rows } = await tx.query<TicketRow>(
        `INSERT INTO tickets (id, event_id, code, status, price_cents, channel, buyer_user_id, buyer_email, card_last4)
         VALUES ($1, $2, $3, 'pending', $4, $5, $6, $7, $8)
         RETURNING *`,
        [
          newId('tkt', 10),
          input.eventId,
          generateCode(),
          priceCents,
          input.channel,
          input.buyerUserId ?? null,
          input.buyerEmail.trim(),
          last4(input.cardNumber),
        ],
      );
      await tx.query('RELEASE SAVEPOINT ticket_insert');
      return toTicket(rows[0]!);
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= CODE_ATTEMPTS) throw err;
      await tx.query('ROLLBACK TO SAVEPOINT ticket_insert');
    }
  }
}

/**
 * Compra de 1 ingresso (R05–R07, R09). Ordem:
 *   1. cartão sem 16 dígitos → `invalid_card` (nada é criado, nem transação é aberta);
 *   2. `withTx`: `lockEvent` (SELECT … FOR UPDATE) — compras do mesmo evento passam aqui uma de cada vez;
 *   3. evento inexistente ou `status !== 'published'` → `event_not_available`;
 *   4. ocupadas (pending + confirmed) ≥ lotação → `sold_out` — contado **depois** do lock, então nunca passa da lotação;
 *   5. INSERT do ingresso `pending` com o preço vigente do evento e código único;
 *   6. o gateway simulado decide o desfecho e o atraso → INSERT em `payment_attempts` com `respond_at`;
 *   7. COMMIT. A resposta volta na hora: o gateway é aplicado depois pelo worker (R06).
 */
export async function purchaseTicket(deps: SalesDeps, input: PurchaseInput): Promise<PurchaseResult> {
  if (!isValidCardNumber(input.cardNumber)) return { ok: false, error: 'invalid_card' };
  const generateCode = deps.generateCode ?? generateTicketCode;

  return withTx(deps.pool, async (tx) => {
    const event = await lockEvent(tx, input.eventId);
    if (!event || event.status !== 'published') return { ok: false, error: 'event_not_available' } as const;

    const occupied = await countOccupied(tx, event.id);
    if (occupied >= event.capacity) return { ok: false, error: 'sold_out' } as const;

    const ticket = await insertPendingTicket(tx, input, event.priceCents, generateCode);

    const { outcome, delayMs } = deps.gateway.authorize(input.cardNumber);
    // clock_timestamp() (e não now(), que é o início da transação): o atraso conta a partir de agora,
    // mesmo que a transação tenha esperado o lock do evento.
    await tx.query(
      `INSERT INTO payment_attempts (ticket_id, outcome, respond_at)
       VALUES ($1, $2, clock_timestamp() + $3::double precision * interval '1 millisecond')`,
      [ticket.id, outcome, delayMs],
    );
    return { ok: true, ticket } as const;
  });
}

/** Ingresso por id, de qualquer canal (F05 `GET /api/partner/tickets/:id`). Inexistente → `null`. */
export async function getTicketById(db: Queryable, id: string): Promise<Ticket | null> {
  const { rows } = await db.query<TicketRow>('SELECT * FROM tickets WHERE id = $1', [id]);
  return rows[0] ? toTicket(rows[0]) : null;
}

/** Ingressos comprados pelo participante na vitrine, mais recente primeiro, com nome e data do evento. */
export async function listTicketsByUser(db: Queryable, userId: string): Promise<UserTicket[]> {
  const { rows } = await db.query<TicketRow & { event_name: string; event_starts_at: Date }>(
    `SELECT t.*, e.name AS event_name, e.starts_at AS event_starts_at
       FROM tickets t JOIN events e ON e.id = t.event_id
      WHERE t.buyer_user_id = $1
      ORDER BY t.created_at DESC, t.id DESC`,
    [userId],
  );
  return rows.map((row) => ({ ...toTicket(row), eventName: row.event_name, eventStartsAt: row.event_starts_at }));
}
