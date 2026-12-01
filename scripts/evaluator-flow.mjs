#!/usr/bin/env node
/**
 * Fluxo do avaliador automatizado (F07, spec §7): passos 2–16 do "Fluxo do avaliador" de docs/desafio.txt, contra o
 * produto de pé em modo padrão (tempos reais do gateway; o fluxo leva ~3–4 min por causa das esperas de 45 s).
 *
 *   npm run flow                         # WEB = API = http://localhost:${CATRACA_PORT:-3333}
 *   WEB=http://localhost:3407 npm run flow
 *
 * Variáveis: WEB, API (padrão http://localhost:${CATRACA_PORT:-3333}) e KEY (padrão catraca-parceiro-dev-123).
 * Node ≥ 20, sem dependências: `fetch` com cookies gerenciados à mão (redirect: 'manual'), formulários
 * `application/x-www-form-urlencoded`, ids/códigos/painel lidos do HTML pelos `data-testid` e do JSON da API.
 * Cria um participante novo (e-mail único) e eventos com nomes únicos a cada execução: pode rodar várias vezes no
 * mesmo banco. Imprime PASS/FAIL por verificação e sai com código ≠ 0 se alguma falhar.
 * Os passos 1 (subir) e 17 (gates, derrubar, subir de novo) ficam fora do script.
 */

const PORT = process.env.CATRACA_PORT || '3333';
const WEB = (process.env.WEB || `http://localhost:${PORT}`).replace(/\/$/, '');
const API = (process.env.API || WEB).replace(/\/$/, '');
const KEY = process.env.KEY || 'catraca-parceiro-dev-123';

const SEED = {
  a: { email: 'organizador.a@catraca.dev', password: 'catraca123' },
  b: { email: 'organizador.b@catraca.dev', password: 'catraca123' },
  p: { email: 'participante@catraca.dev', password: 'catraca123' },
};
const CARD = {
  fastApprove: '4000000000000001',
  slowApprove: '4000000000000003',
  slowDecline: '4000000000000004',
};

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const started = Date.now();

// ---------------------------------------------------------------------------------------------------------------
// Relatório
// ---------------------------------------------------------------------------------------------------------------

let passed = 0;
const failures = [];

function check(step, description, ok, detail) {
  const line = `[passo ${step}] ${description} ... ${ok ? 'PASS' : 'FAIL'}`;
  if (ok) {
    passed++;
    console.log(line);
  } else {
    const full = detail !== undefined ? `${line} (obtido: ${detail})` : line;
    failures.push(full);
    console.log(full);
  }
  return ok;
}

/** Verificação de igualdade com o valor obtido no FAIL. */
function checkEq(step, description, actual, expected) {
  return check(step, description, actual === expected, JSON.stringify(actual));
}

function info(message) {
  const s = ((Date.now() - started) / 1000).toFixed(1).padStart(6);
  console.log(`  ${s}s  ${message}`);
}

class Abort extends Error {}

