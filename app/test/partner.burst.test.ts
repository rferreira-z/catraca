/**
 * Rajada HTTP pela API de parceiros (R07, F05-AC06, C-F05-12): em cada rodada, um evento novo de lotação 5 recebe
 * 30 `POST /api/partner/events/:id/purchases` simultâneos. Toda rodada: exatamente 5 × 202 e 25 × 409
 * `{"error":"sold_out"}`, nunca mais de 5 ingressos ocupando vaga, e a listagem termina com `availableSeats: 0`.
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEvent, publishEvent } from '../src/modules/events/service.js';
import { processDueAttempts } from '../src/modules/sales/worker.js';
import { createTestApp, getTestPool, resetDb, SEED, userIdByEmail } from './helpers.js';

const ROUNDS = 5;
const BUYERS = 30;
const CAPACITY = 5;
const DAY = 24 * 3600 * 1000;
const H = { 'x-api-key': 'catraca-parceiro-dev-123', 'content-type': 'application/json' };

let app: FastifyInstance;
let orgA: string;

beforeAll(async () => {
  await resetDb();
  app = await createTestApp();
  orgA = await userIdByEmail(SEED.organizerA.email);
  expect(getTestPool().options.max).toBeGreaterThanOrEqual(20);
});
afterAll(async () => {
  await app.close();
});

async function newPublishedEvent(round: number): Promise<string> {
  const event = await createEvent(getTestPool(), orgA, {
    name: `Rajada API ${round}`,
    startsAt: new Date(Date.now() + 30 * DAY),
    venue: 'Bar',
    capacity: CAPACITY,
    priceCents: 1000,
  });
  await publishEvent(getTestPool(), orgA, event.id);
  return event.id;
}

describe(`rajada HTTP: ${ROUNDS} rodadas × ${BUYERS} compras simultâneas pela API em lotação ${CAPACITY}`, () => {
  for (let round = 1; round <= ROUNDS; round++) {
    it(`rodada ${round}: exatamente ${CAPACITY} × 202 e ${BUYERS - CAPACITY} × 409`, async () => {
      const eventId = await newPublishedEvent(round);
      const responses = await Promise.all(
        Array.from({ length: BUYERS }, (_, i) =>
          app.inject({
            method: 'POST',
            url: `/api/partner/events/${eventId}/purchases`,
            headers: H,
            payload: JSON.stringify({ buyerEmail: `carga${i}@example.com`, cardNumber: '4000000000000001' }),
          }),
        ),
      );
      const counts: Record<number, number> = {};
      for (const r of responses) counts[r.statusCode] = (counts[r.statusCode] ?? 0) + 1;
      expect(counts).toEqual({ 202: CAPACITY, 409: BUYERS - CAPACITY });

      for (const r of responses) {
        if (r.statusCode === 202) expect(r.json()).toMatchObject({ status: 'pending' });
        else expect(r.body).toBe('{"error":"sold_out"}');
      }
      const codes = new Set(responses.filter((r) => r.statusCode === 202).map((r) => r.json().code));
      expect(codes.size).toBe(CAPACITY);

      const { rows } = await getTestPool().query<{ status: string; n: number }>(
        'SELECT status, count(*)::int AS n FROM tickets WHERE event_id = $1 GROUP BY status',
        [eventId],
      );
      expect(Object.fromEntries(rows.map((r) => [r.status, r.n]))).toEqual({ pending: CAPACITY });

      const list = await app.inject({ method: 'GET', url: '/api/partner/events', headers: H });
      expect(list.json().find((e: { id: string }) => e.id === eventId)).toMatchObject({ availableSeats: 0 });

      // o gateway confirma os 5 (cartão 0001), sem criar nem perder nenhum
      await processDueAttempts(getTestPool(), new Date(Date.now() + 120_000), { error: () => {} });
      const after = await getTestPool().query<{ n: number }>(
        `SELECT count(*)::int AS n FROM tickets WHERE event_id = $1 AND status = 'confirmed'`,
        [eventId],
      );
      expect(after.rows[0]!.n).toBe(CAPACITY);
    });
  }
});
