/**
 * Helpers de teste compartilhados pelas features (arquitetura §10).
 * Os testes rodam contra o Postgres real de `docker-compose.gates.yml` (`DATABASE_URL`).
 */
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { createPool, type Pool } from '../src/db/pool.js';
import { newId, randomString } from '../src/lib/ids.js';
import { runSeed } from '../src/seed.js';

export { SEED, SEED_PASSWORD, SEED_USERS } from '../src/seed.js';

let pool: Pool | null = null;

/**
 * Pool único por arquivo de teste (fechado automaticamente em `test/setup.ts`). 20 conexões: as rajadas de
 * compras simultâneas (F04/F05) seguram uma conexão por compra enquanto esperam o lock do evento.
 */
export function getTestPool(): Pool {
  if (!pool) pool = createPool(loadConfig().databaseUrl, 20);
  return pool;
}

export async function closeTestPool(): Promise<void> {
  if (pool) {
    const p = pool;
    pool = null;
    await p.end();
  }
}

/** Configuração de teste: padrões + escala de gateway pequena; `overrides` vencem. */
export function testConfig(overrides: Partial<Config> = {}): Config {
  return loadConfig({ gatewayDelayScale: 0.01, gatewayPollMs: 50, ...overrides });
}

/** App pronta para `app.inject(...)`, sem porta e sem jobs de fundo. Feche com `app.close()`. */
export async function createTestApp(overrides: Partial<Config> = {}): Promise<FastifyInstance> {
  const app = buildApp({ config: testConfig(overrides), pool: getTestPool() });
  await app.ready();
  return app;
}

/** Esvazia todas as tabelas de dados (mantém `schema_migrations`) e recria as contas da seed. */
export async function resetDb(): Promise<void> {
  const db = getTestPool();
  await db.query('TRUNCATE payment_attempts, tickets, events, sessions, users RESTART IDENTITY CASCADE');
  await runSeed(db);
}

/** Extrai `nome=valor` do(s) `set-cookie` de uma resposta de `inject`. */
export function cookieFrom(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  return list.map((c) => c.split(';')[0]).join('; ');
}

/** Envia um formulário `application/x-www-form-urlencoded` (com `cookie` opcional). */
export function postForm(app: FastifyInstance, url: string, fields: Record<string, string>, cookie?: string) {
  return app.inject({
    method: 'POST',
    url,
    payload: new URLSearchParams(fields).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
  });
}

/** Faz login por `POST /login` (F02) e devolve o header `cookie` da sessão. Lança erro se o login falhar. */
export async function loginAs(app: FastifyInstance, email: string, password: string): Promise<string> {
  const res = await postForm(app, '/login', { email, password });
  const cookie = cookieFrom(res.headers['set-cookie']);
  if (res.statusCode !== 303 || !cookie.includes('sid=')) {
    throw new Error(`loginAs(${email}) falhou: HTTP ${res.statusCode}`);
  }
  return cookie;
}

export interface SignupFields {
  name?: string;
  email: string;
  password?: string;
}

/**
 * Cria uma conta de participante por `POST /signup` (F02) e devolve o header `cookie` da sessão já aberta.
 * Padrões: nome "Participante Teste", senha "segredo1".
 */
export async function signupAs(app: FastifyInstance, fields: SignupFields): Promise<string> {
  const res = await postForm(app, '/signup', {
    name: fields.name ?? 'Participante Teste',
    email: fields.email,
    password: fields.password ?? 'segredo1',
  });
  const cookie = cookieFrom(res.headers['set-cookie']);
  if (res.statusCode !== 303 || !cookie.includes('sid=')) {
    throw new Error(`signupAs(${fields.email}) falhou: HTTP ${res.statusCode}`);
  }
  return cookie;
}

/** Id do usuário pelo e-mail (útil com as contas da seed). */
export async function userIdByEmail(email: string): Promise<string> {
  const { rows } = await getTestPool().query<{ id: string }>('SELECT id FROM users WHERE email = $1', [email]);
  if (!rows[0]) throw new Error(`usuário ${email} não existe`);
  return rows[0].id;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export interface InsertTicketInput {
  eventId: string;
  status?: 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';
  /** Padrão: preço atual do evento. */
  priceCents?: number;
  channel?: 'storefront' | 'partner';
  buyerUserId?: string | null;
  buyerEmail?: string;
  cardLast4?: string;
  code?: string;
  checkedInAt?: Date | null;
}

export interface InsertedTicket {
  id: string;
  code: string;
  status: string;
  priceCents: number;
}

/** Fábrica: grava um ingresso direto no banco (sem passar pelo fluxo de compra). */
export async function insertTicket(input: InsertTicketInput): Promise<InsertedTicket> {
  const id = newId('tkt', 10);
  const code = input.code ?? randomString(8, CODE_ALPHABET);
  const status = input.status ?? 'confirmed';
  const { rows } = await getTestPool().query<{ price_cents: number }>(
    `INSERT INTO tickets (id, event_id, code, status, price_cents, channel, buyer_user_id, buyer_email,
                          card_last4, checked_in_at)
     VALUES ($1, $2, $3, $4,
             COALESCE($5::int, (SELECT price_cents FROM events WHERE id = $2)),
             $6, $7, $8, $9, $10)
     RETURNING price_cents`,
    [
      id,
      input.eventId,
      code,
      status,
      input.priceCents ?? null,
      input.channel ?? 'storefront',
      input.buyerUserId ?? null,
      input.buyerEmail ?? 'comprador@teste.dev',
      input.cardLast4 ?? '0001',
      input.checkedInAt ?? null,
    ],
  );
  return { id, code, status, priceCents: rows[0]!.price_cents };
}
