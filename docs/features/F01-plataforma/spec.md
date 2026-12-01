# F01 — Plataforma e harness · Spec

Wave W1 · Consome: — · Provê: P1.1–P1.6 (ver PRD §5) · Base: `docs/arquitetura.md`

## Objetivo
Dar a agentes, avaliador e corretor um ambiente que não depende de ninguém: um comando sobe tudo
com seed, um derruba, um roda os gates. Criar o esqueleto da aplicação e o schema completo, que é
o contrato de dados entre as features.

## Decisões técnicas

1. **Comandos na raiz** (`package.json` raiz, sem dependências — só Node e Docker):
   - `npm run up` → `scripts/up.sh`: `docker compose -p "${CATRACA_PROJECT:-catraca}" up -d --build --wait`.
     O `--wait` espera o healthcheck do `app`, então ao voltar o produto já responde com a seed carregada.
     Ao final imprime `$WEB`.
   - `npm run down` → `scripts/down.sh`: `docker compose -p … down --remove-orphans` (mantém o volume do
     banco; a seed é idempotente). `npm run down -- --volumes` (ou `scripts/down.sh --volumes`) também apaga dados.
   - `npm run gates` → `scripts/gates.sh` (arquitetura §10). Projeto compose `catraca-gates-<hash8 do pwd>`,
     `docker compose -f docker-compose.gates.yml run --build --rm tests`, depois `down -v` sempre (trap).
   - `npm run seed` → `scripts/seed.sh`: `docker compose -p … exec -T app node dist/seed.js`.
   - `scripts/psql.sh "SQL"` → `docker compose -p … exec -T db psql -U catraca -d catraca -At -c "$1"`.
   - Todos os scripts: `set -euo pipefail`, `cd` para a raiz do repo, respeitam `CATRACA_PROJECT` e `CATRACA_PORT`.
2. **docker-compose.yml**: `db` (postgres:16-alpine, volume nomeado `pgdata`, healthcheck `pg_isready`, sem
   porta no host) e `app` (build `app/` alvo `runtime`, `ports: "${CATRACA_PORT:-3333}:3000"`, `depends_on: db
   (service_healthy)`, healthcheck `wget -qO- http://127.0.0.1:3000/health` (127.0.0.1: no alpine `localhost` resolve para ::1), env com os padrões da arquitetura §6).
3. **docker-compose.gates.yml**: `db` (postgres:16-alpine, tmpfs) e `tests` (build alvo `test`,
   `command: sh -c "npm run typecheck && npm test"`, `DATABASE_URL` apontando para o db de gates).
4. **Dockerfile** multi-stage (`node:22-alpine`): `deps` (`npm ci`), `build` (`tsc`), `test` (deps + fontes + testes),
   `runtime` (`npm ci --omit=dev`, `dist/`, `src/db/migrations/` copiado para `dist/db/migrations`, `CMD node dist/server.js`).
   Precisa de `package-lock.json` commitado.
5. **Aplicação**:
   - `config.ts`: lê env com padrões (arquitetura §6), exporta `loadConfig(overrides?)`.
   - `db/pool.ts`: `createPool(url)`; `db/tx.ts`: `withTx(pool, fn)` (BEGIN/COMMIT/ROLLBACK).
   - `db/migrate.ts`: aplica `migrations/*.sql` em ordem sob `pg_advisory_lock(4242)`, registrando em `schema_migrations`.
   - `db/migrations/001_schema.sql`: schema completo da arquitetura §3.
   - `seed.ts`: `runSeed(pool)` com `INSERT … ON CONFLICT (email) DO NOTHING` para:
     | Conta | Nome | E-mail | Senha | Papel |
     |---|---|---|---|---|
     | Organizador A | Organizadora A | `organizador.a@catraca.dev` | `catraca123` | organizer |
     | Organizador B | Organizador B | `organizador.b@catraca.dev` | `catraca123` | organizer |
     | Participante | Participante Seed | `participante@catraca.dev` | `catraca123` | participant |
     Senha com `bcryptjs` (custo 10). Executável isolado (`node dist/seed.js`).
   - `server.ts`: `loadConfig` → `migrate` → `runSeed` → `buildApp` → `listen(0.0.0.0:PORT)`; trata SIGTERM (fecha app e pool).
     Expõe um gancho `startBackgroundJobs(app)` (lista vazia em F01; F04 registra o worker do gateway).
   - `app.ts`: `buildApp({ config, pool })` cria Fastify, registra `@fastify/formbody`, `@fastify/cookie`, decora
     `app.pool`/`app.config`, `GET /health` → `{status:"ok"}`, `GET /` placeholder "Catraca" (F04 substitui),
     handler de 404 HTML com `renderPage`.
   - `lib/html.ts`: `escapeHtml`, tag `html` (template que escapa interpolações, com `raw()` para HTML confiável),
     `renderPage({ title, user, body, status? })` com navbar (o conteúdo da navbar por papel é de F02; F01 deixa
     o ponto de extensão `user` opcional).
   - `lib/ids.ts` (`newId(prefix, len)` base36 com `crypto.randomBytes`), `lib/money.ts` (`formatBRL(cents)`,
     `parseReais(str) → cents|null`), `lib/dates.ts` (`parseLocalDateTime('AAAA-MM-DDTHH:MM') → Date` em -03:00,
     `toIsoBR(date)` → `2026-12-05T21:00:00-03:00`, `toInputValue(date)`), `lib/validation.ts` (`isEmail`).
6. **Testes** (`app/test`): `helpers.ts` com `createTestApp`, `resetDb` (TRUNCATE em cascata + `runSeed`),
   `loginAs` (stub que F02 completa), e testes de F01: migração idempotente, seed idempotente, `/health`,
   `lib/money`, `lib/dates`, `lib/html` (escape).
7. **AGENTS.md** (raiz): porta de entrada — comandos, regras de trabalho (spec antes de código, branch por
   feature, gates verdes antes de PR, quem implementa não avalia, relatório imutável, atualizar
   `project-state.json`), mapa dos artefatos. `CLAUDE.md` contém só `@AGENTS.md` e uma linha apontando para ele.
8. `.gitignore`: `node_modules`, `dist`, `.worktrees/`, `.env`, `/challenge.txt`.

## Fora do escopo de F01
Rotas de autenticação (F02), qualquer regra de evento/ingresso.
