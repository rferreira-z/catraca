/**
 * F07 — cancelamento pela página de gestão (`app.inject`) e integração com F03 (edição/publicação), F04 (vitrine,
 * compra, "Meus ingressos"), F05 (API de parceiros), F06 (check-in e painel). CF-16…CF-21.
 * Gateway em escala 1 (tempos do avaliador); o worker é chamado à mão com um "agora" no futuro.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toInputValue } from '../src/lib/dates.js';
import { getEventById } from '../src/modules/events/repo.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { createTestApp, getTestPool, insertTicket, loginAs, postForm, resetDb, SEED, signupAs } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const FUT = toInputValue(new Date(Date.now() + 30 * DAY));
const PASSWORD = 'catraca123';
const KEY = 'catraca-parceiro-dev-123';
const silent = { error: () => {} };

let app: FastifyInstance;
let a: string; // organizadora A
let b: string; // organizador B
let p: string; // participante da seed
let q: string; // participante novo

beforeAll(async () => {
  app = await createTestApp({ gatewayDelayScale: 1 });
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
  a = await loginAs(app, SEED.organizerA.email, PASSWORD);
  b = await loginAs(app, SEED.organizerB.email, PASSWORD);
  p = await loginAs(app, SEED.participant.email, PASSWORD);
  q = await signupAs(app, { name: 'Quésia', email: 'q@teste.dev' });
});

const get = (url: string, cookie?: string) => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
const cancel = (eventId: string, cookie?: string) => postForm(app, `/org/events/${eventId}/cancel`, {}, cookie);
const checkin = (eventId: string, code: string, cookie = a) =>
  postForm(app, `/org/events/${eventId}/checkin`, { code }, cookie);
const gatewayAfter = (ms: number) => processDueAttempts(getTestPool(), new Date(Date.now() + ms), silent);

const api = {
  events: async () =>
    (await app.inject({ method: 'GET', url: '/api/partner/events', headers: { 'x-api-key': KEY } })).json() as Array<{
      id: string;
      availableSeats: number;
    }>,
  buy: (eventId: string, cardNumber: string, buyerEmail = 'parceiro@example.com') =>
    app.inject({
      method: 'POST',
      url: `/api/partner/events/${eventId}/purchases`,
      headers: { 'x-api-key': KEY, 'content-type': 'application/json' },
      payload: JSON.stringify({ buyerEmail, cardNumber }),
    }),
  ticket: async (ticketId: string) =>
    (await app.inject({ method: 'GET', url: `/api/partner/tickets/${ticketId}`, headers: { 'x-api-key': KEY } })).json(),
};

const EVENT_FIELDS = { name: 'Jazz no Porão', startsAt: FUT, venue: 'Porão', capacity: '5', price: '50,00' };

async function createEvent(cookie: string, fields: Record<string, string> = {}, publish = true): Promise<string> {
  const res = await postForm(app, '/org/events', { ...EVENT_FIELDS, ...fields }, cookie);
  expect(res.statusCode).toBe(303);
  const id = res.headers.location!.toString().replace('/org/events/', '');
  if (publish) expect((await postForm(app, `/org/events/${id}/publish`, {}, cookie)).statusCode).toBe(303);
  return id;
}

async function apiBuy(eventId: string, cardNumber: string): Promise<{ ticketId: string; code: string }> {
  const res = await api.buy(eventId, cardNumber);
  expect(res.statusCode).toBe(202);
  return res.json();
}

function testid(body: string, id: string): string | undefined {
  return new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(body)?.[1];
}

function panel(body: string): Record<string, string> {
  return Object.fromEntries([...body.matchAll(/data-testid="panel-([a-z]+)">([^<]*)</g)].map((m) => [m[1], m[2]]));
}

function sections(body: string): string[] {
  return [...body.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]!);
}

describe('seção de cancelamento na página de gestão (P7.3)', () => {
  it('publicado: aviso de irreversibilidade e botão "Cancelar evento", entre publicação e check-in', async () => {
    const e = await createEvent(a);
    const res = await get(`/org/events/${e}`, a);
    expect(res.statusCode).toBe(200);
    expect(sections(res.body)).toEqual(['details', 'edit', 'cancel', 'checkin', 'panel']);
    expect(res.body).toContain(`action="/org/events/${e}/cancel"`);
    expect(res.body).toContain('>Cancelar evento</button>');
    expect(testid(res.body, 'cancel-warning')).toBe('O cancelamento é irreversível');
    expect(res.body).not.toContain('data-testid="event-cancelled"');
  });

  it('rascunho: sem seção de cancelamento (só publicação)', async () => {
    const e = await createEvent(a, {}, false);
    const res = await get(`/org/events/${e}`, a);
    expect(sections(res.body)).toEqual(['details', 'edit', 'publish', 'checkin', 'panel']);
    expect(res.body).not.toContain('Cancelar evento');
  });
});

describe('POST /org/events/:id/cancel (F07-AC01, CF-16)', () => {
  it('publicado → 303 para a gestão; página somente leitura com "Evento cancelado em dd/mm/aaaa HH:MM"', async () => {
    const e = await createEvent(a);
    const res = await cancel(e, a);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/org/events/${e}`);

    const page = await get(`/org/events/${e}`, a);
    expect(page.statusCode).toBe(200);
    expect(testid(page.body, 'event-status')).toBe('cancelado');
    expect(testid(page.body, 'event-cancelled')).toMatch(/^Evento cancelado em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    expect(sections(page.body)).toEqual(['details', 'cancel', 'checkin', 'panel']);
    for (const absent of ['edit-form', 'publish-form', 'cancel-form', 'checkin-form']) {
      expect(page.body).not.toContain(`data-testid="${absent}"`);
    }
    expect(page.body).not.toContain('<form method="post" action="/org/events/' + e + '"');
    const list = await get('/org', a);
    expect(list.body).toMatch(new RegExp(`data-event-id="${e}"[\\s\\S]*?data-testid="event-row-status">cancelado<`));
  });

  it('rascunho → 409 "Só eventos publicados podem ser cancelados" e continua rascunho (C-F07-01)', async () => {
    const e = await createEvent(a, {}, false);
    const res = await cancel(e, a);
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('Só eventos publicados podem ser cancelados');
    expect(testid(res.body, 'event-status')).toBe('rascunho');
    expect((await getEventById(getTestPool(), e))!.status).toBe('draft');
  });

  it('cancelado: cancelar, editar e publicar de novo → 409; dados inalterados (C-F07-05)', async () => {
    const e = await createEvent(a);
    expect((await cancel(e, a)).statusCode).toBe(303);
    const before = (await getEventById(getTestPool(), e))!;

    const again = await cancel(e, a);
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain('Só eventos publicados podem ser cancelados');

    const edit = await postForm(app, `/org/events/${e}`, { ...EVENT_FIELDS, name: 'Novo nome', capacity: '50' }, a);
    expect(edit.statusCode).toBe(409);
    expect(edit.body).toContain('Evento cancelado não pode ser editado');
    expect(edit.body).not.toContain('data-testid="edit-form"');

    const publish = await postForm(app, `/org/events/${e}/publish`, {}, a);
    expect(publish.statusCode).toBe(409);
    expect(publish.body).not.toContain('data-testid="publish-form"');

    expect(await getEventById(getTestPool(), e)).toEqual(before);
  });

  it('isolamento (R13, C-F07-10): B → 404 sem dados; visitante → /login; participante → 403; nada muda', async () => {
    const e = await createEvent(a, { name: 'Segredo da A' });
    const t = await insertTicket({ eventId: e, status: 'confirmed' });

    const other = await cancel(e, b);
    expect(other.statusCode).toBe(404);
    expect(other.body).toContain('Evento não encontrado');
    expect(other.body).not.toContain('Segredo da A');
    expect(other.body).not.toContain('panel-');

    expect((await cancel('evt_naoexis', a)).statusCode).toBe(404);

    const visitor = await cancel(e);
    expect(visitor.statusCode).toBe(303);
    expect(visitor.headers.location).toBe('/login');
    for (const cookie of [p, q]) {
      const res = await cancel(e, cookie);
      expect(res.statusCode).toBe(403);
      expect(res.body).toContain('Acesso restrito a organizadores');
    }

    expect((await getEventById(getTestPool(), e))!.status).toBe('published');
    const { rows } = await getTestPool().query('SELECT status FROM tickets WHERE id = $1', [t.id]);
    expect(rows[0].status).toBe('confirmed');
  });
});

describe('integração com vitrine e "Meus ingressos" (CF-17, C-F07-09)', () => {
  it('cancelado sai da vitrine, /events/:id → 404, compra pela vitrine → 404, rótulos estornado/cancelado', async () => {
    const e = await createEvent(a, { name: 'Show Cancelável' });
    expect((await get('/')).body).toContain(`data-event-id="${e}"`);
    expect((await postForm(app, `/events/${e}/purchase`, { cardNumber: '4000000000000001' }, q)).statusCode).toBe(303);
    await gatewayAfter(6_000);
    expect((await postForm(app, `/events/${e}/purchase`, { cardNumber: '4000000000000003' }, q)).statusCode).toBe(303);

    expect((await cancel(e, a)).statusCode).toBe(303);

    for (const cookie of [undefined, q, a]) {
      const home = await get('/', cookie);
      expect(home.body).not.toContain(`data-event-id="${e}"`);
      expect(home.body).not.toContain('Show Cancelável');
      const page = await get(`/events/${e}`, cookie);
      expect(page.statusCode).toBe(404);
      expect(page.body).not.toContain('Show Cancelável');
    }
    const buy = await postForm(app, `/events/${e}/purchase`, { cardNumber: '4000000000000001' }, q);
    expect(buy.statusCode).toBe(404);
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM tickets WHERE event_id = $1', [e]);
    expect(rows[0].n).toBe(2);

    const mine = await get('/me/tickets', q);
    const labels = [...mine.body.matchAll(/data-testid="ticket-status">([^<]*)</g)].map((m) => m[1]).sort();
    expect(labels).toEqual(['cancelado', 'estornado']);
  });
});

describe('integração com a API de parceiros (CF-19)', () => {
  it('cancelado sai da listagem, compra → 404 event_not_available, consulta mostra refunded/cancelled', async () => {
    const e = await createEvent(a);
    const keep = await createEvent(a, { name: 'Continua' });
    const confirmed = await apiBuy(e, '4000000000000001');
    await gatewayAfter(6_000);
    const pending = await apiBuy(e, '4000000000000004');
    expect((await api.events()).map((x) => x.id).sort()).toEqual([e, keep].sort());

    expect((await cancel(e, a)).statusCode).toBe(303);

    expect((await api.events()).map((x) => x.id)).toEqual([keep]);
    const buy = await api.buy(e, '4000000000000001');
    expect(buy.statusCode).toBe(404);
    expect(buy.json()).toEqual({ error: 'event_not_available' });
    expect(await api.ticket(confirmed.ticketId)).toMatchObject({ status: 'refunded', eventId: e, checkedIn: false });
    expect(await api.ticket(pending.ticketId)).toMatchObject({ status: 'cancelled' });
    await gatewayAfter(60_000);
    expect(await api.ticket(pending.ticketId)).toMatchObject({ status: 'cancelled' });
  });
});

describe('fluxo do avaliador, passos 12–14 (C-F07-02…08, CF-18, CF-20, CF-21)', () => {
  it('E3 com compras pela API: cancelamento, resposta tardia, check-in e painel', async () => {
    // passo 12: E3 (lotação 5, R$ 50,00); T5 com 0003 e logo depois T6 com 0001
    const e3 = await createEvent(a, { name: 'E3 Workshop', capacity: '5', price: '50,00' });
    const t5 = await apiBuy(e3, '4000000000000003');
    const t6 = await apiBuy(e3, '4000000000000001');
    await gatewayAfter(6_000); // T6 confirmado (≤ 5 s); T5 ainda pendente (< 30 s)
    expect(await api.ticket(t6.ticketId)).toMatchObject({ status: 'confirmed' });
    expect(await api.ticket(t5.ticketId)).toMatchObject({ status: 'pending' });
    expect(panel((await get(`/org/events/${e3}`, a)).body)).toEqual({
      confirmed: '1',
      pending: '1',
      checkins: '0',
      available: '3',
      revenue: 'R$ 50,00',
      refunded: '0',
    });

    const res = await cancel(e3, a);
    expect(res.statusCode).toBe(303);

    // passo 13
    expect((await get('/')).body).not.toContain(`data-event-id="${e3}"`);
    expect((await api.events()).map((x) => x.id)).not.toContain(e3);
    const buy = await api.buy(e3, '4000000000000001');
    expect(buy.statusCode).toBe(404);
    expect(buy.json()).toEqual({ error: 'event_not_available' });
    expect(await api.ticket(t6.ticketId)).toMatchObject({ status: 'refunded' });
    expect(await api.ticket(t5.ticketId)).toMatchObject({ status: 'cancelled' });
    const page = await get(`/org/events/${e3}`, a);
    expect(page.body).not.toContain('data-testid="edit-form"');
    expect(testid(page.body, 'event-status')).toBe('cancelado');

    // passo 14: passados 45 s da compra de T5, T5 continua cancelled
    await gatewayAfter(45_000);
    expect(await api.ticket(t5.ticketId)).toMatchObject({ status: 'cancelled' });
    const c6 = await checkin(e3, t6.code);
    expect(c6.statusCode).toBe(200);
    expect(testid(c6.body, 'checkin-result')).toBe('Evento cancelado');
    expect(panel((await get(`/org/events/${e3}`, a)).body)).toEqual({
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 0,00',
      refunded: '1',
    });
  });

  it('compras da vitrine e da API juntas, com check-in feito: estornados contam as duas, receita zera', async () => {
    const e = await createEvent(a, { capacity: '4', price: '30,00' });
    const web = await postForm(app, `/events/${e}/purchase`, { cardNumber: '4000000000000001' }, q);
    expect(web.statusCode).toBe(303);
    const partner = await apiBuy(e, '4000000000000001');
    await gatewayAfter(6_000);
    expect(testid((await checkin(e, partner.code)).body, 'checkin-result')).toBe('Entrada liberada');
    expect(panel((await get(`/org/events/${e}`, a)).body)).toMatchObject({
      confirmed: '2',
      checkins: '1',
      available: '2',
      revenue: 'R$ 60,00',
    });

    expect((await cancel(e, a)).statusCode).toBe(303);
    expect(await api.ticket(partner.ticketId)).toMatchObject({ status: 'refunded', checkedIn: true });
    expect(panel((await get(`/org/events/${e}`, a)).body)).toEqual({
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 0,00',
      refunded: '2',
    });
    expect(testid((await checkin(e, partner.code)).body, 'checkin-result')).toBe('Evento cancelado');
  });
});
