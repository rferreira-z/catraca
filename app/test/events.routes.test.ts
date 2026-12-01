import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toInputValue } from '../src/lib/dates.js';
import { createTestApp, getTestPool, insertTicket, loginAs, postForm, resetDb, SEED } from './helpers.js';

const DAY = 24 * 3600 * 1000;
const FUT = toInputValue(new Date(Date.now() + 30 * DAY));
const ONTEM = toInputValue(new Date(Date.now() - DAY));
const PASSWORD = 'catraca123';

let app: FastifyInstance;
let a: string; // organizadora A
let b: string; // organizador B
let p: string; // participante

const E1 = { name: 'Show Secreto da A', startsAt: FUT, venue: 'Bar Escondido', capacity: '2', price: '100,00' };

beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
  a = await loginAs(app, SEED.organizerA.email, PASSWORD);
  b = await loginAs(app, SEED.organizerB.email, PASSWORD);
  p = await loginAs(app, SEED.participant.email, PASSWORD);
});

const get = (url: string, cookie?: string) => app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });

async function dbEvent(id: string) {
  const { rows } = await getTestPool().query('SELECT * FROM events WHERE id = $1', [id]);
  return rows[0];
}

async function eventCount(): Promise<number> {
  const { rows } = await getTestPool().query<{ n: number }>('SELECT count(*)::int AS n FROM events');
  return rows[0]!.n;
}

/** Cria E1 como A e devolve o id. */
async function createE1(fields: Partial<typeof E1> = {}): Promise<string> {
  const res = await postForm(app, '/org/events', { ...E1, ...fields }, a);
  expect(res.statusCode).toBe(303);
  return res.headers.location!.toString().replace('/org/events/', '');
}

