/**
 * F06 — check-in e painel pela página de gestão (`app.inject`), com compras reais da vitrine (F04).
 * Gateway em escala 1 (tempos do avaliador) e worker chamado à mão com um "agora" no futuro:
 * `+6 s` resolve os cartões rápidos (0001/0002) e deixa 0003/0004 pendentes; `+60 s` resolve tudo.
 * Estados de F07 (evento cancelado, ingresso estornado) são criados por SQL.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toInputValue } from '../src/lib/dates.js';
import { html } from '../src/lib/html.js';
import {
  loadManagementData,
  registerManagementSection,
  renderManagementBody,
  type ManagementContext,
} from '../src/modules/events/management.js';
import { getEventById } from '../src/modules/events/repo.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { createTestApp, getTestPool, insertTicket, loginAs, postForm, resetDb, SEED, signupAs } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const FUT = toInputValue(new Date(Date.now() + 30 * DAY));
const PASSWORD = 'catraca123';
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
const checkin = (eventId: string, code: string, cookie?: string) =>
  postForm(app, `/org/events/${eventId}/checkin`, { code }, cookie);
/** Aplica as respostas do gateway vencidas até `agora + ms`. */
const gatewayAfter = (ms: number) => processDueAttempts(getTestPool(), new Date(Date.now() + ms), silent);

const EVENT_FIELDS = { name: 'Jazz no Porão', startsAt: FUT, venue: 'Porão', capacity: '2', price: '100,00' };

/** Cria (e publica, por padrão) um evento pelas rotas de F03. */
async function createEvent(cookie: string, fields: Record<string, string> = {}, publish = true): Promise<string> {
  const res = await postForm(app, '/org/events', { ...EVENT_FIELDS, ...fields }, cookie);
  expect(res.statusCode).toBe(303);
  const id = res.headers.location!.toString().replace('/org/events/', '');
  if (publish) expect((await postForm(app, `/org/events/${id}/publish`, {}, cookie)).statusCode).toBe(303);
  return id;
}

/** Compra na vitrine e devolve o código do ingresso criado. */
async function buy(eventId: string, cardNumber: string, cookie: string): Promise<{ id: string; code: string }> {
  const res = await postForm(app, `/events/${eventId}/purchase`, { cardNumber }, cookie);
  expect(res.statusCode).toBe(303);
  const { rows } = await getTestPool().query(
    'SELECT id, code FROM tickets WHERE event_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1',
    [eventId],
  );
  return rows[0];
}

/** Resultado exibido em `data-testid="checkin-result"`. */
function checkinResult(body: string): string | undefined {
  return /data-testid="checkin-result">([^<]*)</.exec(body)?.[1];
}

/** Valores do painel por chave (`confirmed`, `pending`, …). */
function panel(body: string): Record<string, string> {
  return Object.fromEntries([...body.matchAll(/data-testid="panel-([a-z]+)">([^<]*)</g)].map((m) => [m[1], m[2]]));
}

async function panelOf(eventId: string, cookie = a) {
  const res = await get(`/org/events/${eventId}`, cookie);
  expect(res.statusCode).toBe(200);
  return panel(res.body);
}

async function checkedInAt(code: string): Promise<Date | null> {
  const { rows } = await getTestPool().query('SELECT checked_in_at FROM tickets WHERE code = $1', [code]);
  return rows[0].checked_in_at;
}

