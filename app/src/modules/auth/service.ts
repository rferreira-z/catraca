/**
 * Contas e sessões (F02): cadastro de participante, autenticação e sessões persistidas na tabela `sessions`.
 * Todas as funções recebem o `db` (pool ou cliente de transação) como primeiro argumento.
 */
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { Queryable } from '../../db/pool.js';
import { newId } from '../../lib/ids.js';
import type { PageUser } from '../../lib/html.js';
import { isEmail, normalizeEmail } from '../../lib/validation.js';
import { BCRYPT_COST } from '../../seed.js';

/** Usuário da sessão, disponível em `request.user` (mesmo formato que o layout usa na navbar). */
export type SessionUser = PageUser;
export type Role = SessionUser['role'];

export const PASSWORD_MIN_LENGTH = 6;

export const MESSAGES = {
  nameRequired: 'Informe o nome',
  emailInvalid: 'E-mail inválido',
  passwordTooShort: `A senha precisa ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres`,
  emailTaken: 'E-mail já cadastrado',
  invalidCredentials: 'E-mail ou senha inválidos',
} as const;

export interface SignupInput {
  name?: unknown;
  email?: unknown;
  password?: unknown;
}

export type SignupErrors = Partial<Record<'name' | 'email' | 'password', string>>;

export type SignupResult = { ok: true; user: SessionUser } | { ok: false; errors: SignupErrors };

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Valida e cria uma conta de participante. E-mail é guardado com `trim().toLowerCase()`. */
export async function createParticipant(db: Queryable, input: SignupInput): Promise<SignupResult> {
  const name = text(input.name).trim();
  const email = normalizeEmail(text(input.email));
  const password = text(input.password);

  const errors: SignupErrors = {};
  if (!name) errors.name = MESSAGES.nameRequired;
  if (!isEmail(email)) errors.email = MESSAGES.emailInvalid;
  if (password.length < PASSWORD_MIN_LENGTH) errors.password = MESSAGES.passwordTooShort;
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const id = newId('usr', 10);
  // ON CONFLICT cobre também o cadastro concorrente do mesmo e-mail.
  const { rowCount } = await db.query(
    `INSERT INTO users (id, name, email, password_hash, role)
     VALUES ($1, $2, $3, $4, 'participant')
     ON CONFLICT (email) DO NOTHING`,
    [id, name, email, passwordHash],
  );
  if (!rowCount) return { ok: false, errors: { email: MESSAGES.emailTaken } };
  return { ok: true, user: { id, name, email, role: 'participant' } };
}

// Hash de uma senha qualquer: compara mesmo quando o e-mail não existe (tempo de resposta parecido).
let dummyHash: Promise<string> | null = null;

/** Devolve o usuário se e-mail e senha conferem; `null` caso contrário. */
export async function authenticate(db: Queryable, email: unknown, password: unknown): Promise<SessionUser | null> {
  const normalized = normalizeEmail(text(email));
  const pass = text(password);
  const { rows } = await db.query<SessionUser & { password_hash: string }>(
    'SELECT id, name, email, role, password_hash FROM users WHERE email = $1',
    [normalized],
  );
  const row = rows[0];
  if (!row) {
    dummyHash ??= bcrypt.hash('senha-que-nao-existe', BCRYPT_COST);
    await bcrypt.compare(pass, await dummyHash);
    return null;
  }
  if (!pass || !(await bcrypt.compare(pass, row.password_hash))) return null;
  return { id: row.id, name: row.name, email: row.email, role: row.role };
}

export interface CreatedSession {
  id: string;
  expiresAt: Date;
}

/** Abre uma sessão de `ttlHours` horas. O id (32 bytes aleatórios, base64url) vai no cookie `sid`. */
export async function createSession(db: Queryable, userId: string, ttlHours: number): Promise<CreatedSession> {
  const id = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000);
  await db.query('INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)', [id, userId, expiresAt]);
  return { id, expiresAt };
}

/** Usuário dono da sessão, ou `null` se a sessão não existe ou já expirou. */
export async function getSessionUser(db: Queryable, sid: string | undefined | null): Promise<SessionUser | null> {
  if (!sid) return null;
  const { rows } = await db.query<SessionUser>(
    `SELECT u.id, u.name, u.email, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.expires_at > now()`,
    [sid],
  );
  return rows[0] ?? null;
}

/** Encerra a sessão (idempotente). */
export async function destroySession(db: Queryable, sid: string | undefined | null): Promise<void> {
  if (!sid) return;
  await db.query('DELETE FROM sessions WHERE id = $1', [sid]);
}
