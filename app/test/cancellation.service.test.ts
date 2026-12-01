/**
 * F07 — serviço `cancelEvent` (R05, R11, R13; arquitetura §4): transições, irreversibilidade, rascunho, isolamento,
 * resposta tardia do gateway (aprovada e recusada) e corrida cancelamento × worker do gateway (20 rodadas).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { cancelEvent } from '../src/modules/cancellation/service.js';
import { getEventById } from '../src/modules/events/repo.js';
import { getSeatSummary } from '../src/modules/events/seats.js';
import { createEvent, editEvent, publishEvent } from '../src/modules/events/service.js';
import { checkIn, getEventDashboard } from '../src/modules/checkin/service.js';
import { createSimulatedGateway, type PaymentGateway } from '../src/modules/sales/gateway.js';
import { getTicketById, purchaseTicket, type TicketChannel } from '../src/modules/sales/service.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { getTestPool, insertTicket, resetDb, SEED, userIdByEmail } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const silent = { error: () => {} };
/** Escala do avaliador: 0001 responde em 2–4 s, 0003/0004 em 30–39 s. */
const realGateway = createSimulatedGateway({ delayScale: 1 });
/** Respostas vencidas na hora (para a corrida com o worker). */
const instantGateway = createSimulatedGateway({ delayScale: 0 });

let orgA: string;
let orgB: string;

beforeEach(async () => {
  await resetDb();
  orgA = await userIdByEmail(SEED.organizerA.email);
  orgB = await userIdByEmail(SEED.organizerB.email);
});

async function newEvent({ capacity = 5, priceCents = 5000, publish = true, organizer = orgA } = {}): Promise<string> {
  const event = await createEvent(getTestPool(), organizer, {
    name: 'Show',
    startsAt: new Date(Date.now() + 30 * DAY),
    venue: 'Bar',
    capacity,
    priceCents,
  });
  if (publish) expect((await publishEvent(getTestPool(), organizer, event.id)).ok).toBe(true);
  return event.id;
}

async function buy(
  eventId: string,
  cardNumber: string,
  gateway: PaymentGateway = realGateway,
  channel: TicketChannel = 'partner',
) {
  const res = await purchaseTicket(
    { pool: getTestPool(), gateway },
    { eventId, channel, buyerEmail: 'comprador@example.com', cardNumber },
  );
  if (!res.ok) throw new Error(`compra falhou: ${res.error}`);
  return res.ticket;
}

const status = async (ticketId: string) => (await getTicketById(getTestPool(), ticketId))!.status;
/** Aplica as respostas do gateway vencidas até `agora + ms`. */
const gatewayAfter = (ms: number) => processDueAttempts(getTestPool(), new Date(Date.now() + ms), silent);

describe('transições (F07-AC02, R11)', () => {
  it('published → cancelled; confirmed → refunded; pending → cancelled; declined fica; tudo na própria chamada', async () => {
    const e = await newEvent();
    const confirmed = await buy(e, '4000000000000001');
    const declined = await buy(e, '4000000000000002');
    await gatewayAfter(6_000);
    const pending = await buy(e, '4000000000000003');
    expect([await status(confirmed.id), await status(declined.id), await status(pending.id)]).toEqual([
      'confirmed',
      'declined',
      'pending',
    ]);

    const started = Date.now();
    const res = await cancelEvent(getTestPool(), orgA, e);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(res).toMatchObject({ ok: true, refunded: 1, cancelled: 1 });
    if (!res.ok) return;
    expect(res.event.status).toBe('cancelled');
    expect(res.event.cancelledAt).toBeInstanceOf(Date);

    const stored = (await getEventById(getTestPool(), e))!;
    expect(stored.status).toBe('cancelled');
    expect(stored.cancelledAt).toBeInstanceOf(Date);
    expect(await status(confirmed.id)).toBe('refunded');
    expect(await status(pending.id)).toBe('cancelled');
    expect(await status(declined.id)).toBe('declined');
  });

  it('ingresso confirmado com check-in vira refunded e mantém checked_in_at', async () => {
    const e = await newEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed', checkedInAt: new Date() });
    await cancelEvent(getTestPool(), orgA, e);
    const after = (await getTicketById(getTestPool(), t.id))!;
    expect(after.status).toBe('refunded');
    expect(after.checkedInAt).toBeInstanceOf(Date);
  });

  it('só os ingressos do evento cancelado mudam', async () => {
    const e = await newEvent();
    const other = await newEvent();
    const mine = await insertTicket({ eventId: e, status: 'confirmed' });
    const theirs = await insertTicket({ eventId: other, status: 'confirmed' });
    const theirsPending = await insertTicket({ eventId: other, status: 'pending' });
    await cancelEvent(getTestPool(), orgA, e);
    expect(await status(mine.id)).toBe('refunded');
    expect(await status(theirs.id)).toBe('confirmed');
    expect(await status(theirsPending.id)).toBe('pending');
    expect((await getEventById(getTestPool(), other))!.status).toBe('published');
  });

  it('vagas disponíveis = 0 em evento cancelado (R05, F07-AC03), mesmo sem ingressos', async () => {
    const e = await newEvent({ capacity: 5 });
    await cancelEvent(getTestPool(), orgA, e);
    expect((await getSeatSummary(getTestPool(), e)).available).toBe(0);
  });
});

