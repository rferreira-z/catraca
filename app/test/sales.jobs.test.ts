/**
 * O worker do gateway está registrado no gancho de jobs do servidor (F01 `startBackgroundJobs`): com a app real
 * (sem chamar `processDueAttempts` à mão), uma compra 0001 pela vitrine vira "confirmado" e uma 0002 "recusado".
 */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toInputValue } from '../src/lib/dates.js';
import { startBackgroundJobs } from '../src/server.js';
import { createTestApp, getTestPool, loginAs, postForm, resetDb, SEED } from './helpers.js';

let app: FastifyInstance;
let stops: Array<() => void | Promise<void>> = [];

beforeAll(async () => {
  app = await createTestApp({ gatewayDelayScale: 0.05, gatewayPollMs: 25 }); // 0001 → 100–200 ms
});
afterAll(async () => {
  await Promise.all(stops.map((s) => s()));
  await app.close();
});
beforeEach(async () => {
  await resetDb();
});

describe('worker do gateway nos jobs de fundo do servidor (R08, CF-04)', () => {
  it('confirma 0001 e recusa 0002 sozinho; respeita o atraso mínimo', async () => {
    const a = await loginAs(app, SEED.organizerA.email, SEED.organizerA.password);
    const p = await loginAs(app, SEED.participant.email, SEED.participant.password);
    const created = await postForm(
      app,
      '/org/events',
      {
        name: 'Show',
        startsAt: toInputValue(new Date(Date.now() + 30 * 86_400_000)),
        venue: 'Bar',
        capacity: '5',
        price: '10',
      },
      a,
    );
    const id = created.headers.location!.toString().split('/').pop()!;
    await postForm(app, `/org/events/${id}/publish`, {}, a);

    stops = startBackgroundJobs(app);
    const boughtAt = Date.now();
    expect((await postForm(app, `/events/${id}/purchase`, { cardNumber: '4000000000000001' }, p)).statusCode).toBe(303);
    expect((await postForm(app, `/events/${id}/purchase`, { cardNumber: '4000000000000002' }, p)).statusCode).toBe(303);

    const statuses = async () =>
      (
        await getTestPool().query<{ card_last4: string; status: string }>(
          'SELECT card_last4, status FROM tickets WHERE event_id = $1 ORDER BY card_last4',
          [id],
        )
      ).rows.map((r) => `${r.card_last4}:${r.status}`);

    expect(await statuses()).toEqual(['0001:pending', '0002:pending']);
    let elapsed = 0;
    while (Date.now() - boughtAt < 5_000) {
      if ((await statuses()).every((s) => !s.endsWith('pending'))) {
        elapsed = Date.now() - boughtAt;
        break;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(await statuses()).toEqual(['0001:confirmed', '0002:declined']);
    // escala 0.05: faixa 2–5 s vira 100–250 ms; nunca antes do mínimo
    expect(elapsed).toBeGreaterThanOrEqual(100);

    const page = await app.inject({ method: 'GET', url: '/me/tickets', headers: { cookie: p } });
    expect(page.body).toContain('<span data-testid="ticket-status">confirmado</span>');
    expect(page.body).toContain('<span data-testid="ticket-status">recusado</span>');
  });
});
