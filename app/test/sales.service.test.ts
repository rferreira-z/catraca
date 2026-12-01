import { beforeEach, describe, expect, it } from 'vitest';
import { createEvent, editEvent, publishEvent } from '../src/modules/events/service.js';
import { countOccupied, getSeatSummary } from '../src/modules/events/seats.js';
import { createSimulatedGateway, type PaymentGateway } from '../src/modules/sales/gateway.js';
import {
  CODE_ATTEMPTS,
  getTicketById,
  listTicketsByUser,
  purchaseTicket,
  TICKET_STATUS_LABEL,
  type PurchaseInput,
} from '../src/modules/sales/service.js';
import { processDueAttempts, startGatewayWorker } from '../src/modules/sales/worker.js';
import { getTestPool, insertTicket, resetDb, SEED, userIdByEmail } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const FUTURE = () => new Date(Date.now() + 120_000); // depois de qualquer atraso com escala 0.01
const silent = { error: () => {} };

let orgA: string;
let participant: string;
const gateway = createSimulatedGateway({ delayScale: 0.01 });
const deps = () => ({ pool: getTestPool(), gateway });

async function newEvent({ capacity = 5, priceCents = 10000, publish = true } = {}): Promise<string> {
  const event = await createEvent(getTestPool(), orgA, {
    name: 'Show',
    startsAt: new Date(Date.now() + 30 * DAY),
    venue: 'Bar',
    capacity,
    priceCents,
  });
  if (publish) await publishEvent(getTestPool(), orgA, event.id);
  return event.id;
}

function buy(eventId: string, cardNumber = '4000000000000001', extra: Partial<PurchaseInput> = {}) {
  return purchaseTicket(deps(), {
    eventId,
    channel: 'storefront',
    buyerUserId: participant,
    buyerEmail: SEED.participant.email,
    cardNumber,
    ...extra,
  });
}

async function ticketCount(eventId?: string): Promise<number> {
  const { rows } = eventId
    ? await getTestPool().query('SELECT count(*)::int AS n FROM tickets WHERE event_id = $1', [eventId])
    : await getTestPool().query('SELECT count(*)::int AS n FROM tickets');
  return rows[0].n;
}

async function status(ticketId: string): Promise<string> {
  return (await getTicketById(getTestPool(), ticketId))!.status;
}

beforeEach(async () => {
  await resetDb();
  orgA = await userIdByEmail(SEED.organizerA.email);
  participant = await userIdByEmail(SEED.participant.email);
});

