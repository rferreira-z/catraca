import bcrypt from 'bcryptjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate.js';
import { withTx } from '../src/db/tx.js';
import { runSeed, SEED_USERS } from '../src/seed.js';
import { getTestPool, insertTicket, resetDb, SEED, userIdByEmail } from './helpers.js';

const TABLES = ['events', 'payment_attempts', 'schema_migrations', 'sessions', 'tickets', 'users'];

describe('migração', () => {
  it('é reexecutável: rodar de novo não aplica nada nem falha', async () => {
    const pool = getTestPool();
    expect(await migrate(pool)).toEqual([]);
    expect(await migrate(pool)).toEqual([]);
    const { rows } = await pool.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows.map((r) => r.name)).toContain('001_schema.sql');
  });

  it('execuções concorrentes serializam no advisory lock', async () => {
    const pool = getTestPool();
    const results = await Promise.all([migrate(pool), migrate(pool), migrate(pool)]);
    expect(results).toEqual([[], [], []]);
  });

  it('cria o schema completo da arquitetura §3', async () => {
    const { rows } = await getTestPool().query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`,
    );
    expect(rows.map((r) => r.table_name)).toEqual(TABLES);
  });
});

describe('seed', () => {
  beforeEach(resetDb);

  it('cria exatamente as 3 contas da spec', async () => {
    const { rows } = await getTestPool().query<{ name: string; email: string; role: string }>(
      'SELECT name, email, role FROM users ORDER BY email',
    );
    expect(rows).toEqual([
      { name: 'Organizadora A', email: 'organizador.a@catraca.dev', role: 'organizer' },
      { name: 'Organizador B', email: 'organizador.b@catraca.dev', role: 'organizer' },
      { name: 'Participante Seed', email: 'participante@catraca.dev', role: 'participant' },
    ]);
  });

  it('é idempotente: rodar a seed 2× não duplica contas nem troca ids', async () => {
    const pool = getTestPool();
    const before = await pool.query('SELECT id, email, password_hash FROM users ORDER BY email');
    expect(await runSeed(pool)).toBe(0);
    expect(await runSeed(pool)).toBe(0);
    const after = await pool.query('SELECT id, email, password_hash FROM users ORDER BY email');
    expect(after.rows).toEqual(before.rows);
    expect(after.rowCount).toBe(3);
  });

  it('seed concorrente também não duplica', async () => {
    const pool = getTestPool();
    await pool.query('TRUNCATE users CASCADE');
    const inserted = await Promise.all([runSeed(pool), runSeed(pool)]);
    expect(inserted[0] + inserted[1]).toBe(3);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
    expect(rows[0].n).toBe(3);
  });

  it('senhas são bcrypt de "catraca123"', async () => {
    const { rows } = await getTestPool().query<{ email: string; password_hash: string }>(
      'SELECT email, password_hash FROM users',
    );
    for (const row of rows) {
      expect(row.password_hash).toMatch(/^\$2[aby]\$10\$/);
      expect(await bcrypt.compare('catraca123', row.password_hash)).toBe(true);
    }
    expect(SEED_USERS.every((u) => u.password === 'catraca123')).toBe(true);
  });
});

describe('withTx e fábricas', () => {
  beforeEach(resetDb);

  it('faz rollback quando a função lança', async () => {
    const pool = getTestPool();
    await expect(
      withTx(pool, async (tx) => {
        await tx.query(`UPDATE users SET name = 'X' WHERE email = $1`, [SEED.participant.email]);
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const { rows } = await pool.query('SELECT name FROM users WHERE email = $1', [SEED.participant.email]);
    expect(rows[0].name).toBe('Participante Seed');
  });

  it('insertTicket grava ingresso com o preço do evento', async () => {
    const pool = getTestPool();
    const organizerId = await userIdByEmail(SEED.organizerA.email);
    await pool.query(
      `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status)
       VALUES ('evt_teste001', $1, 'Show', now() + interval '7 days', 'Bar', 10, 5000, 'published')`,
      [organizerId],
    );
    const ticket = await insertTicket({ eventId: 'evt_teste001', status: 'pending' });
    expect(ticket.priceCents).toBe(5000);
    expect(ticket.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    const custom = await insertTicket({ eventId: 'evt_teste001', priceCents: 1234 });
    expect(custom.priceCents).toBe(1234);
  });
});
