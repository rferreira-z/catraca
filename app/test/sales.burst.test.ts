/**
 * Rajada de compras simultâneas (R07, F04-AC06, C-F04-14): em cada rodada, um evento novo de lotação 5 recebe
 * 30 compras ao mesmo tempo. Resultado obrigatório em toda rodada: exatamente 5 sucessos e 25 "esgotado", e
 * nunca mais de 5 ingressos ocupando vaga. Repetido em 10 rodadas no serviço e 10 pela rota da vitrine.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../src/modules/auth/service.js';
import { createEvent, publishEvent } from '../src/modules/events/service.js';
import { createSimulatedGateway } from '../src/modules/sales/gateway.js';
import { purchaseTicket } from '../src/modules/sales/service.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { createTestApp, getTestPool, postForm, resetDb, SEED, userIdByEmail } from './helpers.js';
import { newId } from '../src/lib/ids.js';

const ROUNDS = 10;
const BUYERS = 30;
const CAPACITY = 5;
const DAY = 24 * 3600 * 1000;

let orgA: string;

async function newPublishedEvent(round: number): Promise<string> {
  const event = await createEvent(getTestPool(), orgA, {
    name: `Rajada ${round}`,
    startsAt: new Date(Date.now() + 30 * DAY),
    venue: 'Bar',
    capacity: CAPACITY,
    priceCents: 1000,
  });
  await publishEvent(getTestPool(), orgA, event.id);
  return event.id;
}

async function statusCounts(eventId: string): Promise<Record<string, number>> {
  const { rows } = await getTestPool().query<{ status: string; n: number }>(
    'SELECT status, count(*)::int AS n FROM tickets WHERE event_id = $1 GROUP BY status',
    [eventId],
  );
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}

beforeAll(async () => {
  await resetDb();
  orgA = await userIdByEmail(SEED.organizerA.email);
  // Garante que o pool de teste aguenta a rajada (cada compra segura uma conexão esperando o lock).
  expect(getTestPool().options.max).toBeGreaterThanOrEqual(20);
});

describe(`rajada no serviço: ${ROUNDS} rodadas × ${BUYERS} purchaseTicket simultâneos em lotação ${CAPACITY}`, () => {
  const gateway = createSimulatedGateway({ delayScale: 0.01 });

  for (let round = 1; round <= ROUNDS; round++) {
    it(`rodada ${round}: exatamente ${CAPACITY} ok e ${BUYERS - CAPACITY} sold_out`, async () => {
      const eventId = await newPublishedEvent(round);
      const results = await Promise.all(
        Array.from({ length: BUYERS }, (_, i) =>
          purchaseTicket(
            { pool: getTestPool(), gateway },
            { eventId, channel: 'partner', buyerEmail: `carga${i}@example.com`, cardNumber: '4000000000000001' },
          ),
        ),
      );
      const ok = results.filter((r) => r.ok).length;
      const soldOut = results.filter((r) => !r.ok && r.error === 'sold_out').length;
      expect({ ok, soldOut }).toEqual({ ok: CAPACITY, soldOut: BUYERS - CAPACITY });

      const { rows } = await getTestPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
        [eventId],
      );
      expect(rows[0]!.n).toBe(CAPACITY);
      expect(await statusCounts(eventId)).toEqual({ pending: CAPACITY });

      // e o gateway confirma os 5, sem criar nem perder nenhum
      await processDueAttempts(getTestPool(), new Date(Date.now() + 120_000), { error: () => {} });
      expect(await statusCounts(eventId)).toEqual({ confirmed: CAPACITY });
    });
  }
});

describe(`rajada pela vitrine: ${ROUNDS} rodadas × ${BUYERS} POST /events/:id/purchase de participantes diferentes`, () => {
  let app: FastifyInstance;
  const cookies: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    // 30 participantes com sessão aberta (direto no banco: bcrypt em 30 cadastros seria lento à toa).
    const { rows } = await getTestPool().query<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE email = $1',
      [SEED.participant.email],
    );
    for (let i = 0; i < BUYERS; i++) {
      const id = newId('usr', 10);
      await getTestPool().query(
        `INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, 'participant')`,
        [id, `Comprador ${i}`, `comprador${i}@rajada.dev`, rows[0]!.password_hash],
      );
      const session = await createSession(getTestPool(), id, 1);
      cookies.push(`sid=${session.id}`);
    }
  });
  afterAll(async () => {
    await app.close();
  });

  for (let round = 1; round <= ROUNDS; round++) {
    it(`rodada ${round}: exatamente ${CAPACITY} × 303 e ${BUYERS - CAPACITY} × 409 "Ingressos esgotados"`, async () => {
      const eventId = await newPublishedEvent(100 + round);
      const responses = await Promise.all(
        cookies.map((cookie) => postForm(app, `/events/${eventId}/purchase`, { cardNumber: '4000000000000001' }, cookie)),
      );
      const codes = responses.map((r) => r.statusCode);
      expect(codes.filter((c) => c === 303)).toHaveLength(CAPACITY);
      expect(codes.filter((c) => c === 409)).toHaveLength(BUYERS - CAPACITY);
      for (const r of responses) {
        if (r.statusCode === 303) expect(r.headers.location).toBe('/me/tickets');
        else expect(r.body).toContain('<p data-testid="sold-out">Ingressos esgotados</p>');
      }
      expect(await statusCounts(eventId)).toEqual({ pending: CAPACITY });
      // cada comprador com sucesso tem exatamente 1 ingresso
      const { rows } = await getTestPool().query<{ n: number }>(
        'SELECT count(DISTINCT buyer_user_id)::int AS n FROM tickets WHERE event_id = $1',
        [eventId],
      );
      expect(rows[0]!.n).toBe(CAPACITY);

      const page = await app.inject({ method: 'GET', url: `/events/${eventId}`, headers: { cookie: cookies[0]! } });
      expect(page.body).toContain('<p data-testid="sold-out">Ingressos esgotados</p>');
    });
  }
});
