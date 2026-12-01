import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toInputValue } from '../src/lib/dates.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { createTestApp, getTestPool, insertTicket, loginAs, postForm, resetDb, SEED, signupAs, userIdByEmail } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const FUT = toInputValue(new Date(Date.now() + 30 * DAY));
const PASSWORD = 'catraca123';
const SOLD_OUT = '<p data-testid="sold-out">Ingressos esgotados</p>';
const silent = { error: () => {} };

let app: FastifyInstance;
let a: string; // organizadora A
let p: string; // participante da seed
let q: string; // participante novo

beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
  a = await loginAs(app, SEED.organizerA.email, PASSWORD);
  p = await loginAs(app, SEED.participant.email, PASSWORD);
  q = await signupAs(app, { name: 'Quésia', email: 'q@teste.dev' });
});

const get = (url: string, cookie?: string) => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
const buy = (eventId: string, cardNumber: string, cookie?: string) =>
  postForm(app, `/events/${eventId}/purchase`, { cardNumber }, cookie);
const settle = () => processDueAttempts(getTestPool(), new Date(Date.now() + 120_000), silent);

/** Cria (e publica, por padrão) um evento como A pelas rotas de F03. */
async function createEvent(fields: Record<string, string> = {}, publish = true): Promise<string> {
  const res = await postForm(
    app,
    '/org/events',
    { name: 'Jazz no Porão', startsAt: FUT, venue: 'Porão', capacity: '2', price: '100,00', ...fields },
    a,
  );
  expect(res.statusCode).toBe(303);
  const id = res.headers.location!.toString().replace('/org/events/', '');
  if (publish) expect((await postForm(app, `/org/events/${id}/publish`, {}, a)).statusCode).toBe(303);
  return id;
}

async function tickets(eventId?: string) {
  const { rows } = await getTestPool().query(
    `SELECT id, code, status, price_cents, buyer_user_id FROM tickets ${eventId ? 'WHERE event_id = $1' : ''} ORDER BY created_at`,
    eventId ? [eventId] : [],
  );
  return rows;
}

/** Linhas de "Meus ingressos": [{ event, status, code, id }]. */
function ticketRows(body: string) {
  const rows = body.split('data-testid="ticket-row"').slice(1);
  return rows.map((row) => ({
    event: /data-testid="ticket-event">([^<]*)</.exec(row)?.[1],
    status: /data-testid="ticket-status">([^<]*)</.exec(row)?.[1],
    code: /data-testid="ticket-code">([^<]*)</.exec(row)?.[1],
    id: /data-testid="ticket-id">([^<]*)</.exec(row)?.[1],
  }));
}

describe('vitrine GET / (R02, F04-AC01, CF-06)', () => {
  it('sem eventos: "Nenhum evento à venda"', async () => {
    const res = await get('/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1>Vitrine</h1>');
    expect(res.body).toContain('Nenhum evento à venda');
  });

  it('lista só publicados, com nome, data, local, preço e link; rascunho e cancelado ficam fora', async () => {
    const draft = await createEvent({ name: 'Rascunho Secreto' }, false);
    const pub = await createEvent({ name: 'Jazz no Porão', price: '100,00', venue: 'Porão' });
    const cancelled = await createEvent({ name: 'Cancelado Show' });
    await getTestPool().query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [cancelled]);

    for (const cookie of [undefined, p, a]) {
      const res = await get('/', cookie);
      expect(res.statusCode).toBe(200);
      expect(res.body.match(/data-testid="event-card"/g)).toHaveLength(1);
      expect(res.body).toContain(`data-event-id="${pub}"`);
      expect(res.body).toContain(`<a href="/events/${pub}" data-testid="event-card-link">Jazz no Porão</a>`);
      const [date, time] = FUT.split('T');
      const [y, m, d] = date!.split('-');
      expect(res.body).toContain(`${d}/${m}/${y} ${time}`);
      expect(res.body).toContain('Porão');
      expect(res.body).toContain('R$ 100,00');
      expect(res.body).not.toContain('Rascunho Secreto');
      expect(res.body).not.toContain(draft);
      expect(res.body).not.toContain('Cancelado Show');
    }
  });
});