describe('criar evento (C-F03-01, F03-AC01)', () => {
  it('303 para a página de gestão, que mostra o evento em rascunho; /org lista o evento', async () => {
    const res = await postForm(app, '/org/events', E1, a);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toMatch(/^\/org\/events\/evt_[0-9a-z]{8}$/);

    const page = await get(res.headers.location!.toString(), a);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<span data-testid="event-status">rascunho</span>');
    expect(page.body).toContain('Show Secreto da A');
    expect(page.body).toContain('Bar Escondido');
    expect(page.body).toContain(`data-testid="event-capacity">2<`);
    expect(page.body).toContain(`data-testid="event-price">R$ 100,00<`);
    const [date, time] = FUT.split('T');
    const [y, m, d] = date!.split('-');
    expect(page.body).toContain(`data-testid="event-starts-at">${d}/${m}/${y} ${time}<`);
    // formulário de edição pré-preenchido e botão de publicar
    expect(page.body).toContain(`value="${FUT}"`);
    expect(page.body).toContain('value="100,00"');
    expect(page.body).toContain('<button type="submit">Publicar</button>');

    const id = res.headers.location!.toString().split('/').pop();
    const list = await get('/org', a);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain('<h1>Meus eventos</h1>');
    expect(list.body).toContain(`<a href="/org/events/${id}">Show Secreto da A</a>`);
    expect(list.body).toContain('rascunho');
  });

  it('GET /org/events/new mostra o formulário com os campos do contrato', async () => {
    const res = await get('/org/events/new', a);
    expect(res.statusCode).toBe(200);
    for (const field of ['name', 'startsAt', 'venue', 'capacity', 'price']) {
      expect(res.body).toContain(`name="${field}"`);
    }
    expect(res.body).toContain('type="datetime-local"');
  });

  it('preço aceita 100, 100,00 e 100.00', async () => {
    for (const price of ['100', '100,00', '100.00']) {
      const id = await createE1({ price });
      expect((await dbEvent(id)).price_cents).toBe(10000);
    }
  });

  it('data interpretada em -03:00', async () => {
    const id = await createE1({ startsAt: '2030-06-15T21:30' });
    expect((await dbEvent(id)).starts_at.toISOString()).toBe('2030-06-16T00:30:00.000Z');
  });

  it('nome com HTML é escapado', async () => {
    const id = await createE1({ name: '<script>alert(1)</script>' });
    const page = await get(`/org/events/${id}`, a);
    expect(page.body).not.toContain('<script>alert(1)</script>');
    expect(page.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

describe('validação ao criar (C-F03-02, C-F03-04, F03-AC02)', () => {
  it('data no passado → 422 com a mensagem; nenhum evento criado', async () => {
    const res = await postForm(app, '/org/events', { ...E1, startsAt: ONTEM }, a);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A data de início precisa estar no futuro');
    expect(res.body).toContain('value="Show Secreto da A"'); // mantém o que foi digitado
    expect(await eventCount()).toBe(0);
  });

  it('lotação 0 e preço 0 → 422 com as duas mensagens', async () => {
    const res = await postForm(app, '/org/events', { ...E1, capacity: '0', price: '0' }, a);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A lotação deve ser um número inteiro maior ou igual a 1');
    expect(res.body).toContain('O preço deve ser maior que zero');
    expect(await eventCount()).toBe(0);
  });

  it('lotação 0 sozinha e preço 0 sozinho', async () => {
    const cap = await postForm(app, '/org/events', { ...E1, capacity: '0' }, a);
    expect(cap.statusCode).toBe(422);
    expect(cap.body).toContain('A lotação deve ser um número inteiro maior ou igual a 1');
    const price = await postForm(app, '/org/events', { ...E1, price: '0' }, a);
    expect(price.statusCode).toBe(422);
    expect(price.body).toContain('O preço deve ser maior que zero');
    expect(await eventCount()).toBe(0);
  });

  it('campos faltando → 422', async () => {
    const res = await postForm(app, '/org/events', {}, a);
    expect(res.statusCode).toBe(422);
    expect(await eventCount()).toBe(0);
  });
});

describe('editar evento (C-F03-03, C-F03-06, C-F03-07)', () => {
  it('edição válida → 303 para a página de gestão, com os dados novos', async () => {
    const id = await createE1();
    const res = await postForm(app, `/org/events/${id}`, { ...E1, name: 'Show Editado', venue: 'Bar Novo', capacity: '7', price: '80' }, a);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/org/events/${id}`);
    const page = await get(`/org/events/${id}`, a);
    expect(page.body).toContain('data-testid="event-name">Show Editado<');
    expect(page.body).toContain('data-testid="event-venue">Bar Novo<');
    expect(page.body).toContain('data-testid="event-capacity">7<');
    expect(page.body).toContain('data-testid="event-price">R$ 80,00<');
  });

  it('data no passado → 422 com a mensagem; data não muda', async () => {
    const id = await createE1();
    const before = await dbEvent(id);
    const res = await postForm(app, `/org/events/${id}`, { ...E1, startsAt: ONTEM }, a);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A data de início precisa estar no futuro');
    expect(res.body).toContain('data-testid="event-status"'); // re-renderiza a página de gestão
    expect((await dbEvent(id)).starts_at.toISOString()).toBe(before.starts_at.toISOString());
  });

  it('lotação 0 / preço 0 na edição → 422, nada muda', async () => {
    const id = await createE1();
    const res = await postForm(app, `/org/events/${id}`, { ...E1, capacity: '0', price: '0' }, a);
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('A lotação deve ser um número inteiro maior ou igual a 1');
    expect(res.body).toContain('O preço deve ser maior que zero');
    expect(await dbEvent(id)).toMatchObject({ capacity: 2, price_cents: 10000 });
  });

  it('lotação abaixo das ocupadas → 422 com N; acima → 303 e a página mostra a nova lotação (F03-AC04)', async () => {
    const id = await createE1();
    await insertTicket({ eventId: id, status: 'pending' });
    await insertTicket({ eventId: id, status: 'confirmed' });

    const below = await postForm(app, `/org/events/${id}`, { ...E1, capacity: '1' }, a);
    expect(below.statusCode).toBe(422);
    expect(below.body).toContain('A lotação não pode ser menor que as vagas ocupadas (2)');
    expect((await dbEvent(id)).capacity).toBe(2);

    const above = await postForm(app, `/org/events/${id}`, { ...E1, capacity: '3' }, a);
    expect(above.statusCode).toBe(303);
    expect((await dbEvent(id)).capacity).toBe(3);
    const page = await get(`/org/events/${id}`, a);
    expect(page.body).toContain('data-testid="event-capacity">3<');
  });

  it('preço novo não altera o price_cents dos ingressos existentes (F03-AC05)', async () => {
    const id = await createE1();
    await insertTicket({ eventId: id, status: 'pending', priceCents: 10000 });
    const res = await postForm(app, `/org/events/${id}`, { ...E1, price: '150,00' }, a);
    expect(res.statusCode).toBe(303);
    expect((await dbEvent(id)).price_cents).toBe(15000);
    const { rows } = await getTestPool().query('SELECT price_cents FROM tickets WHERE event_id = $1', [id]);
    expect(rows).toEqual([{ price_cents: 10000 }]);
  });
});

describe('publicar (C-F03-05, F03-AC03)', () => {
  it('303 de volta para a gestão; status published; página "publicado"; publicar de novo → 409', async () => {
    const id = await createE1();
    const res = await app.inject({ method: 'POST', url: `/org/events/${id}/publish`, headers: { cookie: a } });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe(`/org/events/${id}`);
    expect((await dbEvent(id)).status).toBe('published');

    const page = await get(`/org/events/${id}`, a);
    expect(page.body).toContain('<span data-testid="event-status">publicado</span>');
    expect(page.body).not.toContain('<button type="submit">Publicar</button>');
    expect(page.body).toContain('data-testid="edit-form"'); // publicado continua editável

    const again = await app.inject({ method: 'POST', url: `/org/events/${id}/publish`, headers: { cookie: a } });
    expect(again.statusCode).toBe(409);
    expect(again.body).toContain('Só eventos em rascunho podem ser publicados');
    expect((await dbEvent(id)).status).toBe('published');
  });
});

describe('evento cancelado (preparação para F07)', () => {
  it('página mostra "cancelado" sem edição nem publicação; POSTs → 409', async () => {
    const id = await createE1();
    await getTestPool().query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);

    const page = await get(`/org/events/${id}`, a);
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<span data-testid="event-status">cancelado</span>');
    expect(page.body).not.toContain('data-testid="edit-form"');
    expect(page.body).not.toContain('data-testid="publish-form"');

    const edit = await postForm(app, `/org/events/${id}`, { ...E1, name: 'Ressuscitado' }, a);
    expect(edit.statusCode).toBe(409);
    expect(edit.body).toContain('Evento cancelado não pode ser editado');
    const publish = await app.inject({ method: 'POST', url: `/org/events/${id}/publish`, headers: { cookie: a } });
    expect(publish.statusCode).toBe(409);
    expect(await dbEvent(id)).toMatchObject({ status: 'cancelled', name: E1.name });
  });
});

describe('isolamento entre organizadores (C-F03-08, C-F03-09, F03-AC06, R13)', () => {
  function expectNoEventData(body: string) {
    expect(body).toContain('Evento não encontrado');
    expect(body).not.toContain(E1.name);
    expect(body).not.toContain(E1.venue);
    expect(body).not.toContain('R$');
    expect(body).not.toContain('data-testid="event-status"');
    expect(body).not.toContain('data-testid="event-capacity"');
  }

  it('B não vê E1 em /org e recebe 404 sem dados na página de gestão', async () => {
    const id = await createE1();
    const list = await get('/org', b);
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(E1.name);
    expect(list.body).not.toContain(id);

    const page = await get(`/org/events/${id}`, b);
    expect(page.statusCode).toBe(404);
    expectNoEventData(page.body);
  });

  it('B: POST de edição e de publicação → 404; E1 inalterado', async () => {
    const id = await createE1();
    const before = await dbEvent(id);
    const edit = await postForm(app, `/org/events/${id}`, { ...E1, name: 'Invadido', capacity: '99' }, b);
    expect(edit.statusCode).toBe(404);
    expectNoEventData(edit.body);
    // inválido também dá 404 (não revela validação de evento alheio)
    const invalid = await postForm(app, `/org/events/${id}`, { ...E1, startsAt: ONTEM }, b);
    expect(invalid.statusCode).toBe(404);
    const publish = await app.inject({ method: 'POST', url: `/org/events/${id}/publish`, headers: { cookie: b } });
    expect(publish.statusCode).toBe(404);
    expectNoEventData(publish.body);
    expect(await dbEvent(id)).toEqual(before);
  });

  it('evento inexistente → 404 "Evento não encontrado"', async () => {
    for (const res of [
      await get('/org/events/evt_naoexiste', a),
      await postForm(app, '/org/events/evt_naoexiste', E1, a),
      await app.inject({ method: 'POST', url: '/org/events/evt_naoexiste/publish', headers: { cookie: a } }),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.body).toContain('Evento não encontrado');
    }
  });
});

describe('guardas (C-F03-10, CF-03)', () => {
  it('visitante → 303 /login; participante → 403, sem dados de E1', async () => {
    const id = await createE1();
    const requests = [
      { method: 'GET' as const, url: '/org' },
      { method: 'GET' as const, url: '/org/events/new' },
      { method: 'GET' as const, url: `/org/events/${id}` },
      { method: 'POST' as const, url: '/org/events', form: E1 },
      { method: 'POST' as const, url: `/org/events/${id}`, form: E1 },
      { method: 'POST' as const, url: `/org/events/${id}/publish`, form: {} },
    ];
    for (const r of requests) {
      const visitor = r.method === 'GET' ? await get(r.url) : await postForm(app, r.url, r.form ?? {});
      expect(visitor.statusCode, `${r.method} ${r.url} visitante`).toBe(303);
      expect(visitor.headers.location).toBe('/login');

      const participant = r.method === 'GET' ? await get(r.url, p) : await postForm(app, r.url, r.form ?? {}, p);
      expect(participant.statusCode, `${r.method} ${r.url} participante`).toBe(403);
      expect(participant.body).toContain('Acesso restrito a organizadores');
      expect(participant.body).not.toContain(E1.name);
      expect(participant.body).not.toContain(E1.venue);
    }
    expect(await eventCount()).toBe(1);
    expect((await dbEvent(id)).status).toBe('draft');
  });
});

describe('persistência (C-F03-11, CF-02)', () => {
  it('evento continua na mesma URL de gestão numa nova instância da aplicação', async () => {
    const id = await createE1();
    await postForm(app, `/org/events/${id}`, { ...E1, name: 'Show Persistido', capacity: '9' }, a);

    const fresh = await createTestApp();
    try {
      const cookie = await loginAs(fresh, SEED.organizerA.email, PASSWORD);
      const page = await fresh.inject({ method: 'GET', url: `/org/events/${id}`, headers: { cookie } });
      expect(page.statusCode).toBe(200);
      expect(page.body).toContain('data-testid="event-name">Show Persistido<');
      expect(page.body).toContain('data-testid="event-capacity">9<');
      // seções não duplicam quando buildApp é chamado de novo
      expect(page.body.match(/data-section="edit"/g)).toHaveLength(1);
    } finally {
      await fresh.close();
    }
  });
});