async function cancelViaSql(eventId: string) {
  // Mesmo efeito do cancelamento de F07 (arquitetura §4), feito direto no banco.
  await getTestPool().query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [eventId]);
  await getTestPool().query(
    `UPDATE tickets SET status = CASE status WHEN 'confirmed' THEN 'refunded' ELSE 'cancelled' END
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
}

describe('página de gestão: seções de check-in e painel', () => {
  it('check-in (formulário com `code` e "Validar") e painel com os 6 rótulos, depois das seções de F03', async () => {
    const e = await createEvent(a);
    const res = await get(`/org/events/${e}`, a);
    expect(res.statusCode).toBe(200);
    const order = [...res.body.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['details', 'edit', 'cancel', 'checkin', 'panel']);
    expect(res.body).toContain('<h2>Check-in</h2>');
    expect(res.body).toContain(`action="/org/events/${e}/checkin"`);
    expect(res.body).toMatch(/<input[^>]*name="code"/);
    expect(res.body).toContain('>Validar</button>');
    expect(res.body).not.toContain('data-testid="checkin-result"');
    expect(res.body).toContain('<h2>Painel</h2>');
    for (const label of ['Confirmados', 'Pendentes', 'Check-ins', 'Vagas disponíveis', 'Receita', 'Estornados']) {
      expect(res.body).toContain(`<dt>${label}</dt>`);
    }
    expect(panel(res.body)).toEqual({
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '2',
      revenue: 'R$ 0,00',
      refunded: '0',
    });
  });

  it('rascunho também mostra check-in e painel', async () => {
    const e = await createEvent(a, {}, false);
    const res = await get(`/org/events/${e}`, a);
    expect(res.body).toContain('data-testid="checkin-form"');
    expect(panel(res.body).available).toBe('2');
    expect((await checkin(e, 'ZZZZZZZZ', a)).body).toContain(
      'data-testid="checkin-result">Ingresso inválido para este evento<',
    );
  });
});

describe('load(ctx) das seções da página de gestão (usado pelo painel)', () => {
  it('roda antes do render e entrega o resultado em ctx.data[id]; dado pré-carregado é mantido', async () => {
    const e = await createEvent(a, {}, false);
    const event = (await getEventById(getTestPool(), e))!;
    const ctx: ManagementContext = {
      event,
      organizer: { id: event.organizerId, name: 'A', email: 'a@x', role: 'organizer' },
      request: { server: app, user: null } as unknown as ManagementContext['request'],
    };
    let calls = 0;
    registerManagementSection({
      id: 'test-load',
      order: 999,
      load: async () => `carregado-${++calls}`,
      render: ({ data }) => (data?.['test-load'] ? html`<p>${String(data['test-load'])}</p>` : null),
    });
    try {
      expect(renderManagementBody(ctx).value).not.toContain('carregado');
      const loaded = await loadManagementData(ctx);
      expect(renderManagementBody(loaded).value).toContain('<p>carregado-1</p>');
      expect(loaded.data?.panel).toMatchObject({ confirmed: 0, available: 2 });
      const kept = await loadManagementData({ ...ctx, data: { 'test-load': 'pronto' } });
      expect(kept.data?.['test-load']).toBe('pronto');
      expect(calls).toBe(1);
    } finally {
      registerManagementSection({ id: 'test-load', order: 999, render: () => null });
    }
  });
});

describe('fluxo com compras da vitrine (F06-AC01..AC03, CF-14, CF-15)', () => {
  it('mensagens de R10, painel e edições de F03 refletidas no painel', async () => {
    const e1 = await createEvent(a);
    const c1 = await buy(e1, '4000000000000001', q);
    const c2 = await buy(e1, '4000000000000004', p);
    await gatewayAfter(6_000);

    // C-F06-06 (antes do check-in)
    expect(await panelOf(e1)).toEqual({
      confirmed: '1',
      pending: '1',
      checkins: '0',
      available: '0',
      revenue: 'R$ 100,00',
      refunded: '0',
    });

    // C-F06-01: confirmado → "Entrada liberada" (200, texto exato no testid), página de gestão re-renderizada
    const ok = await checkin(e1, c1.code, a);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('data-testid="checkin-result">Entrada liberada</p>');
    expect(ok.body).toContain('data-testid="event-title">Jazz no Porão<');
    expect(panel(ok.body).checkins).toBe('1');
    expect(await checkedInAt(c1.code)).toBeInstanceOf(Date);

    // C-F06-02: repetir → "Ingresso já utilizado"
    expect(checkinResult((await checkin(e1, c1.code, a)).body)).toBe('Ingresso já utilizado');
    // C-F06-03: pendente → "Ingresso não confirmado"
    expect(checkinResult((await checkin(e1, c2.code, a)).body)).toBe('Ingresso não confirmado');
    // C-F06-04: inexistente e de outro evento (de B) → inválido
    expect(checkinResult((await checkin(e1, 'ZZZZZZZZ', a)).body)).toBe('Ingresso inválido para este evento');
    const e2 = await createEvent(b, { name: 'Evento do B', capacity: '1', price: '20,00' });
    const c3 = await buy(e2, '4000000000000001', p);
    await gatewayAfter(6_000);
    expect(checkinResult((await checkin(e1, c3.code, a)).body)).toBe('Ingresso inválido para este evento');
    expect(await checkedInAt(c3.code)).toBeNull();

    // a mensagem aparece uma vez só (nada no topo da página)
    const once = await checkin(e1, 'ZZZZZZZZ', a);
    expect(once.body.match(/Ingresso inválido para este evento/g)).toHaveLength(1);

    // painel após o check-in
    expect(await panelOf(e1)).toMatchObject({ confirmed: '1', pending: '1', checkins: '1', available: '0' });

    // C-F06-07 / CF-14: lotação 3 e preço 150,00; nova compra confirmada → receita 100 + 150
    const edit = await postForm(app, `/org/events/${e1}`, { ...EVENT_FIELDS, capacity: '3', price: '150,00' }, a);
    expect(edit.statusCode).toBe(303);
    expect((await panelOf(e1)).available).toBe('1');
    await buy(e1, '4000000000000001', q);
    await gatewayAfter(6_000);
    expect(await panelOf(e1)).toEqual({
      confirmed: '2',
      pending: '1',
      checkins: '1',
      available: '0',
      revenue: 'R$ 250,00',
      refunded: '0',
    });

    // C-F06-08: C2 recusado → Pendentes 0, Vagas 1; C2 continua "Ingresso não confirmado"
    await gatewayAfter(60_000);
    expect(await panelOf(e1)).toEqual({
      confirmed: '2',
      pending: '0',
      checkins: '1',
      available: '1',
      revenue: 'R$ 250,00',
      refunded: '0',
    });
    expect(checkinResult((await checkin(e1, c2.code, a)).body)).toBe('Ingresso não confirmado');
  });

  it('C-F06-05: código em minúsculas e com espaços é normalizado e libera', async () => {
    const e1 = await createEvent(a);
    const c1 = await buy(e1, '4000000000000001', q);
    await gatewayAfter(6_000);
    expect(checkinResult((await checkin(e1, `  ${c1.code.toLowerCase()} `, a)).body)).toBe('Entrada liberada');
    expect(checkinResult((await checkin(e1, c1.code, a)).body)).toBe('Ingresso já utilizado');
  });

  it('recusado (0002) → "Ingresso não confirmado"; campo vazio → inválido', async () => {
    const e1 = await createEvent(a);
    const declined = await buy(e1, '4000000000000002', q);
    await gatewayAfter(6_000);
    expect(checkinResult((await checkin(e1, declined.code, a)).body)).toBe('Ingresso não confirmado');
    expect(checkinResult((await checkin(e1, '', a)).body)).toBe('Ingresso inválido para este evento');
    const noField = await postForm(app, `/org/events/${e1}/checkin`, {}, a);
    expect(noField.statusCode).toBe(200);
    expect(checkinResult(noField.body)).toBe('Ingresso inválido para este evento');
  });

  it('check-ins simultâneos do mesmo código pela rota → 1 liberada e 1 já utilizado', async () => {
    const e1 = await createEvent(a, { capacity: '10' });
    for (let i = 0; i < 5; i++) await insertTicket({ eventId: e1, status: 'confirmed' });
    const { rows } = await getTestPool().query('SELECT code FROM tickets WHERE event_id = $1', [e1]);
    for (const { code } of rows) {
      const results = await Promise.all([checkin(e1, code, a), checkin(e1, code, a)]);
      expect(results.map((r) => checkinResult(r.body)).sort()).toEqual(['Entrada liberada', 'Ingresso já utilizado']);
    }
  });

  it('ingressos do canal de parceiros contam no painel e passam no check-in como os da vitrine', async () => {
    const e1 = await createEvent(a, { capacity: '5' });
    const t = await insertTicket({ eventId: e1, status: 'confirmed', channel: 'partner', priceCents: 10000 });
    await insertTicket({ eventId: e1, status: 'pending', channel: 'partner' });
    expect(await panelOf(e1)).toMatchObject({ confirmed: '1', pending: '1', available: '3', revenue: 'R$ 100,00' });
    expect(checkinResult((await checkin(e1, t.code, a)).body)).toBe('Entrada liberada');
    expect((await panelOf(e1)).checkins).toBe('1');
  });
});

describe('evento cancelado (estado de F07 criado por SQL) — C-F06-09, CF-20', () => {
  it('seção mostra "Evento cancelado" no lugar do campo; POST segue a lista de R10; painel zera e conta estornados', async () => {
    const e = await createEvent(a, { capacity: '5', price: '50,00' });
    const used = await buy(e, '4000000000000001', q);
    const confirmed = await buy(e, '4000000000000001', p);
    const pending = await buy(e, '4000000000000003', q);
    await gatewayAfter(6_000);
    expect(checkinResult((await checkin(e, used.code, a)).body)).toBe('Entrada liberada');
    const other = await createEvent(b, { name: 'Evento do B' });
    const otherTicket = await insertTicket({ eventId: other, status: 'confirmed' });

    await cancelViaSql(e);

    const page = await get(`/org/events/${e}`, a);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('data-testid="checkin-cancelled">Evento cancelado<');
    expect(page.body).not.toContain('data-testid="checkin-form"');
    expect(page.body).not.toContain('name="code"');
    expect(panel(page.body)).toEqual({
      confirmed: '0',
      pending: '0',
      checkins: '0',
      available: '0',
      revenue: 'R$ 0,00',
      refunded: '2',
    });

    for (const code of [used.code, confirmed.code, pending.code]) {
      const res = await checkin(e, code, a);
      expect(res.statusCode).toBe(200);
      expect(checkinResult(res.body)).toBe('Evento cancelado');
      expect(res.body).toContain('data-testid="checkin-cancelled">Evento cancelado<');
    }
    expect(checkinResult((await checkin(e, 'ZZZZZZZZ', a)).body)).toBe('Ingresso inválido para este evento');
    expect(checkinResult((await checkin(e, otherTicket.code, a)).body)).toBe('Ingresso inválido para este evento');
  });

  it('receita nunca soma estornados (um confirmado estornado num evento publicado)', async () => {
    const e = await createEvent(a, { capacity: '5' });
    await insertTicket({ eventId: e, status: 'confirmed', priceCents: 10000 });
    await insertTicket({ eventId: e, status: 'refunded', priceCents: 10000 });
    expect(await panelOf(e)).toMatchObject({ confirmed: '1', revenue: 'R$ 100,00', refunded: '1', available: '4' });
  });
});

describe('acesso (R13, F06-AC04, CF-13)', () => {
  it('C-F06-10: organizador B → 404 "Evento não encontrado" sem dados de E1, e nada é registrado', async () => {
    const e1 = await createEvent(a, { name: 'Segredo da A' });
    const c1 = await buy(e1, '4000000000000001', q);
    await gatewayAfter(6_000);

    for (const res of [await checkin(e1, c1.code, b), await get(`/org/events/${e1}`, b)]) {
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('Evento não encontrado');
      expect(res.body).not.toContain('Segredo da A');
      expect(res.body).not.toContain('panel-');
      expect(res.body).not.toContain('checkin-result');
      expect(res.body).not.toContain('Entrada liberada');
      expect(res.body).not.toContain(c1.code);
    }
    expect(await checkedInAt(c1.code)).toBeNull();
    // a dona continua conseguindo
    expect(checkinResult((await checkin(e1, c1.code, a)).body)).toBe('Entrada liberada');
  });

  it('evento inexistente → 404', async () => {
    const res = await checkin('evt_naoexis', 'ZZZZZZZZ', a);
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('Evento não encontrado');
  });

  it('C-F06-11: visitante → 303 /login; participante → 403; nenhum check-in registrado', async () => {
    const e1 = await createEvent(a);
    const c1 = await buy(e1, '4000000000000001', q);
    await gatewayAfter(6_000);

    const visitor = await checkin(e1, c1.code);
    expect(visitor.statusCode).toBe(303);
    expect(visitor.headers.location).toBe('/login');

    for (const cookie of [p, q]) {
      const participant = await checkin(e1, c1.code, cookie);
      expect(participant.statusCode).toBe(403);
      expect(participant.body).toContain('Acesso restrito a organizadores');
      expect(participant.body).not.toContain('checkin-result');
    }
    expect(await checkedInAt(c1.code)).toBeNull();
  });
});