describe('irreversibilidade e status inválido (F07-AC01, R11)', () => {
  it('rascunho não cancela: invalid_status e continua rascunho', async () => {
    const e = await newEvent({ publish: false });
    const t = await insertTicket({ eventId: e, status: 'pending' });
    const res = await cancelEvent(getTestPool(), orgA, e);
    expect(res).toMatchObject({ ok: false, error: 'invalid_status' });
    expect((await getEventById(getTestPool(), e))!.status).toBe('draft');
    expect(await status(t.id)).toBe('pending');
  });

  it('cancelar de novo, editar e republicar são rejeitados; dados ficam como estavam', async () => {
    const e = await newEvent();
    expect((await cancelEvent(getTestPool(), orgA, e)).ok).toBe(true);
    const before = (await getEventById(getTestPool(), e))!;

    expect(await cancelEvent(getTestPool(), orgA, e)).toMatchObject({ ok: false, error: 'invalid_status' });
    expect(await publishEvent(getTestPool(), orgA, e)).toMatchObject({ ok: false, error: 'invalid_status' });
    expect(
      await editEvent(getTestPool(), orgA, e, {
        name: 'Outro',
        startsAt: new Date(Date.now() + 40 * DAY),
        venue: 'Outro',
        capacity: 50,
        priceCents: 1,
      }),
    ).toMatchObject({ ok: false, error: 'cancelled' });

    const after = (await getEventById(getTestPool(), e))!;
    expect(after).toEqual(before);
    expect(after.status).toBe('cancelled');
  });

  it('evento cancelado não vende (event_not_available), nem pela vitrine nem pela API', async () => {
    const e = await newEvent();
    await cancelEvent(getTestPool(), orgA, e);
    for (const channel of ['storefront', 'partner'] as const) {
      const res = await purchaseTicket(
        { pool: getTestPool(), gateway: realGateway },
        { eventId: e, channel, buyerEmail: 'x@example.com', cardNumber: '4000000000000001' },
      );
      expect(res).toEqual({ ok: false, error: 'event_not_available' });
    }
  });
});

describe('isolamento (R13)', () => {
  it('outro organizador ou evento inexistente → not_found; nada muda', async () => {
    const e = await newEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    expect(await cancelEvent(getTestPool(), orgB, e)).toEqual({ ok: false, error: 'not_found' });
    expect(await cancelEvent(getTestPool(), orgA, 'evt_naoexis')).toEqual({ ok: false, error: 'not_found' });
    expect((await getEventById(getTestPool(), e))!.status).toBe('published');
    expect(await status(t.id)).toBe('confirmed');
    // rascunho de outro dono também é not_found (não revela que existe)
    const draftB = await newEvent({ publish: false, organizer: orgB });
    expect(await cancelEvent(getTestPool(), orgA, draftB)).toEqual({ ok: false, error: 'not_found' });
  });
});

describe('resposta tardia do gateway (CF-18, R08/R11)', () => {
  it('0003 (aprovado em 30–39 s) cancelado antes da resposta continua cancelled depois dela', async () => {
    const e = await newEvent();
    const t5 = await buy(e, '4000000000000003');
    await gatewayAfter(6_000); // nada vence ainda
    expect(await status(t5.id)).toBe('pending');
    await cancelEvent(getTestPool(), orgA, e);
    expect(await status(t5.id)).toBe('cancelled');

    const summary = await gatewayAfter(45_000);
    expect(summary).toMatchObject({ processed: 1, discarded: 1, confirmed: 0 });
    expect(await status(t5.id)).toBe('cancelled');
    const { rows } = await getTestPool().query('SELECT processed_at FROM payment_attempts WHERE ticket_id = $1', [
      t5.id,
    ]);
    expect(rows[0].processed_at).toBeInstanceOf(Date);
  });

  it('0004 (recusado em 30–39 s) cancelado antes da resposta continua cancelled depois dela', async () => {
    const e = await newEvent();
    const t = await buy(e, '4000000000000004');
    await cancelEvent(getTestPool(), orgA, e);
    expect(await status(t.id)).toBe('cancelled');
    expect(await gatewayAfter(45_000)).toMatchObject({ discarded: 1, declined: 0 });
    expect(await status(t.id)).toBe('cancelled');
  });

  it('gateway aplicado antes do cancelamento: confirmed → refunded e continua refunded', async () => {
    const e = await newEvent();
    const t = await buy(e, '4000000000000001');
    await gatewayAfter(6_000);
    expect(await status(t.id)).toBe('confirmed');
    await cancelEvent(getTestPool(), orgA, e);
    expect(await status(t.id)).toBe('refunded');
    await gatewayAfter(60_000);
    expect(await status(t.id)).toBe('refunded');
  });
});