describe('purchaseTicket (R06, R09)', () => {
  it('nasce pending, com preço do evento, código de 8 chars e tentativa de pagamento; responde rápido', async () => {
    const eventId = await newEvent({ priceCents: 12345 });
    const slow = createSimulatedGateway({ delayScale: 1 }); // escala do avaliador: a compra não espera
    const started = Date.now();
    const res = await purchaseTicket(
      { pool: getTestPool(), gateway: slow },
      { eventId, channel: 'storefront', buyerUserId: participant, buyerEmail: 'p@x.dev', cardNumber: '4000000000000003' },
    );
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(1_000);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const t = res.ticket;
    expect(t).toMatchObject({
      eventId,
      status: 'pending',
      priceCents: 12345,
      channel: 'storefront',
      buyerUserId: participant,
      buyerEmail: 'p@x.dev',
      cardLast4: '0003',
      checkedInAt: null,
    });
    expect(t.id).toMatch(/^tkt_[0-9a-z]{10}$/);
    expect(t.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(await getTicketById(getTestPool(), t.id)).toEqual(t);

    const { rows } = await getTestPool().query(
      `SELECT outcome, processed_at, extract(epoch FROM respond_at - clock_timestamp()) AS secs
         FROM payment_attempts WHERE ticket_id = $1`,
      [t.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].outcome).toBe('approved');
    expect(rows[0].processed_at).toBeNull();
    // 0003 com escala 1: resposta entre 30 e 40 s a partir de agora
    expect(Number(rows[0].secs)).toBeGreaterThan(28);
    expect(Number(rows[0].secs)).toBeLessThanOrEqual(40);
  });

  it('canal partner sem usuário', async () => {
    const eventId = await newEvent();
    const res = await purchaseTicket(deps(), {
      eventId,
      channel: 'partner',
      buyerEmail: 'ana@example.com',
      cardNumber: '4000000000000001',
    });
    expect(res.ok && res.ticket).toMatchObject({ channel: 'partner', buyerUserId: null, buyerEmail: 'ana@example.com' });
  });

  it('cartão inválido → invalid_card e nada é criado (F04-AC05)', async () => {
    const eventId = await newEvent();
    for (const card of ['123', '400000000000001', '40000000000000011', 'abcdabcdabcdabcd', '']) {
      expect(await buy(eventId, card)).toEqual({ ok: false, error: 'invalid_card' });
    }
    expect(await ticketCount()).toBe(0);
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM payment_attempts');
    expect(rows[0].n).toBe(0);
  });

  it('cartão inválido vem antes de evento indisponível', async () => {
    expect(await buy('evt_naoexiste', '123')).toEqual({ ok: false, error: 'invalid_card' });
  });

  it('rascunho, cancelado e inexistente → event_not_available (R02)', async () => {
    const draft = await newEvent({ publish: false });
    const cancelled = await newEvent();
    await getTestPool().query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [cancelled]);
    for (const id of [draft, cancelled, 'evt_naoexiste']) {
      expect(await buy(id)).toEqual({ ok: false, error: 'event_not_available' });
    }
    expect(await ticketCount()).toBe(0);
  });

  it('pendentes ocupam vaga: lotação cheia de pendentes → sold_out (R05, R06, R07)', async () => {
    const eventId = await newEvent({ capacity: 2 });
    expect((await buy(eventId, '4000000000000003')).ok).toBe(true);
    expect((await buy(eventId, '4000000000000004')).ok).toBe(true);
    expect(await countOccupied(getTestPool(), eventId)).toBe(2);
    expect(await buy(eventId)).toEqual({ ok: false, error: 'sold_out' });
    expect(await ticketCount(eventId)).toBe(2);
  });

  it('recusados, cancelados e estornados não ocupam vaga', async () => {
    const eventId = await newEvent({ capacity: 1 });
    await insertTicket({ eventId, status: 'declined' });
    await insertTicket({ eventId, status: 'cancelled' });
    await insertTicket({ eventId, status: 'refunded' });
    expect((await buy(eventId)).ok).toBe(true);
  });

  it('preço novo vale só para compras novas (R03, CF-07)', async () => {
    const eventId = await newEvent({ capacity: 3, priceCents: 10000 });
    const first = await buy(eventId);
    await editEvent(getTestPool(), orgA, eventId, {
      name: 'Show',
      startsAt: new Date(Date.now() + 30 * DAY),
      venue: 'Bar',
      capacity: 3,
      priceCents: 15000,
    });
    const second = await buy(eventId);
    expect(first.ok && first.ticket.priceCents).toBe(10000);
    expect(second.ok && second.ticket.priceCents).toBe(15000);
    expect((await getTicketById(getTestPool(), first.ok ? first.ticket.id : ''))!.priceCents).toBe(10000);
  });

  it('colisão de código: tenta outro código (SAVEPOINT) e conclui a compra', async () => {
    const eventId = await newEvent();
    await insertTicket({ eventId, code: 'AAAAAAAA' });
    const codes = ['AAAAAAAA', 'AAAAAAAA', 'BBBBBBBB'];
    const res = await purchaseTicket(
      { ...deps(), generateCode: () => codes.shift()! },
      { eventId, channel: 'partner', buyerEmail: 'x@y.dev', cardNumber: '4000000000000001' },
    );
    expect(res.ok && res.ticket.code).toBe('BBBBBBBB');
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM payment_attempts');
    expect(rows[0].n).toBe(1);
  });

  it(`colisão persistente: desiste após ${CODE_ATTEMPTS} tentativas sem criar nada`, async () => {
    const eventId = await newEvent();
    await insertTicket({ eventId, code: 'AAAAAAAA' });
    let calls = 0;
    await expect(
      purchaseTicket(
        { ...deps(), generateCode: () => (calls++, 'AAAAAAAA') },
        { eventId, channel: 'partner', buyerEmail: 'x@y.dev', cardNumber: '4000000000000001' },
      ),
    ).rejects.toMatchObject({ code: '23505' });
    expect(calls).toBe(CODE_ATTEMPTS);
    expect(await ticketCount(eventId)).toBe(1);
  });

  it('códigos únicos entre muitas compras (R09)', async () => {
    const eventId = await newEvent({ capacity: 200 });
    const results = await Promise.all(Array.from({ length: 200 }, () => buy(eventId)));
    expect(results.every((r) => r.ok)).toBe(true);
    const { rows } = await getTestPool().query(
      'SELECT count(*)::int AS n, count(DISTINCT code)::int AS d FROM tickets WHERE event_id = $1',
      [eventId],
    );
    expect(rows[0]).toEqual({ n: 200, d: 200 });
  });
});

