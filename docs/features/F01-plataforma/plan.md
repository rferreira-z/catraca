# F01 — Plano

1. Criar `app/package.json` (fastify 5, @fastify/formbody, @fastify/cookie, pg, bcryptjs; dev: typescript,
   vitest, @types/node, @types/pg, @types/bcryptjs), `tsconfig.json` (strict, NodeNext, outDir `dist`),
   `vitest.config.ts` (`fileParallelism: false`, timeout 60 s). Gerar `package-lock.json` com `npm install`.
2. `lib/` (html, ids, money, dates, validation) + testes unitários.
3. `config.ts`, `db/pool.ts`, `db/tx.ts`, `db/migrate.ts`, `db/migrations/001_schema.sql`.
4. `seed.ts` idempotente + teste (rodar 2× → 3 usuários).
5. `app.ts` (`buildApp`, `/health`, placeholder `/`, 404) e `server.ts` (migrar → seed → listen → jobs; SIGTERM).
6. `Dockerfile` multi-stage, `docker-compose.yml`, `docker-compose.gates.yml`, `.dockerignore`.
7. `scripts/up.sh`, `down.sh`, `gates.sh`, `seed.sh`, `psql.sh`; `package.json` raiz com `up`, `down`, `gates`, `seed`.
8. `test/helpers.ts` e testes de integração (`/health`, migração 2×).
9. `AGENTS.md`, `CLAUDE.md`, `.gitignore`.
10. Validar: `npm run gates` verde; `npm run up` → `curl $WEB/health`; `scripts/psql.sh "select count(*) from users"` = 3;
    `npm run down` → porta fechada e `docker ps` sem containers `catraca`; `npm run up` de novo → ainda 3.
