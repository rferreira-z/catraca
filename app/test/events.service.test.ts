import { beforeEach, describe, expect, it } from 'vitest';
import { withTx } from '../src/db/tx.js';
import { html } from '../src/lib/html.js';
import {
  listManagementSections,
  registerManagementSection,
  renderManagementBody,
  type ManagementContext,
} from '../src/modules/events/management.js';
import {
  findPublicEvents,
  getEventById,
  getEventForOrganizer,
  getPublicEvent,
  listEventsByOrganizer,
  lockEvent,
  type EventRecord,
} from '../src/modules/events/repo.js';
import { countOccupied, getSeatSummary } from '../src/modules/events/seats.js';
import { createEvent, editEvent, publishEvent } from '../src/modules/events/service.js';
import type { EventInput } from '../src/modules/events/validation.js';
import { getTestPool, insertTicket, resetDb, SEED, userIdByEmail } from './helpers.js';

const DAY = 24 * 3600 * 1000;
let orgA: string;
let orgB: string;

function input(overrides: Partial<EventInput> = {}): EventInput {
  return {
    name: 'Show',
    startsAt: new Date(Date.now() + 30 * DAY),
    venue: 'Bar',
    capacity: 2,
    priceCents: 10000,
    ...overrides,
  };
}

async function cancelViaSql(id: string) {
  await getTestPool().query(`UPDATE events SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
}

beforeEach(async () => {
  await resetDb();
  orgA = await userIdByEmail(SEED.organizerA.email);
  orgB = await userIdByEmail(SEED.organizerB.email);
});

describe('createEvent (R01, R02)', () => {
  it('nasce rascunho, com id evt_ + 8 base36 e todos os campos', async () => {
    const data = input({ name: 'Meetup', venue: 'Auditório', capacity: 30, priceCents: 2500 });
    const event = await createEvent(getTestPool(), orgA, data);
    expect(event.id).toMatch(/^evt_[0-9a-z]{8}$/);
    expect(event).toMatchObject({ organizerId: orgA, status: 'draft', publishedAt: null, cancelledAt: null, ...data });
    expect(await getEventById(getTestPool(), event.id)).toEqual(event);
  });
});

describe('editEvent (R01, R03, R05)', () => {
  it('atualiza todos os campos', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    const data = input({ name: 'Novo nome', venue: 'Outro bar', capacity: 10, priceCents: 15000 });
    const result = await editEvent(getTestPool(), orgA, event.id, data);
    expect(result.ok).toBe(true);
    expect(await getEventById(getTestPool(), event.id)).toMatchObject(data);
  });

  it('lotação abaixo das ocupadas (pending + confirmed) é rejeitada; igual ou acima é aceita', async () => {
    const event = await createEvent(getTestPool(), orgA, input({ capacity: 5 }));
    await insertTicket({ eventId: event.id, status: 'pending' });
    await insertTicket({ eventId: event.id, status: 'confirmed' });
    // não ocupam vaga:
    await insertTicket({ eventId: event.id, status: 'declined' });
    await insertTicket({ eventId: event.id, status: 'cancelled' });
    await insertTicket({ eventId: event.id, status: 'refunded' });
    expect(await countOccupied(getTestPool(), event.id)).toBe(2);

    const below = await editEvent(getTestPool(), orgA, event.id, input({ capacity: 1 }));
    expect(below).toMatchObject({ ok: false, error: 'capacity_below_occupied', occupied: 2 });
    expect((await getEventById(getTestPool(), event.id))!.capacity).toBe(5);

    expect((await editEvent(getTestPool(), orgA, event.id, input({ capacity: 2 }))).ok).toBe(true);
    expect((await editEvent(getTestPool(), orgA, event.id, input({ capacity: 3 }))).ok).toBe(true);
    expect((await getEventById(getTestPool(), event.id))!.capacity).toBe(3);
  });

  it('preço novo não altera price_cents de ingressos existentes (R03)', async () => {
    const event = await createEvent(getTestPool(), orgA, input({ priceCents: 10000 }));
    const t1 = await insertTicket({ eventId: event.id, status: 'pending' });
    const t2 = await insertTicket({ eventId: event.id, status: 'confirmed' });
    expect(t1.priceCents).toBe(10000);
    expect((await editEvent(getTestPool(), orgA, event.id, input({ priceCents: 15000 }))).ok).toBe(true);
    expect((await getEventById(getTestPool(), event.id))!.priceCents).toBe(15000);
    const { rows } = await getTestPool().query<{ id: string; price_cents: number }>(
      'SELECT id, price_cents FROM tickets WHERE event_id = $1 ORDER BY id',
      [event.id],
    );
    expect(rows.map((r) => r.price_cents)).toEqual([10000, 10000]);
    expect(rows.map((r) => r.id).sort()).toEqual([t1.id, t2.id].sort());
  });

  it('evento publicado continua editável', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    await publishEvent(getTestPool(), orgA, event.id);
    const result = await editEvent(getTestPool(), orgA, event.id, input({ name: 'Editado' }));
    expect(result.ok && result.event).toMatchObject({ name: 'Editado', status: 'published' });
  });

  it('evento cancelado não é editado', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    await cancelViaSql(event.id);
    const result = await editEvent(getTestPool(), orgA, event.id, input({ name: 'Editado' }));
    expect(result).toMatchObject({ ok: false, error: 'cancelled' });
    expect((await getEventById(getTestPool(), event.id))!.name).toBe('Show');
  });

  it('evento de outro organizador ou inexistente → not_found, sem alterar nada (R13)', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    expect(await editEvent(getTestPool(), orgB, event.id, input({ name: 'Hack' }))).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect(await editEvent(getTestPool(), orgA, 'evt_naoexiste', input())).toEqual({ ok: false, error: 'not_found' });
    expect((await getEventById(getTestPool(), event.id))!.name).toBe('Show');
  });

  it('serializa no lock do evento: ingresso criado por transação concorrente conta na checagem (§4)', async () => {
    const pool = getTestPool();
    const event = await createEvent(pool, orgA, input({ capacity: 3 }));
    await insertTicket({ eventId: event.id, status: 'confirmed' });

    let editPromise: Promise<Awaited<ReturnType<typeof editEvent>>> | undefined;
    await withTx(pool, async (tx) => {
      await lockEvent(tx, event.id);
      // A edição começa enquanto o lock está com esta transação (simula a compra de F04).
      editPromise = editEvent(pool, orgA, event.id, input({ capacity: 1 }));
      await new Promise((r) => setTimeout(r, 150));
      await tx.query(
        `INSERT INTO tickets (id, event_id, code, status, price_cents, channel, buyer_email, card_last4)
         VALUES ('tkt_lockteste1', $1, 'LOCKTST1', 'pending', 10000, 'partner', 'x@ex.com', '0001')`,
        [event.id],
      );
    });
    const result = await editPromise!;
    expect(result).toMatchObject({ ok: false, error: 'capacity_below_occupied', occupied: 2 });
  });
});

describe('publishEvent (R02)', () => {
  it('rascunho → publicado (published_at preenchido); publicar de novo → invalid_status', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    const first = await publishEvent(getTestPool(), orgA, event.id);
    expect(first.ok && first.event.status).toBe('published');
    expect(first.ok && first.event.publishedAt).toBeInstanceOf(Date);
    expect(await publishEvent(getTestPool(), orgA, event.id)).toMatchObject({ ok: false, error: 'invalid_status' });
  });

  it('cancelado não publica; outro organizador → not_found', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    expect(await publishEvent(getTestPool(), orgB, event.id)).toEqual({ ok: false, error: 'not_found' });
    expect((await getEventById(getTestPool(), event.id))!.status).toBe('draft');
    await cancelViaSql(event.id);
    expect(await publishEvent(getTestPool(), orgA, event.id)).toMatchObject({ ok: false, error: 'invalid_status' });
    expect((await getEventById(getTestPool(), event.id))!.status).toBe('cancelled');
  });
});

describe('consultas do repositório', () => {
  it('findPublicEvents/getPublicEvent: só publicados (nunca rascunho/cancelado), por data (R02)', async () => {
    const pool = getTestPool();
    const later = await createEvent(pool, orgA, input({ name: 'Depois', startsAt: new Date(Date.now() + 20 * DAY) }));
    const sooner = await createEvent(pool, orgB, input({ name: 'Antes', startsAt: new Date(Date.now() + 10 * DAY) }));
    const draft = await createEvent(pool, orgA, input({ name: 'Rascunho' }));
    const cancelled = await createEvent(pool, orgA, input({ name: 'Cancelado' }));
    for (const e of [later, sooner, cancelled]) await publishEvent(pool, e.organizerId, e.id);
    await cancelViaSql(cancelled.id);

    expect((await findPublicEvents(pool)).map((e) => e.name)).toEqual(['Antes', 'Depois']);
    expect((await getPublicEvent(pool, sooner.id))?.name).toBe('Antes');
    expect(await getPublicEvent(pool, draft.id)).toBeNull();
    expect(await getPublicEvent(pool, cancelled.id)).toBeNull();
    expect(await getPublicEvent(pool, 'evt_naoexiste')).toBeNull();
  });

  it('getEventForOrganizer e listEventsByOrganizer isolam por organizador (R13)', async () => {
    const pool = getTestPool();
    const a2 = await createEvent(pool, orgA, input({ name: 'A2', startsAt: new Date(Date.now() + 20 * DAY) }));
    const a1 = await createEvent(pool, orgA, input({ name: 'A1', startsAt: new Date(Date.now() + 10 * DAY) }));
    const b1 = await createEvent(pool, orgB, input({ name: 'B1' }));
    expect((await listEventsByOrganizer(pool, orgA)).map((e) => e.id)).toEqual([a1.id, a2.id]);
    expect((await listEventsByOrganizer(pool, orgB)).map((e) => e.id)).toEqual([b1.id]);
    expect((await getEventForOrganizer(pool, a1.id, orgA))?.id).toBe(a1.id);
    expect(await getEventForOrganizer(pool, a1.id, orgB)).toBeNull();
    expect(await getEventForOrganizer(pool, 'evt_naoexiste', orgA)).toBeNull();
  });

  it('lockEvent devolve o evento (ou null se não existe)', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    await withTx(getTestPool(), async (tx) => {
      expect((await lockEvent(tx, event.id))?.id).toBe(event.id);
      expect(await lockEvent(tx, 'evt_naoexiste')).toBeNull();
    });
  });
});

describe('getSeatSummary (R05)', () => {
  it('ocupadas = pending + confirmed; disponíveis = lotação − ocupadas', async () => {
    const event = await createEvent(getTestPool(), orgA, input({ capacity: 5 }));
    await insertTicket({ eventId: event.id, status: 'pending' });
    await insertTicket({ eventId: event.id, status: 'confirmed' });
    await insertTicket({ eventId: event.id, status: 'confirmed', checkedInAt: new Date() });
    await insertTicket({ eventId: event.id, status: 'declined' });
    expect(await getSeatSummary(getTestPool(), event)).toEqual({ capacity: 5, occupied: 3, available: 2 });
    expect(await getSeatSummary(getTestPool(), event.id)).toEqual({ capacity: 5, occupied: 3, available: 2 });
  });

  it('nunca negativo; cancelado tem 0 disponíveis', async () => {
    const event = await createEvent(getTestPool(), orgA, input({ capacity: 1 }));
    await insertTicket({ eventId: event.id, status: 'pending' });
    await insertTicket({ eventId: event.id, status: 'pending' });
    expect(await getSeatSummary(getTestPool(), event.id)).toEqual({ capacity: 1, occupied: 2, available: 0 });

    const other = await createEvent(getTestPool(), orgA, input({ capacity: 10 }));
    await cancelViaSql(other.id);
    expect(await getSeatSummary(getTestPool(), other.id)).toEqual({ capacity: 10, occupied: 0, available: 0 });
  });

  it('id inexistente lança erro', async () => {
    await expect(getSeatSummary(getTestPool(), 'evt_naoexiste')).rejects.toThrow(/não existe/);
  });
});

describe('registro de seções da página de gestão (P3.3)', () => {
  function ctxFor(event: EventRecord, extra: Partial<ManagementContext> = {}): ManagementContext {
    const organizer = { id: event.organizerId, name: 'Org', email: 'o@ex.com', role: 'organizer' as const };
    return { event, organizer, request: {} as ManagementContext['request'], ...extra };
  }

  it('F03 registra details (10), edit (20), publish (30)', () => {
    const ids = listManagementSections().map((s) => [s.id, s.order]);
    expect(ids).toEqual(expect.arrayContaining([['details', 10], ['edit', 20], ['publish', 30]]));
  });

  it('seção de outro módulo entra na ordem, e registrar de novo pelo mesmo id substitui (idempotente)', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    registerManagementSection({ id: 'test-late', order: 70, render: () => html`<p>tardia v1</p>` });
    registerManagementSection({ id: 'test-mid', order: 40, render: () => html`<p>meio</p>` });
    registerManagementSection({ id: 'test-late', order: 70, render: () => html`<p>tardia v2</p>` });
    registerManagementSection({ id: 'test-hidden', order: 50, render: () => null });
    try {
      const body = renderManagementBody(ctxFor(event)).value;
      expect(body).not.toContain('tardia v1');
      expect(body.match(/tardia v2/g)).toHaveLength(1);
      expect(body).not.toContain('data-section="test-hidden"');
      const order = [...body.matchAll(/data-section="([^"]+)"/g)].map((m) => m[1]);
      expect(order).toEqual(['details', 'edit', 'publish', 'test-mid', 'test-late']);
    } finally {
      for (const id of ['test-late', 'test-mid', 'test-hidden']) {
        registerManagementSection({ id, order: 999, render: () => null });
      }
    }
  });

  it('flash vai para o topo com o testid; com `section`, o topo não o mostra', async () => {
    const event = await createEvent(getTestPool(), orgA, input());
    const top = renderManagementBody(ctxFor(event, { flash: { kind: 'info', message: 'Entrada liberada', testid: 'checkin-result' } })).value;
    expect(top).toContain('data-testid="checkin-result">Entrada liberada<');
    const delegated = renderManagementBody(
      ctxFor(event, { flash: { kind: 'info', message: 'Entrada liberada', testid: 'checkin-result', section: 'checkin' } }),
    ).value;
    expect(delegated).not.toContain('Entrada liberada');
  });
});
