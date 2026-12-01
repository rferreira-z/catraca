/**
 * Seed idempotente: as contas de demonstração (spec F01). Roda na subida do servidor e
 * também isolada: `node dist/seed.js` (migra antes, se preciso).
 */
import bcrypt from 'bcryptjs';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.js';
import { createPool, type Pool } from './db/pool.js';
import { migrate } from './db/migrate.js';
import { newId } from './lib/ids.js';

export const SEED_PASSWORD = 'catraca123';
export const BCRYPT_COST = 10;

export interface SeedUser {
  name: string;
  email: string;
  password: string;
  role: 'participant' | 'organizer';
}

export const SEED_USERS: readonly SeedUser[] = [
  { name: 'Organizadora A', email: 'organizador.a@catraca.dev', password: SEED_PASSWORD, role: 'organizer' },
  { name: 'Organizador B', email: 'organizador.b@catraca.dev', password: SEED_PASSWORD, role: 'organizer' },
  { name: 'Participante Seed', email: 'participante@catraca.dev', password: SEED_PASSWORD, role: 'participant' },
];

/** Atalhos para testes e para o fluxo do avaliador. */
export const SEED = {
  organizerA: SEED_USERS[0]!,
  organizerB: SEED_USERS[1]!,
  participant: SEED_USERS[2]!,
} as const;

// bcrypt custo 10 é lento de propósito; dentro do mesmo processo o hash de cada conta é reaproveitado
// (os testes chamam a seed a cada `resetDb`).
const hashCache = new Map<string, Promise<string>>();
function hashFor(user: SeedUser): Promise<string> {
  let hash = hashCache.get(user.email);
  if (!hash) {
    hash = bcrypt.hash(user.password, BCRYPT_COST);
    hashCache.set(user.email, hash);
  }
  return hash;
}

/** Cria as contas da seed que ainda não existem. Retorna quantas foram inseridas agora. */
export async function runSeed(pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ email: string }>('SELECT email FROM users WHERE email = ANY($1)', [
    SEED_USERS.map((u) => u.email),
  ]);
  const existing = new Set(rows.map((r) => r.email));
  let inserted = 0;
  for (const user of SEED_USERS) {
    if (existing.has(user.email)) continue;
    const res = await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING`,
      [newId('usr', 10), user.name, user.email, await hashFor(user), user.role],
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl, 2);
  try {
    await migrate(pool);
    const inserted = await runSeed(pool);
    console.log(`seed ok: ${inserted} conta(s) criada(s), ${SEED_USERS.length - inserted} já existia(m)`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('seed falhou:', err);
    process.exit(1);
  });
}
