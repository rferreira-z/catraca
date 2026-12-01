import { beforeEach, describe, expect, it } from 'vitest';
import {
  authenticate,
  createParticipant,
  createSession,
  destroySession,
  getSessionUser,
  MESSAGES,
} from '../src/modules/auth/service.js';
import { getTestPool, resetDb, SEED, userIdByEmail } from './helpers.js';

const db = () => getTestPool();

beforeEach(async () => {
  await resetDb();
});

describe('auth/service · createParticipant', () => {
  it('cria participante com e-mail normalizado e senha com hash bcrypt', async () => {
    const result = await createParticipant(db(), { name: '  Nova  ', email: '  Nova@Ex.COM ', password: 'segredo1' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.user).toMatchObject({ name: 'Nova', email: 'nova@ex.com', role: 'participant' });
    expect(result.user.id).toMatch(/^usr_[0-9a-z]{10}$/);

    const { rows } = await db().query('SELECT name, email, role, password_hash FROM users WHERE id = $1', [
      result.user.id,
    ]);
    expect(rows[0]).toMatchObject({ name: 'Nova', email: 'nova@ex.com', role: 'participant' });
    expect(rows[0].password_hash).not.toContain('segredo1');
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$/);
  });

  it('rejeita e-mail duplicado (ignorando caixa e espaços) sem criar conta', async () => {
    const first = await createParticipant(db(), { name: 'A', email: 'dup@ex.com', password: 'segredo1' });
    expect(first.ok).toBe(true);
    const again = await createParticipant(db(), { name: 'B', email: ' DUP@ex.com', password: 'outrasenha' });
    expect(again).toEqual({ ok: false, errors: { email: MESSAGES.emailTaken } });
    const seed = await createParticipant(db(), { name: 'C', email: SEED.organizerA.email, password: 'segredo1' });
    expect(seed).toEqual({ ok: false, errors: { email: MESSAGES.emailTaken } });
    const { rows } = await db().query("SELECT count(*)::int AS n FROM users WHERE email = 'dup@ex.com'");
    expect(rows[0].n).toBe(1);
  });

  it('cadastros concorrentes do mesmo e-mail criam uma única conta', async () => {
    const results = await Promise.all(
      [1, 2, 3].map(() => createParticipant(db(), { name: 'X', email: 'corrida@ex.com', password: 'segredo1' })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const { rows } = await db().query("SELECT count(*)::int AS n FROM users WHERE email = 'corrida@ex.com'");
    expect(rows[0].n).toBe(1);
  });

  it('valida nome, e-mail e senha (mínimo 6)', async () => {
    expect(await createParticipant(db(), { name: '  ', email: 'xx', password: '1' })).toEqual({
      ok: false,
      errors: { name: MESSAGES.nameRequired, email: MESSAGES.emailInvalid, password: MESSAGES.passwordTooShort },
    });
    expect(await createParticipant(db(), {})).toMatchObject({ ok: false });
    expect(await createParticipant(db(), { name: 'Ok', email: 'ok@ex.com', password: '12345' })).toEqual({
      ok: false,
      errors: { password: MESSAGES.passwordTooShort },
    });
    expect(await createParticipant(db(), { name: 'Ok', email: 'ok@ex.com', password: '123456' })).toMatchObject({
      ok: true,
    });
    const { rows } = await db().query("SELECT count(*)::int AS n FROM users WHERE email = 'xx'");
    expect(rows[0].n).toBe(0);
  });
});

describe('auth/service · authenticate', () => {
  it('aceita as credenciais da seed e devolve o usuário com o papel', async () => {
    const user = await authenticate(db(), SEED.organizerA.email, SEED.organizerA.password);
    expect(user).toMatchObject({ email: SEED.organizerA.email, role: 'organizer', name: SEED.organizerA.name });
    expect(user).not.toHaveProperty('password_hash');
    const participant = await authenticate(db(), ' Participante@Catraca.dev ', SEED.participant.password);
    expect(participant?.role).toBe('participant');
  });

  it('rejeita senha errada, e-mail inexistente e campos ausentes', async () => {
    expect(await authenticate(db(), SEED.participant.email, 'errada')).toBeNull();
    expect(await authenticate(db(), 'ninguem@ex.com', 'catraca123')).toBeNull();
    expect(await authenticate(db(), undefined, undefined)).toBeNull();
    expect(await authenticate(db(), SEED.participant.email, '')).toBeNull();
  });
});

describe('auth/service · sessões', () => {
  it('createSession → getSessionUser devolve o usuário; destroySession encerra', async () => {
    const userId = await userIdByEmail(SEED.participant.email);
    const session = await createSession(db(), userId, 24);
    expect(session.id).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes em base64url
    const hours = (session.expiresAt.getTime() - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);

    expect(await getSessionUser(db(), session.id)).toEqual({
      id: userId,
      name: SEED.participant.name,
      email: SEED.participant.email,
      role: 'participant',
    });

    await destroySession(db(), session.id);
    expect(await getSessionUser(db(), session.id)).toBeNull();
    await destroySession(db(), session.id); // idempotente
  });

  it('ignora sessão expirada, inexistente ou vazia', async () => {
    const userId = await userIdByEmail(SEED.organizerB.email);
    await db().query(
      "INSERT INTO sessions (id, user_id, expires_at) VALUES ('expirada', $1, now() - interval '1 second')",
      [userId],
    );
    expect(await getSessionUser(db(), 'expirada')).toBeNull();
    expect(await getSessionUser(db(), 'nao-existe')).toBeNull();
    expect(await getSessionUser(db(), '')).toBeNull();
    expect(await getSessionUser(db(), undefined)).toBeNull();
  });
});
