/**
 * F06 — serviços `checkIn` (R10) e `getEventDashboard` (R12), direto contra o Postgres.
 * Estados de F07 (evento cancelado, ingresso `refunded`) são criados por SQL / `insertTicket`.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { CHECKIN_MESSAGES, checkIn, getEventDashboard, normalizeCode } from '../src/modules/checkin/service.js';
import { createEvent, publishEvent } from '../src/modules/events/service.js';
import type { EventInput } from '../src/modules/events/validation.js';
import { getTestPool, insertTicket, resetDb, SEED, userIdByEmail } from './helpers.js';

const DAY = 24 * 3600 * 1000;
let orgA: string;
let orgB: string;

function input(overrides: Partial<EventInput> = {}): EventInput {
  return { name: 'Show', startsAt: new Date(Date.now() + 30 * DAY), venue: 'Bar', capacity: 10, priceCents: 10000, ...overrides };
}

async function publishedEvent(organizerId = orgA, overrides: Partial<EventInput> = {}): Promise<string> {
  const pool = getTestPool();
  const event = await createEvent(pool, organizerId, input(overrides));
  const res = await publishEvent(pool, organizerId, event.id);
  expect(res.ok).toBe(true);
  return event.id;
}

async function cancelViaSql(id: string) {
  await getTestPool().query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
}

async function checkedInAt(ticketId: string): Promise<Date | null> {
  const { rows } = await getTestPool().query('SELECT checked_in_at FROM tickets WHERE id = $1', [ticketId]);
  return rows[0].checked_in_at;
}

const check = (eventId: string, code: unknown) => checkIn(getTestPool(), eventId, code);

beforeEach(async () => {
  await resetDb();
  orgA = await userIdByEmail(SEED.organizerA.email);
  orgB = await userIdByEmail(SEED.organizerB.email);
});

describe('CHECKIN_MESSAGES (textos exatos de R10)', () => {
  it('cinco mensagens, na ordem de precedência', () => {
    expect(Object.entries(CHECKIN_MESSAGES)).toEqual([
      ['invalid', 'Ingresso inválido para este evento'],
      ['cancelled', 'Evento cancelado'],
      ['notConfirmed', 'Ingresso não confirmado'],
      ['alreadyUsed', 'Ingresso já utilizado'],
      ['ok', 'Entrada liberada'],
    ]);
  });

  it('normalizeCode: trim + maiúsculas; não-texto vira vazio', () => {
    expect(normalizeCode('  ab2cd3ef \n')).toBe('AB2CD3EF');
    expect(normalizeCode(undefined)).toBe('');
    expect(normalizeCode(['ABC'])).toBe('');
  });
});

describe('checkIn — cada mensagem de R10 isolada', () => {
  it('confirmado sem check-in → "Entrada liberada" e grava checked_in_at (status continua confirmed)', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    expect(await check(e, t.code)).toEqual({ result: 'ok', message: 'Entrada liberada' });
    expect(await checkedInAt(t.id)).toBeInstanceOf(Date);
    const { rows } = await getTestPool().query('SELECT status FROM tickets WHERE id = $1', [t.id]);
    expect(rows[0].status).toBe('confirmed');
  });

  it('repetir o código → "Ingresso já utilizado" (e checked_in_at não muda)', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    await check(e, t.code);
    const first = await checkedInAt(t.id);
    expect(await check(e, t.code)).toEqual({ result: 'alreadyUsed', message: 'Ingresso já utilizado' });
    expect(await check(e, t.code.toLowerCase())).toEqual({ result: 'alreadyUsed', message: 'Ingresso já utilizado' });
    expect(await checkedInAt(t.id)).toEqual(first);
  });

  it('pendente → "Ingresso não confirmado" (sem gravar check-in)', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'pending' });
    expect(await check(e, t.code)).toEqual({ result: 'notConfirmed', message: 'Ingresso não confirmado' });
    expect(await checkedInAt(t.id)).toBeNull();
  });

  it('recusado → "Ingresso não confirmado"', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'declined' });
    expect((await check(e, t.code)).message).toBe('Ingresso não confirmado');
  });

  it('código inexistente, vazio ou só espaços → "Ingresso inválido para este evento"', async () => {
    const e = await publishedEvent();
    await insertTicket({ eventId: e, status: 'confirmed' });
    for (const code of ['ZZZZZZZZ', '', '   ', undefined, 42]) {
      expect(await check(e, code)).toEqual({ result: 'invalid', message: 'Ingresso inválido para este evento' });
    }
  });

  it('código de outro evento (de outro organizador) → inválido, e o ingresso do outro evento não é tocado', async () => {
    const e1 = await publishedEvent(orgA);
    const e2 = await publishedEvent(orgB);
    const t2 = await insertTicket({ eventId: e2, status: 'confirmed' });
    expect((await check(e1, t2.code)).message).toBe('Ingresso inválido para este evento');
    expect(await checkedInAt(t2.id)).toBeNull();
    // no evento certo, o mesmo código libera
    expect((await check(e2, t2.code)).message).toBe('Entrada liberada');
  });

  it('código de outro evento do mesmo organizador → inválido', async () => {
    const e1 = await publishedEvent(orgA);
    const e2 = await publishedEvent(orgA, { name: 'Outro' });
    const t2 = await insertTicket({ eventId: e2, status: 'confirmed' });
    expect((await check(e1, t2.code)).message).toBe('Ingresso inválido para este evento');
  });

  it('evento inexistente → inválido', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    expect((await check('evt_naoexis', t.code)).result).toBe('invalid');
  });

  it('evento cancelado + ingresso do evento → "Evento cancelado"', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    await cancelViaSql(e);
    expect(await check(e, t.code)).toEqual({ result: 'cancelled', message: 'Evento cancelado' });
    expect(await checkedInAt(t.id)).toBeNull();
  });

  it('normaliza o código digitado: minúsculas e espaços → "Entrada liberada"', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    expect((await check(e, `  ${t.code.toLowerCase()}  `)).message).toBe('Entrada liberada');
  });
});

describe('checkIn — precedências de R10 (primeira situação verdadeira)', () => {
  it('código de outro evento em evento cancelado → inválido (inválido vem antes de cancelado)', async () => {
    const e1 = await publishedEvent();
    const e2 = await publishedEvent(orgB);
    const t2 = await insertTicket({ eventId: e2, status: 'confirmed' });
    await cancelViaSql(e1);
    expect((await check(e1, t2.code)).message).toBe('Ingresso inválido para este evento');
    expect((await check(e1, 'ZZZZZZZZ')).message).toBe('Ingresso inválido para este evento');
  });

  it('pendente / cancelado / estornado em evento cancelado → "Evento cancelado" (cancelado vem antes de não confirmado)', async () => {
    const e = await publishedEvent();
    const pending = await insertTicket({ eventId: e, status: 'pending' });
    const cancelled = await insertTicket({ eventId: e, status: 'cancelled' });
    const refunded = await insertTicket({ eventId: e, status: 'refunded' });
    await cancelViaSql(e);
    for (const t of [pending, cancelled, refunded]) expect((await check(e, t.code)).message).toBe('Evento cancelado');
  });

  it('confirmado já usado em evento cancelado → "Evento cancelado" (cancelado vem antes de já utilizado)', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed', checkedInAt: new Date() });
    const refundedUsed = await insertTicket({ eventId: e, status: 'refunded', checkedInAt: new Date() });
    await cancelViaSql(e);
    expect((await check(e, t.code)).message).toBe('Evento cancelado');
    expect((await check(e, refundedUsed.code)).message).toBe('Evento cancelado');
  });

  it('recusado com check-in gravado → "Ingresso não confirmado" (não confirmado vem antes de já utilizado)', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'declined', checkedInAt: new Date() });
    expect((await check(e, t.code)).message).toBe('Ingresso não confirmado');
  });

  it('confirmado já usado em evento publicado → "Ingresso já utilizado"', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed', checkedInAt: new Date() });
    expect((await check(e, t.code)).message).toBe('Ingresso já utilizado');
  });
});

describe('checkIn — concorrência (lockEvent)', () => {
  it('2 check-ins simultâneos do mesmo código → exatamente 1 "Entrada liberada" e 1 "Ingresso já utilizado" (20 rodadas)', async () => {
    const e = await publishedEvent();
    for (let round = 0; round < 20; round++) {
      const t = await insertTicket({ eventId: e, status: 'confirmed' });
      const results = await Promise.all([check(e, t.code), check(e, ` ${t.code.toLowerCase()} `)]);
      expect(results.map((r) => r.message).sort()).toEqual(['Entrada liberada', 'Ingresso já utilizado']);
    }
  });

  it('8 check-ins simultâneos do mesmo código → só 1 liberado', async () => {
    const e = await publishedEvent();
    const t = await insertTicket({ eventId: e, status: 'confirmed' });
    const results = await Promise.all(Array.from({ length: 8 }, () => check(e, t.code)));
    expect(results.filter((r) => r.result === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r.result === 'alreadyUsed')).toHaveLength(7);
  });
});

describe('getEventDashboard (R12)', () => {
  it('evento sem ingressos: tudo zero e vagas = lotação', async () => {
    const e = await publishedEvent(orgA, { capacity: 7 });
    expect(await getEventDashboard(getTestPool(), e)).toEqual({
      confirmed: 0,
      pending: 0,
      checkins: 0,
      available: 7,
      revenueCents: 0,
      refunded: 0,
    });
  });

  it('mistura de status e preços: confirmados incluem check-in; receita soma só confirmados pelo preço da compra', async () => {
    const e = await publishedEvent(orgA, { capacity: 10, priceCents: 10000 });
    await insertTicket({ eventId: e, status: 'confirmed', priceCents: 10000 });
    await insertTicket({ eventId: e, status: 'confirmed', priceCents: 15000, checkedInAt: new Date() });
    await insertTicket({ eventId: e, status: 'confirmed', priceCents: 12500, checkedInAt: new Date() });
    await insertTicket({ eventId: e, status: 'pending', priceCents: 99900 });
    await insertTicket({ eventId: e, status: 'pending', priceCents: 99900 });
    await insertTicket({ eventId: e, status: 'declined', priceCents: 99900 });
    await insertTicket({ eventId: e, status: 'cancelled', priceCents: 99900 });
    await insertTicket({ eventId: e, status: 'refunded', priceCents: 99900, checkedInAt: new Date() });
    // ingresso de outro evento não entra
    const other = await publishedEvent(orgB);
    await insertTicket({ eventId: other, status: 'confirmed', priceCents: 50000 });

    expect(await getEventDashboard(getTestPool(), e)).toEqual({
      confirmed: 3,
      pending: 2,
      checkins: 2,
      available: 10 - 5,
      revenueCents: 37500,
      refunded: 1,
    });
  });

  it('vagas nunca negativas e acompanham a lotação (R05)', async () => {
    const e = await publishedEvent(orgA, { capacity: 2 });
    await insertTicket({ eventId: e, status: 'confirmed' });
    await insertTicket({ eventId: e, status: 'pending' });
    expect((await getEventDashboard(getTestPool(), e)).available).toBe(0);
    await getTestPool().query('UPDATE events SET capacity = 3 WHERE id = $1', [e]);
    expect((await getEventDashboard(getTestPool(), e)).available).toBe(1);
  });

  it('evento cancelado (estado de F07): vagas 0, estornados contados, receita sem estornados', async () => {
    const e = await publishedEvent(orgA, { capacity: 5 });
    await insertTicket({ eventId: e, status: 'refunded', priceCents: 10000, checkedInAt: new Date() });
    await insertTicket({ eventId: e, status: 'refunded', priceCents: 10000 });
    await insertTicket({ eventId: e, status: 'cancelled' });
    await cancelViaSql(e);
    expect(await getEventDashboard(getTestPool(), e)).toEqual({
      confirmed: 0,
      pending: 0,
      checkins: 0,
      available: 0,
      revenueCents: 0,
      refunded: 2,
    });
  });

  it('aceita o evento já carregado', async () => {
    const pool = getTestPool();
    const event = await createEvent(pool, orgA, input({ capacity: 4 }));
    await insertTicket({ eventId: event.id, status: 'confirmed', priceCents: 2000 });
    const d = await getEventDashboard(pool, event);
    expect(d).toMatchObject({ confirmed: 1, available: 3, revenueCents: 2000 });
  });
});