describe('processDueAttempts — resposta do gateway (R08, R11)', () => {
  it('0001 → confirmed; 0002, 0004 e outro final → declined e a vaga é liberada', async () => {
    const eventId = await newEvent({ capacity: 4 });
    const ids: Record<string, string> = {};
    for (const card of ['4000000000000001', '4000000000000002', '4000000000000004', '4000000000000009']) {
      const res = await buy(eventId, card);
      if (!res.ok) throw new Error('compra falhou');
      ids[card.slice(-4)] = res.ticket.id;
    }
    expect(await getSeatSummary(getTestPool(), eventId)).toMatchObject({ occupied: 4, available: 0 });

    const summary = await processDueAttempts(getTestPool(), FUTURE(), silent);
    expect(summary).toEqual({ processed: 4, confirmed: 1, declined: 3, discarded: 0, failed: 0 });
    expect(await status(ids['0001']!)).toBe('confirmed');
    expect(await status(ids['0002']!)).toBe('declined');
    expect(await status(ids['0004']!)).toBe('declined');
    expect(await status(ids['0009']!)).toBe('declined');
    expect(await getSeatSummary(getTestPool(), eventId)).toMatchObject({ occupied: 1, available: 3 });

    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM payment_attempts WHERE processed_at IS NULL');
    expect(rows[0].n).toBe(0);
    // idempotente: nada mais a processar
    expect((await processDueAttempts(getTestPool(), FUTURE(), silent)).processed).toBe(0);
  });

  it('recusa libera a vaga: evento esgotado volta a vender (R05, R08)', async () => {
    const eventId = await newEvent({ capacity: 1 });
    expect((await buy(eventId, '4000000000000002')).ok).toBe(true);
    expect(await buy(eventId)).toEqual({ ok: false, error: 'sold_out' });
    await processDueAttempts(getTestPool(), FUTURE(), silent);
    expect((await buy(eventId)).ok).toBe(true);
  });

  it('resposta ainda não vencida não é aplicada', async () => {
    const eventId = await newEvent();
    const res = await purchaseTicket(
      { pool: getTestPool(), gateway: createSimulatedGateway({ delayScale: 1 }) },
      { eventId, channel: 'partner', buyerEmail: 'x@y.dev', cardNumber: '4000000000000001' },
    );
    if (!res.ok) throw new Error('compra falhou');
    expect((await processDueAttempts(getTestPool(), new Date(), silent)).processed).toBe(0);
    expect(await status(res.ticket.id)).toBe('pending');
    // passados 6 s (relógio simulado), a aprovação é aplicada
    expect((await processDueAttempts(getTestPool(), new Date(Date.now() + 6_000), silent)).confirmed).toBe(1);
    expect(await status(res.ticket.id)).toBe('confirmed');
  });

  it('ingresso que não está mais pending não muda: resposta descartada e marcada processada (R11)', async () => {
    const eventId = await newEvent({ capacity: 3 });
    const a = await buy(eventId, '4000000000000003'); // aprovaria
    const b = await buy(eventId, '4000000000000004'); // recusaria
    if (!a.ok || !b.ok) throw new Error('compra falhou');
    await getTestPool().query(`UPDATE tickets SET status = 'cancelled' WHERE id = ANY($1)`, [[a.ticket.id, b.ticket.id]]);

    const summary = await processDueAttempts(getTestPool(), FUTURE(), silent);
    expect(summary).toMatchObject({ processed: 2, discarded: 2, confirmed: 0, declined: 0 });
    expect(await status(a.ticket.id)).toBe('cancelled');
    expect(await status(b.ticket.id)).toBe('cancelled');
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM payment_attempts WHERE processed_at IS NULL');
    expect(rows[0].n).toBe(0);
  });

  it('dois processadores concorrentes aplicam cada resposta uma vez só', async () => {
    const eventId = await newEvent({ capacity: 20 });
    for (let i = 0; i < 20; i++) await buy(eventId, i % 2 ? '4000000000000001' : '4000000000000002');
    const [s1, s2] = await Promise.all([
      processDueAttempts(getTestPool(), FUTURE(), silent),
      processDueAttempts(getTestPool(), FUTURE(), silent),
    ]);
    expect(s1.processed + s2.processed).toBe(20);
    expect(s1.confirmed + s2.confirmed).toBe(10);
    expect(s1.declined + s2.declined).toBe(10);
  });
});