describe('corrida cancelamento × worker do gateway (R11, arquitetura §4)', () => {
  const CARDS = [
    '4000000000000001',
    '4000000000000002',
    '4000000000000003',
    '4000000000000004',
    '4000000000000001',
    '4000000000000009',
    '4000000000000001',
    '4000000000000003',
  ];

  for (let round = 1; round <= 20; round++) {
    it(`rodada ${round}: nunca sobra pending/confirmed; cada ingresso termina coerente com o desfecho`, async () => {
      const e = await newEvent({ capacity: CARDS.length });
      // Todas as respostas já vencidas: o worker e o cancelamento disputam o lock do evento.
      const tickets = [];
      const half = CARDS.length / 2;
      for (const card of CARDS.slice(0, half)) tickets.push(await buy(e, card, instantGateway));
      // Rodadas pares: metade das respostas já aplicada antes da corrida (ingressos confirmed/declined e pending).
      if (round % 2 === 0) await processDueAttempts(getTestPool(), new Date(Date.now() + 60_000), silent);
      for (const card of CARDS.slice(half)) tickets.push(await buy(e, card, instantGateway));

      const [cancel] = await Promise.all([
        cancelEvent(getTestPool(), orgA, e),
        processDueAttempts(getTestPool(), new Date(Date.now() + 60_000), silent),
        processDueAttempts(getTestPool(), new Date(Date.now() + 60_000), silent),
      ]);
      expect(cancel.ok).toBe(true);
      // Respostas restantes chegam "depois" e não mudam nada.
      await processDueAttempts(getTestPool(), new Date(Date.now() + 60_000), silent);

      const { rows } = await getTestPool().query<{ id: string; status: string; outcome: string; processed: boolean }>(
        `SELECT t.id, t.status, pa.outcome, pa.processed_at IS NOT NULL AS processed
           FROM tickets t JOIN payment_attempts pa ON pa.ticket_id = t.id
          WHERE t.event_id = $1`,
        [e],
      );
      expect(rows).toHaveLength(tickets.length);
      for (const row of rows) {
        expect(row.processed).toBe(true);
        const allowed = row.outcome === 'approved' ? ['refunded', 'cancelled'] : ['declined', 'cancelled'];
        expect(allowed).toContain(row.status);
      }
      expect(rows.filter((r) => r.status === 'pending' || r.status === 'confirmed')).toEqual([]);
      if (cancel.ok) {
        expect(rows.filter((r) => r.status === 'refunded')).toHaveLength(cancel.refunded);
        expect(rows.filter((r) => r.status === 'cancelled')).toHaveLength(cancel.cancelled);
      }
      const dashboard = await getEventDashboard(getTestPool(), e);
      expect(dashboard).toMatchObject({ confirmed: 0, pending: 0, checkins: 0, available: 0, revenueCents: 0 });
    });
  }
});

describe('check-in e painel depois do cancelamento (CF-20, CF-21)', () => {
  it('compras da API e da vitrine: "Evento cancelado" e painel zerado com estornados', async () => {
    const e = await newEvent({ capacity: 5 });
    const apiConfirmed = await buy(e, '4000000000000001', realGateway, 'partner');
    const webConfirmed = await buy(e, '4000000000000001', realGateway, 'storefront');
    const apiPending = await buy(e, '4000000000000003', realGateway, 'partner');
    await gatewayAfter(6_000);
    expect((await checkIn(getTestPool(), e, apiConfirmed.code)).message).toBe('Entrada liberada');
    expect(await getEventDashboard(getTestPool(), e)).toEqual({
      confirmed: 2,
      pending: 1,
      checkins: 1,
      available: 2,
      revenueCents: 10000,
      refunded: 0,
    });

    await cancelEvent(getTestPool(), orgA, e);
    for (const t of [apiConfirmed, webConfirmed, apiPending]) {
      expect((await checkIn(getTestPool(), e, t.code)).message).toBe('Evento cancelado');
    }
    expect((await checkIn(getTestPool(), e, 'ZZZZZZZZ')).message).toBe('Ingresso inválido para este evento');
    expect(await getEventDashboard(getTestPool(), e)).toEqual({
      confirmed: 0,
      pending: 0,
      checkins: 0,
      available: 0,
      revenueCents: 0,
      refunded: 2,
    });
  });
});
