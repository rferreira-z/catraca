/**
 * API de parceiros (F05): chave (401), listagem (R02/R05), compra (202, R06), ordem dos erros
 * (422 → 404 → 409, R07), consulta de ingresso de qualquer canal e respostas sempre JSON.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toInputValue } from '../src/lib/dates.js';
import { setStatus } from '../src/modules/events/repo.js';
import { isValidApiKey, parsePurchaseBody } from '../src/modules/partner/routes.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { createTestApp, getTestPool, insertTicket, loginAs, postForm, resetDb, SEED, signupAs } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const FUT = toInputValue(new Date(Date.now() + 30 * DAY));
const PASSWORD = 'catraca123';
const KEY = 'catraca-parceiro-dev-123';
const H = { 'x-api-key': KEY };
const JSON_H = { ...H, 'content-type': 'application/json' };
const VALID = { buyerEmail: 't2@example.com', cardNumber: '4000000000000004' };
const silent = { error: () => {} };

let app: FastifyInstance;
let a: string; // organizadora A (cookie)

beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
  a = await loginAs(app, SEED.organizerA.email, PASSWORD);
});

const api = {
  events: (headers: Record<string, string> = H) => app.inject({ method: 'GET', url: '/api/partner/events', headers }),
  buy: (eventId: string, body: unknown = VALID, headers: Record<string, string> = JSON_H) =>
    app.inject({
      method: 'POST',
      url: `/api/partner/events/${eventId}/purchases`,
      headers,
      payload: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  ticket: (ticketId: string, headers: Record<string, string> = H) =>
    app.inject({ method: 'GET', url: `/api/partner/tickets/${ticketId}`, headers }),
};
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

function expectJson(res: { headers: Record<string, unknown> }) {
  expect(String(res.headers['content-type'])).toBe('application/json; charset=utf-8');
}

describe('chave de parceiro (P5.4, F05-AC01)', () => {
  const calls = (headers: Record<string, string>) => [
    api.events(headers),
    api.buy('evt_qualquer', VALID, { ...headers, 'content-type': 'application/json' }),
    api.ticket('tkt_qualquer', headers),
  ];

  it('sem header: as 3 rotas respondem 401 {"error":"unauthorized"}', async () => {
    for (const res of await Promise.all(calls({}))) {
      expect(res.statusCode).toBe(401);
      expect(res.body).toBe('{"error":"unauthorized"}');
      expectJson(res);
    }
  });

  it('com chave errada (inclusive prefixo da certa, vazia e maior): 401 nas 3 rotas', async () => {
    for (const wrong of ['errada', KEY.slice(0, -1), `${KEY}x`, KEY.toUpperCase(), ' ']) {
      for (const res of await Promise.all(calls({ 'x-api-key': wrong }))) {
        expect(res.statusCode).toBe(401);
        expect(res.body).toBe('{"error":"unauthorized"}');
      }
    }
  });

  it('401 vem antes do corpo: JSON inválido sem chave → 401, não 422/400', async () => {
    const res = await api.buy('evt_x', '{nao json', { 'content-type': 'application/json' });
    expect(res.statusCode).toBe(401);
    expect(res.body).toBe('{"error":"unauthorized"}');
  });

  it('a chave padrão (sem configuração extra) autentica; outra chave configurada troca a válida', async () => {
    expect((await api.events()).statusCode).toBe(200);
    const other = await createTestApp({ partnerApiKey: 'outra-chave' });
    try {
      const bad = await other.inject({ method: 'GET', url: '/api/partner/events', headers: H });
      expect(bad.statusCode).toBe(401);
      const ok = await other.inject({ method: 'GET', url: '/api/partner/events', headers: { 'x-api-key': 'outra-chave' } });
      expect(ok.statusCode).toBe(200);
    } finally {
      await other.close();
    }
  });

  it('rota desconhecida sob o prefixo: sem chave 401; com chave 404 JSON', async () => {
    const noKey = await app.inject({ method: 'GET', url: '/api/partner/nada' });
    expect(noKey.statusCode).toBe(401);
    const res = await app.inject({ method: 'GET', url: '/api/partner/nada', headers: H });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
    expectJson(res);
  });

  it('isValidApiKey: só a string idêntica', () => {
    expect(isValidApiKey(KEY, KEY)).toBe(true);
    expect(isValidApiKey(undefined, KEY)).toBe(false);
    expect(isValidApiKey([KEY, KEY], KEY)).toBe(false);
    expect(isValidApiKey('', KEY)).toBe(false);
    expect(isValidApiKey(`${KEY} `, KEY)).toBe(false);
  });
});

describe('GET /api/partner/events (P5.1, F05-AC02)', () => {
  it('lista vazia → 200 []', async () => {
    const res = await api.events();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([]);
    expectJson(res);
  });

  it('rascunho fora; publicado dentro com todos os campos do contrato; cancelado fora', async () => {
    const draft = await createEvent({ name: 'Rascunho' }, false);
    expect((await api.events()).json()).toEqual([]);

    await postForm(app, `/org/events/${draft}/publish`, {}, a);
    const list = (await api.events()).json();
    expect(list).toEqual([
      {
        id: draft,
        name: 'Rascunho',
        startsAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/),
        priceCents: 10000,
        availableSeats: 2,
      },
    ]);
    expect(Object.keys(list[0]).sort()).toEqual(['availableSeats', 'id', 'name', 'priceCents', 'startsAt']);
    expect(list[0].startsAt.slice(0, 16)).toBe(FUT);
    expect(new Date(list[0].startsAt).getTime()).toBe(new Date(`${FUT}:00-03:00`).getTime());

    await setStatus(getTestPool(), draft, 'cancelled');
    expect((await api.events()).json()).toEqual([]);
  });

  it('availableSeats segue R05: pendentes e confirmados ocupam; recusado/cancelado/estornado não', async () => {
    const e = await createEvent({ capacity: '6', price: '25,50' });
    for (const status of ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'] as const) {
      await insertTicket({ eventId: e, status });
    }
    const [item] = (await api.events()).json();
    expect(item).toMatchObject({ id: e, priceCents: 2550, availableSeats: 4 });
    expect(Number.isInteger(item.priceCents)).toBe(true);
  });

  it('priceCents é o preço vigente depois da edição (CF-10)', async () => {
    const e = await createEvent();
    const edit = await postForm(
      app,
      `/org/events/${e}`,
      { name: 'Jazz no Porão', startsAt: FUT, venue: 'Porão', capacity: '3', price: '150,00' },
      a,
    );
    expect(edit.statusCode).toBe(303);
    expect((await api.events()).json()).toEqual([expect.objectContaining({ id: e, priceCents: 15000, availableSeats: 3 })]);
  });
});

describe('POST /api/partner/events/:eventId/purchases (P5.2, F05-AC03/AC04)', () => {
  it('compra válida → 202 {ticketId, code, status:"pending"} e ocupa vaga; ingresso partner sem conta', async () => {
    const e = await createEvent();
    const res = await api.buy(e);
    expect(res.statusCode).toBe(202);
    expectJson(res);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['code', 'status', 'ticketId']);
    expect(body).toEqual({ ticketId: expect.stringMatching(/^tkt_/), code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/), status: 'pending' });

    const { rows } = await getTestPool().query(
      'SELECT event_id, status, channel, buyer_user_id, buyer_email, card_last4, price_cents FROM tickets WHERE id = $1',
      [body.ticketId],
    );
    expect(rows[0]).toEqual({
      event_id: e,
      status: 'pending',
      channel: 'partner',
      buyer_user_id: null,
      buyer_email: 't2@example.com',
      card_last4: '0004',
      price_cents: 10000,
    });
    expect((await api.events()).json()[0].availableSeats).toBe(1);
  });

  it('campos extras no corpo são ignorados', async () => {
    const e = await createEvent();
    const res = await api.buy(e, { ...VALID, quantity: 3, eventId: 'outro' });
    expect(res.statusCode).toBe(202);
  });

  it('corpo inválido → 422 {"error":"invalid_request"} (antes de olhar o evento)', async () => {
    const e = await createEvent();
    const bad: unknown[] = [
      { buyerEmail: 'x', cardNumber: '4000000000000001' }, // e-mail mal formado
      { buyerEmail: 'a@b.com', cardNumber: '123' }, // cartão sem 16 dígitos
      { buyerEmail: 'a@b.com', cardNumber: '40000000000000011' },
      { buyerEmail: 'a@b.com', cardNumber: '4000 0000 0000 0001' },
      { buyerEmail: 'a@b.com', cardNumber: 4000000000000001 }, // não-string
      { buyerEmail: ['a@b.com'], cardNumber: '4000000000000001' },
      { cardNumber: '4000000000000001' }, // sem buyerEmail
      { buyerEmail: 'a@b.com' }, // sem cardNumber
      {},
      [],
      null,
      'texto',
      42,
      '{nao json', // JSON malformado
      '', // corpo vazio
    ];
    for (const eventId of [e, 'evt_naoexiste']) {
      for (const body of bad) {
        const res = await api.buy(eventId, body);
        expect({ body, status: res.statusCode, json: res.body }).toEqual({
          body,
          status: 422,
          json: '{"error":"invalid_request"}',
        });
        expectJson(res);
      }
    }
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM tickets');
    expect(rows[0].n).toBe(0);
  });

  it('JSON inválido com qualquer content-type (ou sem content-type) → 422, nunca 400/415 do Fastify', async () => {
    const e = await createEvent();
    for (const ct of ['application/json', 'text/plain', 'application/x-www-form-urlencoded', 'application/xml']) {
      const res = await api.buy(e, 'buyerEmail=a@b.com&cardNumber=4000000000000001', { ...H, 'content-type': ct });
      expect({ ct, status: res.statusCode, body: res.body }).toEqual({ ct, status: 422, body: '{"error":"invalid_request"}' });
    }
    const noCt = await app.inject({ method: 'POST', url: `/api/partner/events/${e}/purchases`, headers: H, payload: '{x' });
    expect(noCt.statusCode).toBe(422);
    expect(noCt.json()).toEqual({ error: 'invalid_request' });
    const noBody = await app.inject({ method: 'POST', url: `/api/partner/events/${e}/purchases`, headers: H });
    expect(noBody.statusCode).toBe(422);
    expect(noBody.json()).toEqual({ error: 'invalid_request' });
    // corpo acima do limite do Fastify (413) também é corpo inválido
    const huge = await api.buy(e, { ...VALID, pad: 'x'.repeat(2 * 1024 * 1024) });
    expect(huge.statusCode).toBe(422);
    expect(huge.json()).toEqual({ error: 'invalid_request' });
  });

  it('corpo JSON válido é aceito com charset no content-type', async () => {
    const e = await createEvent();
    const res = await api.buy(e, VALID, { ...H, 'content-type': 'application/json; charset=utf-8' });
    expect(res.statusCode).toBe(202);
  });

  it('evento inexistente, rascunho ou cancelado (corpo válido) → 404 {"error":"event_not_available"}', async () => {
    const draft = await createEvent({}, false);
    const cancelled = await createEvent();
    await setStatus(getTestPool(), cancelled, 'cancelled');
    for (const id of ['evt_naoexiste', draft, cancelled]) {
      const res = await api.buy(id);
      expect(res.statusCode).toBe(404);
      expect(res.body).toBe('{"error":"event_not_available"}');
    }
  });

  it('sem vaga → 409 {"error":"sold_out"}; recusa libera a vaga (CF-11)', async () => {
    const e = await createEvent(); // lotação 2
    const t2 = (await api.buy(e)).json(); // ...0004 (recusa)
    expect((await api.buy(e, { buyerEmail: 'x@example.com', cardNumber: '4000000000000003' })).statusCode).toBe(202);
    expect((await api.events()).json()[0].availableSeats).toBe(0);

    const full = await api.buy(e, { buyerEmail: 'y@example.com', cardNumber: '4000000000000001' });
    expect(full.statusCode).toBe(409);
    expect(full.body).toBe('{"error":"sold_out"}');
    // vitrine mostra "Ingressos esgotados" quando a API esgota
    const page = await app.inject({ method: 'GET', url: `/events/${e}` });
    expect(page.body).toContain('Ingressos esgotados');

    await settle();
    expect((await api.ticket(t2.ticketId)).json()).toMatchObject({ status: 'declined', checkedIn: false });
    expect((await api.events()).json()[0].availableSeats).toBe(1);
  });

  it('ordem: corpo inválido em evento esgotado → 422; corpo válido em evento esgotado → 409', async () => {
    const e = await createEvent({ capacity: '1' });
    expect((await api.buy(e)).statusCode).toBe(202);
    expect((await api.buy(e, { buyerEmail: 'a@b.com', cardNumber: '123' })).statusCode).toBe(422);
    expect((await api.buy(e)).statusCode).toBe(409);
  });
});

describe('GET /api/partner/tickets/:ticketId (P5.3, F05-AC05)', () => {
  it('inexistente → 404 {"error":"ticket_not_found"}', async () => {
    const res = await api.ticket('tkt_naoexiste');
    expect(res.statusCode).toBe(404);
    expect(res.body).toBe('{"error":"ticket_not_found"}');
    expectJson(res);
  });

  it('ingresso da API: pending → confirmed (cartão 0001) com o formato exato (CF-11)', async () => {
    const e = await createEvent();
    const t = (await api.buy(e, { buyerEmail: 'a@example.com', cardNumber: '4000000000000001' })).json();
    const before = await api.ticket(t.ticketId);
    expect(before.statusCode).toBe(200);
    expectJson(before);
    expect(before.json()).toEqual({ ticketId: t.ticketId, code: t.code, eventId: e, status: 'pending', checkedIn: false });
    await settle();
    expect((await api.ticket(t.ticketId)).json()).toEqual({
      ticketId: t.ticketId,
      code: t.code,
      eventId: e,
      status: 'confirmed',
      checkedIn: false,
    });
  });

  it('ingresso da vitrine é consultável com o mesmo code e status (CF-12)', async () => {
    const e = await createEvent();
    const q = await signupAs(app, { name: 'Quésia', email: 'q@teste.dev' });
    expect((await postForm(app, `/events/${e}/purchase`, { cardNumber: '4000000000000001' }, q)).statusCode).toBe(303);
    await settle();
    const mine = (await app.inject({ method: 'GET', url: '/me/tickets', headers: { cookie: q } })).body;
    const id = /data-testid="ticket-id">([^<]+)</.exec(mine)![1]!;
    const code = /data-testid="ticket-code">([^<]+)</.exec(mine)![1]!;
    expect(mine).toContain('confirmado');
    expect((await api.ticket(id)).json()).toEqual({ ticketId: id, code, eventId: e, status: 'confirmed', checkedIn: false });
  });

  it('checkedIn reflete checked_in_at; status de qualquer valor é devolvido como está', async () => {
    const e = await createEvent();
    const checked = await insertTicket({ eventId: e, status: 'confirmed', checkedInAt: new Date() });
    expect((await api.ticket(checked.id)).json()).toMatchObject({ status: 'confirmed', checkedIn: true });
    for (const status of ['refunded', 'cancelled', 'declined'] as const) {
      const t = await insertTicket({ eventId: e, status });
      expect((await api.ticket(t.id)).json()).toEqual({ ticketId: t.id, code: t.code, eventId: e, status, checkedIn: false });
    }
  });
});

describe('parsePurchaseBody', () => {
  it('aceita objeto válido (e-mail normalizado) e rejeita o resto', () => {
    expect(parsePurchaseBody({ buyerEmail: ' Ana@Example.com ', cardNumber: '4000000000000001' })).toEqual({
      buyerEmail: 'ana@example.com',
      cardNumber: '4000000000000001',
    });
    expect(parsePurchaseBody(undefined)).toBeNull();
    expect(parsePurchaseBody({ buyerEmail: 'ana@example.com', cardNumber: '400000000000000a' })).toBeNull();
  });
});

describe('o resto do produto não é afetado', () => {
  it('404 fora do prefixo continua a página HTML; a API não aceita sessão no lugar da chave', async () => {
    const page = await app.inject({ method: 'GET', url: '/nada' });
    expect(page.statusCode).toBe(404);
    expect(String(page.headers['content-type'])).toContain('text/html');
    const withCookie = await app.inject({ method: 'GET', url: '/api/partner/events', headers: { cookie: a } });
    expect(withCookie.statusCode).toBe(401);
  });
});