describe('startGatewayWorker', () => {
  it('aplica as respostas sozinho, no intervalo configurado, e para com stop()', async () => {
    const eventId = await newEvent();
    const ok = await buy(eventId, '4000000000000001'); // escala 0.01 → 20–40 ms
    const no = await buy(eventId, '4000000000000002');
    if (!ok.ok || !no.ok) throw new Error('compra falhou');
    const stop = startGatewayWorker({ pool: getTestPool(), intervalMs: 20, log: silent });
    try {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline && ((await status(ok.ticket.id)) === 'pending' || (await status(no.ticket.id)) === 'pending')) {
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      await stop();
    }
    expect(await status(ok.ticket.id)).toBe('confirmed');
    expect(await status(no.ticket.id)).toBe('declined');
  });

  it('tolera erro (loga e continua) e não roda duas rodadas ao mesmo tempo', async () => {
    let calls = 0;
    let concurrent = 0;
    let maxConcurrent = 0;
    const errors: unknown[] = [];
    const flakyPool = {
      query: async () => {
        calls++;
        concurrent++;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((r) => setTimeout(r, 30)); // rodada mais lenta que o intervalo
        concurrent--;
        if (calls % 2 === 1) throw new Error('banco fora do ar');
        return { rows: [] };
      },
    } as unknown as ReturnType<typeof getTestPool>;
    const stop = startGatewayWorker({ pool: flakyPool, intervalMs: 5, log: { error: (obj) => errors.push(obj) } });
    await new Promise((r) => setTimeout(r, 300));
    await stop();
    const callsAfterStop = calls;
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBeGreaterThanOrEqual(4); // continuou depois dos erros
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(maxConcurrent).toBe(1); // guarda de reentrância
    expect(calls).toBe(callsAfterStop); // stop() para de vez
  });
});

describe('consultas', () => {
  it('getTicketById: inexistente → null', async () => {
    expect(await getTicketById(getTestPool(), 'tkt_naoexiste')).toBeNull();
  });

  it('listTicketsByUser: só do usuário, mais recente primeiro, com o nome do evento', async () => {
    const e1 = await newEvent();
    const e2 = await newEvent();
    await getTestPool().query(`UPDATE events SET name = 'Segundo' WHERE id = $1`, [e2]);
    const first = await buy(e1);
    await new Promise((r) => setTimeout(r, 5));
    const second = await buy(e2);
    await purchaseTicket(deps(), { eventId: e1, channel: 'partner', buyerEmail: SEED.participant.email, cardNumber: '4000000000000001' });
    const other = await userIdByEmail(SEED.organizerB.email);
    await insertTicket({ eventId: e1, buyerUserId: other });

    const list = await listTicketsByUser(getTestPool(), participant);
    expect(list.map((t) => t.id)).toEqual([second.ok && second.ticket.id, first.ok && first.ticket.id]);
    expect(list[0]).toMatchObject({ eventName: 'Segundo', status: 'pending' });
  });

  it('rótulos de status', () => {
    expect(TICKET_STATUS_LABEL).toEqual({
      pending: 'pendente',
      confirmed: 'confirmado',
      declined: 'recusado',
      cancelled: 'cancelado',
      refunded: 'estornado',
    });
  });
});

// Garante que o tipo do gateway injetável continua compatível com o simulado.
const _typecheck: PaymentGateway = gateway;
void _typecheck;