describe('página do evento GET /events/:id', () => {
  it('rascunho, cancelado e inexistente → 404 "Evento não encontrado" sem dados (C-F04-01)', async () => {
    const draft = await createEvent({ name: 'Rascunho Secreto' }, false);
    const cancelled = await createEvent({ name: 'Cancelado Show' });
    await getTestPool().query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [cancelled]);
    for (const id of [draft, cancelled, 'evt_naoexiste']) {
      for (const cookie of [undefined, q, a]) {
        const res = await get(`/events/${id}`, cookie);
        expect(res.statusCode).toBe(404);
        expect(res.body).toContain('Evento não encontrado');
        expect(res.body).not.toContain('Rascunho Secreto');
        expect(res.body).not.toContain('Cancelado Show');
      }
    }
  });

  it('visitante: dados do evento e link "Entre para comprar", sem formulário (C-F04-02, CF-05)', async () => {
    const id = await createEvent();
    const res = await get(`/events/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Jazz no Porão');
    expect(res.body).toContain('data-testid="event-price">R$ 100,00<');
    expect(res.body).toContain('data-testid="event-available">2<');
    expect(res.body).toContain('<a href="/login" data-testid="login-to-buy">Entre para comprar</a>');
    expect(res.body).not.toContain('<form method="post" action="/events/');
    expect(res.body).not.toContain('cardNumber');
  });

  it('participante: formulário POST /events/:id/purchase com cardNumber e botão "Comprar"', async () => {
    const id = await createEvent();
    const res = await get(`/events/${id}`, q);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(`<form method="post" action="/events/${id}/purchase" data-testid="purchase-form">`);
    expect(res.body).toContain('name="cardNumber"');
    expect(res.body).toContain('<button type="submit">Comprar</button>');
    expect(res.body).not.toContain('Entre para comprar');
  });

  it('organizador: nem formulário nem link de login', async () => {
    const id = await createEvent();
    const res = await get(`/events/${id}`, a);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('cardNumber');
    expect(res.body).not.toContain('Entre para comprar');
  });
});

describe('compra POST /events/:id/purchase', () => {
  it('visitante → 303 /login e nenhum ingresso (C-F04-03, CF-05)', async () => {
    const id = await createEvent();
    const res = await buy(id, '4000000000000001');
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/login');
    expect(await tickets()).toHaveLength(0);
  });

  it('organizador → 403 "Acesso restrito a participantes" e nenhum ingresso', async () => {
    const id = await createEvent();
    const res = await buy(id, '4000000000000001', a);
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('Acesso restrito a participantes');
    expect(await tickets()).toHaveLength(0);
  });

  it('participante 0001: 303 → /me/tickets na hora; pendente com código; depois confirmado (C-F04-04/05, F04-AC02)', async () => {
    const id = await createEvent();
    const started = Date.now();
    const res = await buy(id, '4000000000000001', q);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/me/tickets');

    const [t] = await tickets(id);
    expect(t).toMatchObject({ status: 'pending', price_cents: 10000, buyer_user_id: await userIdByEmail('q@teste.dev') });

    const before = await get('/me/tickets', q);
    expect(before.statusCode).toBe(200);
    expect(before.body).toContain('<h1>Meus ingressos</h1>');
    const rows = ticketRows(before.body);
    expect(rows).toEqual([{ event: 'Jazz no Porão', status: 'pendente', code: t.code, id: t.id }]);
    expect(rows[0]!.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);

    await settle();
    expect(ticketRows((await get('/me/tickets', q)).body)[0]!.status).toBe('confirmado');
  });

  it('"Meus ingressos" mostra só os ingressos do participante da sessão (C-F04-06, CF-05)', async () => {
    const id = await createEvent({ capacity: '5' });
    await buy(id, '4000000000000001', q);
    await buy(id, '4000000000000003', p);
    const [tq, tp] = await tickets(id);
    const qRows = ticketRows((await get('/me/tickets', q)).body);
    const pRows = ticketRows((await get('/me/tickets', p)).body);
    expect(qRows.map((r) => r.id)).toEqual([tq.id]);
    expect(pRows.map((r) => r.id)).toEqual([tp.id]);
    expect((await get('/me/tickets', p)).body).not.toContain(tq.code);
  });

  it('sem vaga (pendente ocupa): página mostra "Ingressos esgotados" e POST → 409 com a mensagem (C-F04-07, F04-AC04)', async () => {
    const id = await createEvent({ capacity: '1' });
    expect((await buy(id, '4000000000000003', q)).statusCode).toBe(303);

    const page = await get(`/events/${id}`, p);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain(SOLD_OUT);
    expect(page.body).not.toContain('purchase-form');

    const res = await buy(id, '4000000000000001', p);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain(SOLD_OUT);
    expect(res.body).not.toContain('purchase-form');
    expect(await tickets(id)).toHaveLength(1);

    // visitante também vê "Ingressos esgotados" no lugar do link
    const visitor = await get(`/events/${id}`);
    expect(visitor.body).toContain(SOLD_OUT);
    expect(visitor.body).not.toContain('Entre para comprar');
  });

  it('recusa libera a vaga: esgotado → recusado → formulário volta (C-F04-09, F04-AC03)', async () => {
    const id = await createEvent({ capacity: '1' });
    await buy(id, '4000000000000002', q);
    expect((await get(`/events/${id}`, q)).body).toContain(SOLD_OUT);
    await settle();
    expect(ticketRows((await get('/me/tickets', q)).body)[0]!.status).toBe('recusado');
    const page = await get(`/events/${id}`, q);
    expect(page.body).not.toContain(SOLD_OUT);
    expect(page.body).toContain('purchase-form');
    expect(page.body).toContain('data-testid="event-available">1<');
  });

  it('cartão inválido → 422 "Número do cartão inválido" sem ingresso; final 9 → criado e recusado (C-F04-10)', async () => {
    const id = await createEvent();
    for (const card of ['123', '', '4000 0000 0000 0001', '40000000000000011']) {
      const res = await buy(id, card, q);
      expect(res.statusCode).toBe(422);
      expect(res.body).toContain('Número do cartão inválido');
      expect(res.body).toContain('purchase-form');
    }
    const noField = await postForm(app, `/events/${id}/purchase`, {}, q);
    expect(noField.statusCode).toBe(422);
    expect(await tickets()).toHaveLength(0);

    expect((await buy(id, '4000000000000009', q)).statusCode).toBe(303);
    await settle();
    expect(ticketRows((await get('/me/tickets', q)).body)[0]!.status).toBe('recusado');
  });

  it('evento rascunho, cancelado ou inexistente → 404 e nada criado (CF-06)', async () => {
    const draft = await createEvent({}, false);
    const cancelled = await createEvent();
    await getTestPool().query(`UPDATE events SET status = 'cancelled' WHERE id = $1`, [cancelled]);
    for (const id of [draft, cancelled, 'evt_naoexiste']) {
      const res = await buy(id, '4000000000000001', q);
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('Evento não encontrado');
    }
    expect(await tickets()).toHaveLength(0);
  });

  it('depois de publicado o rascunho vende (CF-06)', async () => {
    const id = await createEvent({}, false);
    expect((await buy(id, '4000000000000001', q)).statusCode).toBe(404);
    await postForm(app, `/org/events/${id}/publish`, {}, a);
    expect((await buy(id, '4000000000000001', q)).statusCode).toBe(303);
  });
});

describe('GET /me/tickets', () => {
  it('visitante → 303 /login; organizador → 403', async () => {
    const v = await get('/me/tickets');
    expect(v.statusCode).toBe(303);
    expect(v.headers.location).toBe('/login');
    const o = await get('/me/tickets', a);
    expect(o.statusCode).toBe(403);
    expect(o.body).toContain('Acesso restrito a participantes');
  });

  it('sem ingressos: mensagem', async () => {
    const res = await get('/me/tickets', q);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Você ainda não tem ingressos.');
  });

  it('rótulo de cada status (pendente, confirmado, recusado, cancelado, estornado), mais recente primeiro', async () => {
    const id = await createEvent({ capacity: '10' });
    const userId = await userIdByEmail('q@teste.dev');
    const statuses = ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'] as const;
    for (const status of statuses) {
      await insertTicket({ eventId: id, status, buyerUserId: userId });
      await new Promise((r) => setTimeout(r, 5));
    }
    const rows = ticketRows((await get('/me/tickets', q)).body);
    expect(rows.map((r) => r.status)).toEqual(['estornado', 'cancelado', 'recusado', 'confirmado', 'pendente']);
    expect(rows.every((r) => r.event === 'Jazz no Porão')).toBe(true);
  });
});

describe('integração com eventos do organizador (F03 ↔ F04)', () => {
  it('preço novo só para compras novas (C-F04-11, CF-07)', async () => {
    const id = await createEvent({ capacity: '3', price: '100,00' });
    await buy(id, '4000000000000001', q);
    const edit = await postForm(
      app,
      `/org/events/${id}`,
      { name: 'Jazz no Porão', startsAt: FUT, venue: 'Porão', capacity: '3', price: '150,00' },
      a,
    );
    expect(edit.statusCode).toBe(303);
    expect((await get(`/events/${id}`)).body).toContain('data-testid="event-price">R$ 150,00<');
    await buy(id, '4000000000000001', p);
    expect((await tickets(id)).map((t) => t.price_cents)).toEqual([10000, 15000]);
  });

  it('ingressos da vitrine contam nas ocupadas de F03: lotação 1 rejeitada, 3 aceita e reabre a venda (C-F04-12, CF-08)', async () => {
    const id = await createEvent({ capacity: '2' });
    await buy(id, '4000000000000001', q);
    await buy(id, '4000000000000003', p);
    expect((await get(`/events/${id}`, p)).body).toContain(SOLD_OUT);

    const fields = { name: 'Jazz no Porão', startsAt: FUT, venue: 'Porão', price: '100,00' };
    const down = await postForm(app, `/org/events/${id}`, { ...fields, capacity: '1' }, a);
    expect(down.statusCode).toBe(422);
    expect(down.body).toContain('A lotação não pode ser menor que as vagas ocupadas (2)');

    const up = await postForm(app, `/org/events/${id}`, { ...fields, capacity: '3' }, a);
    expect(up.statusCode).toBe(303);
    const page = await get(`/events/${id}`, p);
    expect(page.body).not.toContain(SOLD_OUT);
    expect(page.body).toContain('purchase-form');
    expect((await buy(id, '4000000000000001', p)).statusCode).toBe(303);
    expect((await buy(id, '4000000000000001', p)).statusCode).toBe(409);
  });
});