/** Pré-requisito para continuar o fluxo (ex.: id do evento criado). Falha → interrompe. */
function need(step, description, value, detail) {
  if (!check(step, description, Boolean(value), detail)) throw new Abort(`[passo ${step}] ${description}`);
  return value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Espera até `deadline` (epoch ms). */
async function waitUntil(deadline, why) {
  const ms = deadline - Date.now();
  if (ms > 0) {
    info(`aguardando ${(ms / 1000).toFixed(1)} s (${why})`);
    await sleep(ms);
  }
}

/** Repete `fn` a cada `everyMs` até `predicate(valor)` ou até `timeoutMs`; devolve { value, ok, elapsedMs }. */
async function poll(fn, predicate, { timeoutMs, everyMs = 250, since = Date.now() }) {
  let value;
  for (;;) {
    value = await fn();
    const elapsedMs = Date.now() - since;
    if (predicate(value)) return { value, ok: true, elapsedMs };
    if (elapsedMs >= timeoutMs) return { value, ok: false, elapsedMs };
    await sleep(everyMs);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Datas em -03:00 (Brasil sem horário de verão)
// ---------------------------------------------------------------------------------------------------------------

const BR_OFFSET_MS = -3 * 3600 * 1000;
const pad = (n) => String(n).padStart(2, '0');
const brParts = (epochMs) => {
  const d = new Date(epochMs + BR_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes() };
};

/** Mesmo dia (até 28) do mês seguinte, 20:00, em -03:00 — valor de `datetime-local`. */
function nextMonthLocal() {
  const now = brParts(Date.now());
  const y = now.m === 12 ? now.y + 1 : now.y;
  const m = now.m === 12 ? 1 : now.m + 1;
  return `${y}-${pad(m)}-${pad(Math.min(now.d, 28))}T20:00`;
}

/** Ontem, no mesmo horário de agora, em -03:00. */
function yesterdayLocal() {
  const p = brParts(Date.now() - 24 * 3600 * 1000);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// HTTP: sessão web com cookies, API de parceiros
// ---------------------------------------------------------------------------------------------------------------

class WebSession {
  constructor(label) {
    this.label = label;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  storeCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of list) {
      const [pair, ...attrs] = c.split(';');
      const eq = pair.indexOf('=');
      if (eq < 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const expired = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || value === '';
      if (expired) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(method, path, form) {
    const headers = {};
    const cookie = this.cookieHeader();
    if (cookie) headers.cookie = cookie;
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }
    const res = await fetch(`${WEB}${path}`, { method, headers, body, redirect: 'manual' });
    this.storeCookies(res);
    return { status: res.status, location: res.headers.get('location') ?? '', body: await res.text() };
  }

  get(path) {
    return this.request('GET', path);
  }

  post(path, form = {}) {
    return this.request('POST', path, form);
  }
}

async function api(method, path, { body, key = KEY, rawBody } = {}) {
  const headers = {};
  if (key !== null) headers['x-api-key'] = key;
  let payload;
  if (body !== undefined || rawBody !== undefined) {
    headers['content-type'] = 'application/json';
    payload = rawBody ?? JSON.stringify(body);
  }
  const res = await fetch(`${API}${path}`, { method, headers, body: payload });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: res.status, json, text };
}

const listEvents = async () => {
  const { json } = await api('GET', '/api/partner/events');
  return Array.isArray(json) ? json : [];
};
const findListed = async (id) => (await listEvents()).find((e) => e.id === id);
const getTicket = async (ticketId) => (await api('GET', `/api/partner/tickets/${ticketId}`)).json ?? {};
const buyApi = (eventId, cardNumber, buyerEmail = `flow-${RUN}@example.com`) =>
  api('POST', `/api/partner/events/${eventId}/purchases`, { body: { buyerEmail, cardNumber } });

// ---------------------------------------------------------------------------------------------------------------
// Leitura do HTML
// ---------------------------------------------------------------------------------------------------------------

/** Texto do primeiro elemento com `data-testid="id"` (sem tags internas). */
function testid(html, id) {
  const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
  return m ? m[1].trim() : undefined;
}

/** Números do painel: { confirmed, pending, checkins, available, revenue, refunded }. */
function panel(html) {
  return Object.fromEntries([...html.matchAll(/data-testid="panel-([a-z]+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2].trim()]));
}

/** Linhas de "Meus ingressos": [{ event, status, code }]. */
function ticketRows(html) {
  return [...html.matchAll(/<tr[^>]*data-testid="ticket-row"[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => ({
    event: testid(m[1], 'ticket-event'),
    status: testid(m[1], 'ticket-status'),
    code: testid(m[1], 'ticket-code'),
  }));
}

/** Resultado do check-in exibido (ou a mensagem que substitui o campo em evento cancelado). */
function checkinMessage(html) {
  return testid(html, 'checkin-result') ?? testid(html, 'checkin-cancelled');
}

const PANEL_LABELS = {
  confirmed: 'Confirmados',
  pending: 'Pendentes',
  checkins: 'Check-ins',
  available: 'Vagas disponíveis',
  revenue: 'Receita',
  refunded: 'Estornados',
};

function checkPanel(step, eventLabel, html, expected) {
  const actual = panel(html);
  for (const [key, value] of Object.entries(expected)) {
    checkEq(step, `painel ${eventLabel} ${PANEL_LABELS[key]} = ${value}`, actual[key], String(value));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Ações do organizador
// ---------------------------------------------------------------------------------------------------------------

async function login(session, { email, password }, step, expectedLocation) {
  const res = await session.post('/login', { email, password });
  need(step, `login de ${session.label} → 303 ${expectedLocation}`, res.status === 303 && res.location === expectedLocation,
    `${res.status} ${res.location}`);
}

async function createEvent(session, step, label, fields) {
  const res = await session.post('/org/events', fields);
  const m = /^\/org\/events\/([^/?#]+)$/.exec(res.location);
  return need(step, `${label} criado em rascunho (303 → /org/events/:id)`, res.status === 303 && m && m[1],
    `${res.status} ${res.location}`);
}

async function publish(session, step, label, id) {
  const res = await session.post(`/org/events/${id}/publish`);
  return check(step, `${label} publicado (303)`, res.status === 303, res.status);
}

const eventFields = (name, { capacity, price, startsAt = nextMonthLocal(), venue = 'Porão da Catraca' }) => ({
  name,
  startsAt,
  venue,
  capacity: String(capacity),
  price,
});

// ---------------------------------------------------------------------------------------------------------------
// Fluxo
// ---------------------------------------------------------------------------------------------------------------

async function flow() {
  const A = new WebSession('organizador A');
  const B = new WebSession('organizador B');
  const P = new WebSession('participante da seed');
  const N = new WebSession('participante novo');
  const visitor = new WebSession('visitante');

  // ----- passo 2 -----
  info('passo 2: E1 em rascunho fica fora da vitrine e da API');
  await login(A, SEED.a, 2, '/org');
  const e1Name = `E1 Jazz no Porao ${RUN}`;
  const e1Fields = eventFields(e1Name, { capacity: 2, price: '100,00' });
  const E1 = await createEvent(A, 2, 'E1 (lotação 2, R$ 100,00, mês seguinte)', e1Fields);
  info(`E1 = ${E1}`);
  {
    const home = await visitor.get('/');
    check(2, 'vitrine (deslogado) não mostra E1 em rascunho', home.status === 200 && !home.body.includes(E1) &&
      !home.body.includes(e1Name), home.status);
    const list = await api('GET', '/api/partner/events');
    check(2, 'listagem da API não mostra E1 em rascunho', list.status === 200 && Array.isArray(list.json) &&
      !list.json.some((e) => e.id === E1), list.text.slice(0, 200));
  }

  // ----- passo 3 -----
  info('passo 3: data de ontem é rejeitada');
  {
    const badName = `Evento de ontem ${RUN}`;
    const res = await A.post('/org/events', eventFields(badName, { capacity: 2, price: '100,00', startsAt: yesterdayLocal() }));
    check(3, 'criar evento com a data de ontem → 422', res.status === 422, `${res.status} ${res.location}`);
    check(3, 'mensagem "A data de início precisa estar no futuro"',
      res.body.includes('A data de início precisa estar no futuro'));
    const list = await A.get('/org');
    check(3, 'nenhum evento criado com a data de ontem', !list.body.includes(badName));
  }

  // ----- passo 4 -----
  info('passo 4: publicar E1');
  await publish(A, 4, 'E1', E1);
  {
    const home = await visitor.get('/');
    check(4, 'vitrine mostra E1 publicado', home.body.includes(`data-event-id="${E1}"`) && home.body.includes(e1Name));
    const listed = await findListed(E1);
    check(4, 'listagem da API mostra E1', Boolean(listed), 'ausente');
    checkEq(4, 'E1 na API com availableSeats 2', listed?.availableSeats, 2);
    checkEq(4, 'E1 na API com priceCents 10000', listed?.priceCents, 10000);
    check(4, 'E1 na API com startsAt em -03:00', /-03:00$/.test(listed?.startsAt ?? ''), listed?.startsAt);
  }

  // ----- passo 5 -----
  info('passo 5: participante novo compra E1 na vitrine com 0001');
  const newEmail = `participante.${RUN}@example.com`;
  let C1;
  {
    const signup = await N.post('/signup', { name: `Participante ${RUN}`, email: newEmail, password: 'segredo123' });
    need(5, `conta de participante nova criada (${newEmail}) → 303 /`, signup.status === 303 && signup.location === '/',
      `${signup.status} ${signup.location}`);
    const boughtAt = Date.now();
    const buy = await N.post(`/events/${E1}/purchase`, { cardNumber: CARD.fastApprove });
    need(5, 'compra de E1 na vitrine → 303 /me/tickets', buy.status === 303 && buy.location === '/me/tickets',
      `${buy.status} ${buy.location}`);
    const first = ticketRows((await N.get('/me/tickets')).body).find((r) => r.event === e1Name);
    check(5, 'em "Meus ingressos" o ingresso de E1 aparece pendente', first?.status === 'pendente', first?.status);
    const confirmed = await poll(
      async () => ticketRows((await N.get('/me/tickets')).body).find((r) => r.event === e1Name),
      (row) => row?.status === 'confirmado',
      { timeoutMs: 5_000, since: boughtAt },
    );
    check(5, `em até 5 s fica confirmado (${(confirmed.elapsedMs / 1000).toFixed(1)} s)`, confirmed.ok,
      confirmed.value?.status);
    C1 = confirmed.value?.code;
    need(5, 'linha mostra evento, status e código (C1)', confirmed.value?.event === e1Name &&
      /^[A-HJ-NP-Z2-9]{8}$/.test(C1 ?? ''), JSON.stringify(confirmed.value));
    info(`C1 = ${C1}`);
  }

  // ----- passo 6 -----
  info('passo 6: compra de E1 pela API com 0004 (T2)');
  const step6At = Date.now();
  const t2 = await buyApi(E1, CARD.slowDecline, 't2@example.com');
  check(6, 'compra pela API com 0004 → 202', t2.status === 202, `${t2.status} ${t2.text}`);
  checkEq(6, 'resposta com status "pending"', t2.json?.status, 'pending');
  const T2 = need(6, 'resposta traz ticketId (T2) e code (C2)', t2.json?.ticketId && t2.json?.code && t2.json.ticketId,
    t2.text);
  const C2 = t2.json.code;
  info(`T2 = ${T2}, C2 = ${C2}`);
  checkEq(6, 'listagem mostra E1 com availableSeats 0', (await findListed(E1))?.availableSeats, 0);

  // ----- passo 7 -----
  info('passo 7: sem vaga antes de 30 s do passo 6');
  {
    const sold = await buyApi(E1, CARD.fastApprove);
    const elapsed = Date.now() - step6At;
    check(7, `compra pela API com 0001 → 409 sold_out (${(elapsed / 1000).toFixed(1)} s após o passo 6)`,
      sold.status === 409 && sold.json?.error === 'sold_out' && elapsed < 30_000, `${sold.status} ${sold.text}`);
    const page = await N.get(`/events/${E1}`);
    checkEq(7, 'vitrine exibe "Ingressos esgotados" para o participante do passo 5', testid(page.body, 'sold-out'),
      'Ingressos esgotados');
    check(7, 'sem formulário de compra', !page.body.includes('data-testid="purchase-form"'));
  }

  // ----- passo 8 -----
  await waitUntil(step6At + 45_000, 'passo 8: 45 s após o passo 6');
  info('passo 8: T2 recusado libera a vaga; T3 com 0001');
  checkEq(8, 'T2 está declined', (await getTicket(T2)).status, 'declined');
  checkEq(8, 'E1 volta a ter availableSeats 1', (await findListed(E1))?.availableSeats, 1);
  {
    const t3At = Date.now();
    const t3 = await buyApi(E1, CARD.fastApprove);
    const T3 = need(8, 'compra T3 pela API com 0001 → 202', t3.status === 202 && t3.json?.ticketId, `${t3.status} ${t3.text}`);
    const r = await poll(() => getTicket(T3), (t) => t.status === 'confirmed', { timeoutMs: 5_000, since: t3At });
    check(8, `em até 5 s T3 está confirmed (${(r.elapsedMs / 1000).toFixed(1)} s)`, r.ok, r.value.status);
  }

  // ----- passo 9 -----
  info('passo 9: lotação e preço de E1; T4');
  {
    const reduce = await A.post(`/org/events/${E1}`, { ...e1Fields, capacity: '1' });
    check(9, 'reduzir a lotação de E1 para 1 → rejeitado (422)', reduce.status === 422, reduce.status);
    check(9, 'mensagem "A lotação não pode ser menor que as vagas ocupadas (2)"',
      reduce.body.includes('A lotação não pode ser menor que as vagas ocupadas (2)'));
    const ok = await A.post(`/org/events/${E1}`, { ...e1Fields, capacity: '3', price: '150,00' });
    check(9, 'preço R$ 150,00 e lotação 3 → aceito (303)', ok.status === 303, ok.status);
    const page = await A.get(`/org/events/${E1}`);
    checkEq(9, 'gestão de E1 mostra lotação 3', testid(page.body, 'event-capacity'), '3');
    checkEq(9, 'gestão de E1 mostra preço R$ 150,00', testid(page.body, 'event-price'), 'R$ 150,00');
    const t4At = Date.now();
    const t4 = await buyApi(E1, CARD.fastApprove);
    const T4 = need(9, 'compra T4 pela API com 0001 → 202', t4.status === 202 && t4.json?.ticketId, `${t4.status} ${t4.text}`);
    const r = await poll(() => getTicket(T4), (t) => t.status === 'confirmed', { timeoutMs: 6_000, since: t4At });
    check(9, 'T4 confirmed', r.ok, r.value.status);
    checkPanel(9, 'E1', (await A.get(`/org/events/${E1}`)).body, {
      confirmed: 3,
      pending: 0,
      checkins: 0,
      available: 0,
      revenue: 'R$ 350,00',
      refunded: 0,
    });
  }

  // ----- passo 10 -----
  info('passo 10: check-in em E1');
  const e1Url = `/org/events/${E1}`;
  {
    const ci = async (code) => checkinMessage((await A.post(`${e1Url}/checkin`, { code })).body);
    checkEq(10, 'C1 → "Entrada liberada"', await ci(C1), 'Entrada liberada');
    checkEq(10, 'C1 de novo → "Ingresso já utilizado"', await ci(C1), 'Ingresso já utilizado');
    checkEq(10, 'C2 → "Ingresso não confirmado"', await ci(C2), 'Ingresso não confirmado');
    checkEq(10, 'ZZZZZZZZ → "Ingresso inválido para este evento"', await ci('ZZZZZZZZ'), 'Ingresso inválido para este evento');
    checkPanel(10, 'E1', (await A.get(e1Url)).body, { checkins: 1 });
    info(`endereço da gestão de E1: ${WEB}${e1Url}`);
  }

  // ----- passo 11 -----
  info('passo 11: isolamento entre organizadores, participante e visitante');
  const noE1Data = (body) => !body.includes(e1Name) && !body.includes(C1) && !body.includes(C2) &&
    !body.includes('data-testid="panel-') && !body.includes('data-testid="event-name"');
  let C3;
  {
    await login(B, SEED.b, 11, '/org');
    const list = await B.get('/org');
    check(11, 'lista de eventos de B não mostra E1', list.status === 200 && !list.body.includes(E1) &&
      !list.body.includes(e1Name), list.status);
    const direct = await B.get(e1Url);
    check(11, `B no endereço de E1 → 404 "Evento não encontrado"`, direct.status === 404 &&
      direct.body.includes('Evento não encontrado'), direct.status);
    check(11, 'HTML que B recebe não contém o nome de E1 nem dados (códigos, painel)', noE1Data(direct.body));

    const e2Name = `E2 Sarau do B ${RUN}`;
    const E2 = await createEvent(B, 11, 'E2 (lotação 1, R$ 20,00)', eventFields(e2Name, { capacity: 1, price: '20,00' }));
    await publish(B, 11, 'E2', E2);
    const listedE2 = (await listEvents()).find((e) => e.name === e2Name);
    check(11, 'id de E2 obtido na listagem da API', listedE2?.id === E2, listedE2?.id);
    const c3 = await buyApi(listedE2?.id ?? E2, CARD.fastApprove);
    C3 = need(11, 'compra de E2 pela API com 0001 → 202 (C3)', c3.status === 202 && c3.json?.code, `${c3.status} ${c3.text}`);
    info(`E2 = ${E2}, C3 = ${C3}`);

    await login(P, SEED.p, 11, '/');
    const asP = await P.get(e1Url);
    check(11, 'participante da seed no endereço de E1 → 403 "Acesso restrito a organizadores"', asP.status === 403 &&
      asP.body.includes('Acesso restrito a organizadores'), asP.status);
    check(11, 'HTML que o participante da seed recebe não contém o nome de E1 nem dados', noE1Data(asP.body));
    const asVisitor = await visitor.get(e1Url);
    check(11, 'visitante no endereço de E1 → 303 /login', asVisitor.status === 303 && asVisitor.location === '/login',
      `${asVisitor.status} ${asVisitor.location}`);
    check(11, 'HTML que o visitante recebe não contém o nome de E1 nem dados', noE1Data(asVisitor.body));
    const asVisitorFollowed = await visitor.get('/login');
    check(11, 'página de login (destino do visitante) não contém o nome de E1', noE1Data(asVisitorFollowed.body));

    const res = await A.post(`${e1Url}/checkin`, { code: C3 });
    checkEq(11, 'de volta como A, C3 no check-in de E1 → "Ingresso inválido para este evento"', checkinMessage(res.body),
      'Ingresso inválido para este evento');
  }

  // ----- passo 12 -----
  info('passo 12: E3, T5 (0003) e T6 (0001); cancelar E3 antes de 30 s de T5');
  const e3Name = `E3 Workshop ${RUN}`;
  const E3 = await createEvent(A, 12, 'E3 (lotação 5, R$ 50,00)', eventFields(e3Name, { capacity: 5, price: '50,00' }));
  await publish(A, 12, 'E3', E3);
  const e3Url = `/org/events/${E3}`;
  const e3Page = await A.get(e3Url);
  check(12, 'página de gestão de E3 aberta, com o botão "Cancelar evento"', e3Page.status === 200 &&
    e3Page.body.includes('Cancelar evento'), e3Page.status);
  const t5At = Date.now();
  const t5 = await buyApi(E3, CARD.slowApprove);
  const T5 = need(12, 'compra T5 pela API com 0003 → 202', t5.status === 202 && t5.json?.ticketId, `${t5.status} ${t5.text}`);
  const t6At = Date.now();
  const t6 = await buyApi(E3, CARD.fastApprove);
  const T6 = need(12, 'compra T6 pela API com 0001 → 202', t6.status === 202 && t6.json?.ticketId, `${t6.status} ${t6.text}`);
  const C6 = t6.json.code;
  info(`E3 = ${E3}, T5 = ${T5}, T6 = ${T6}, C6 = ${C6}`);
  {
    const r = await poll(() => getTicket(T6), (t) => t.status === 'confirmed', { timeoutMs: 6_000, since: t6At });
    check(12, `T6 confirmed (${(r.elapsedMs / 1000).toFixed(1)} s)`, r.ok, r.value.status);
    checkEq(12, 'T5 ainda pending', (await getTicket(T5)).status, 'pending');
    const cancelAt = Date.now();
    const res = await A.post(`${e3Url}/cancel`);
    check(12, `cancelar E3 → 303 ${e3Url} (${((cancelAt - t5At) / 1000).toFixed(1)} s após T5, < 30 s)`,
      res.status === 303 && res.location === e3Url && cancelAt - t5At < 30_000, `${res.status} ${res.location}`);
  }

  // ----- passo 13 -----
  info('passo 13: E3 cancelado');
  {
    const cancelledAt = Date.now();
    const home = await visitor.get('/');
    check(13, 'E3 sai da vitrine', !home.body.includes(E3) && !home.body.includes(e3Name));
    check(13, 'E3 sai da listagem da API', !(await findListed(E3)), 'presente');
    const buy = await buyApi(E3, CARD.fastApprove);
    check(13, 'compra de E3 pela API → 404 event_not_available', buy.status === 404 &&
      buy.json?.error === 'event_not_available', `${buy.status} ${buy.text}`);
    const r6 = await poll(() => getTicket(T6), (t) => t.status === 'refunded', { timeoutMs: 10_000, since: cancelledAt });
    check(13, 'em até 10 s T6 está refunded', r6.ok, r6.value.status);
    const r5 = await poll(() => getTicket(T5), (t) => t.status === 'cancelled', { timeoutMs: 10_000, since: cancelledAt });
    check(13, 'em até 10 s T5 está cancelled', r5.ok, r5.value.status);
    const page = await A.get(e3Url);
    checkEq(13, 'gestão de E3 mostra status "cancelado"', testid(page.body, 'event-status'), 'cancelado');
    check(13, 'gestão de E3 mostra "Evento cancelado em dd/mm/aaaa HH:MM"',
      /^Evento cancelado em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(testid(page.body, 'event-cancelled') ?? ''),
      testid(page.body, 'event-cancelled'));
    check(13, 'gestão de E3 não permite editar (sem formulário de edição, publicação ou cancelamento)',
      !page.body.includes('data-testid="edit-form"') && !page.body.includes('data-testid="publish-form"') &&
      !page.body.includes('data-testid="cancel-form"') && !page.body.includes(`action="${e3Url}"`));
    const edit = await A.post(e3Url, eventFields(e3Name, { capacity: 10, price: '1,00' }));
    check(13, 'POST de edição em E3 → 409 "Evento cancelado não pode ser editado"', edit.status === 409 &&
      edit.body.includes('Evento cancelado não pode ser editado'), edit.status);
    const republish = await A.post(`${e3Url}/publish`);
    check(13, 'republicar E3 → 409', republish.status === 409, republish.status);
  }

  // ----- passo 14 -----
  await waitUntil(t5At + 45_000, 'passo 14: 45 s após a compra de T5');
  info('passo 14: resposta tardia do gateway, check-in e painel de E3');
  {
    checkEq(14, 'T5 continua cancelled', (await getTicket(T5)).status, 'cancelled');
    checkEq(14, 'T6 continua refunded', (await getTicket(T6)).status, 'refunded');
    const res = await A.post(`${e3Url}/checkin`, { code: C6 });
    checkEq(14, 'C6 no check-in de E3 → "Evento cancelado"', checkinMessage(res.body), 'Evento cancelado');
    checkPanel(14, 'E3', (await A.get(e3Url)).body, {
      confirmed: 0,
      pending: 0,
      checkins: 0,
      available: 0,
      revenue: 'R$ 0,00',
      refunded: 1,
    });
  }

  // ----- passo 15 -----
  for (const label of ['E4', 'E5']) {
    info(`passo 15: ${label} com 30 compras simultâneas`);
    const id = await createEvent(A, 15, `${label} (lotação 5, R$ 10,00)`,
      eventFields(`${label} Carga ${RUN}`, { capacity: 5, price: '10,00' }));
    await publish(A, 15, label, id);
    const burstAt = Date.now();
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        buyApi(id, CARD.fastApprove, `carga${i + 1}@example.com`).catch((err) => ({ status: `erro: ${err.message}` })),
      ),
    );
    const counts = {};
    for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
    info(`${label}: ${Object.entries(counts).map(([s, n]) => `${n}×${s}`).join(', ')}`);
    check(15, `${label}: 30 compras simultâneas → exatamente 5×202 e 25×409`,
      counts[202] === 5 && counts[409] === 25 && Object.keys(counts).length === 2, JSON.stringify(counts));
    check(15, `${label}: as 25 recusas são sold_out`,
      results.filter((r) => r.status === 409).every((r) => r.json?.error === 'sold_out'));
    const r = await poll(
      async () => panel((await A.get(`/org/events/${id}`)).body),
      (p) => p.confirmed === '5' && p.available === '0',
      { timeoutMs: 10_000, everyMs: 500, since: burstAt },
    );
    checkEq(15, `painel ${label} Confirmados = 5 em até 10 s`, r.value.confirmed, '5');
    checkEq(15, `painel ${label} Vagas disponíveis = 0`, r.value.available, '0');
    check(15, `painel ${label} conferido em ${(r.elapsedMs / 1000).toFixed(1)} s (≤ 10 s)`, r.ok, JSON.stringify(r.value));
  }

  // ----- passo 16 -----
  info('passo 16: erros da API');
  {
    const routes = [
      ['GET', '/api/partner/events', undefined],
      ['POST', `/api/partner/events/${E1}/purchases`, { buyerEmail: 'x@example.com', cardNumber: CARD.fastApprove }],
      ['GET', `/api/partner/tickets/${T2}`, undefined],
    ];
    for (const [method, path, body] of routes) {
      for (const [label, key] of [['sem chave', null], ['com chave errada', 'chave-errada']]) {
        const res = await api(method, path, { body, key });
        check(16, `${method} ${path.replace(E1, '$E1').replace(T2, '$T2')} ${label} → 401 unauthorized`,
          res.status === 401 && res.json?.error === 'unauthorized', `${res.status} ${res.text}`);
      }
    }
    const bad = await api('POST', `/api/partner/events/${E1}/purchases`, {
      body: { buyerEmail: 'x@example.com', cardNumber: '123' },
    });
    check(16, 'compra com "cardNumber":"123" → 422 invalid_request', bad.status === 422 &&
      bad.json?.error === 'invalid_request', `${bad.status} ${bad.text}`);
    const missing = await api('GET', '/api/partner/tickets/tkt_naoexiste0');
    check(16, 'ticketId inexistente → 404 ticket_not_found', missing.status === 404 &&
      missing.json?.error === 'ticket_not_found', `${missing.status} ${missing.text}`);
  }
}

async function main() {
  console.log(`Fluxo do avaliador (passos 2–16) — WEB=${WEB} API=${API} execução ${RUN}`);
  try {
    const health = await fetch(`${WEB}/health`);
    if (!health.ok) throw new Error(`HTTP ${health.status}`);
  } catch (err) {
    console.error(`Produto inacessível em ${WEB} (${err.message}). Suba com \`npm run up\` antes.`);
    process.exit(2);
  }

  try {
    await flow();
  } catch (err) {
    const message = err instanceof Abort ? `interrompido: ${err.message}` : `erro inesperado: ${err.stack ?? err}`;
    failures.push(message);
    console.log(`FAIL ${message}`);
  }

  const secs = ((Date.now() - started) / 1000).toFixed(0);
  console.log('');
  if (failures.length === 0) {
    console.log(`RESULTADO: PASS — ${passed} verificações, 0 falhas (${secs} s)`);
  } else {
    console.log(`RESULTADO: FAIL — ${passed} PASS, ${failures.length} FAIL (${secs} s)`);
    for (const f of failures) console.log(`  ${f}`);
    process.exitCode = 1;
  }
}

await main();
