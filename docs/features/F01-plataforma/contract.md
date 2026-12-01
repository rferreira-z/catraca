# F01 — Contrato de avaliação

## Pré-requisitos de ambiente
- Docker em execução, Node.js LTS, Git. Porta 3333 livre.
- Avaliar em **clone limpo** do commit avaliado (`git clone <repo> /tmp/x && git -C /tmp/x checkout <sha>`).
- `WEB=http://localhost:3333`.

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F01-01 | No clone limpo: `npm run up` e depois `curl -s -o /dev/null -w "%{http_code}" $WEB/health` | `up` sai com 0 sem nenhum outro passo; `200` |
| C-F01-02 | `scripts/psql.sh "select email, role from users order by email"` | exatamente as 3 contas da seed (2 `organizer`, 1 `participant`) |
| C-F01-03 | `npm run down`; `curl -s -m 3 $WEB/health; echo $?`; `docker ps --filter name=catraca --format '{{.Names}}'` | curl falha (código ≠ 0); nenhum container listado |
| C-F01-04 | `npm run up` de novo; repetir C-F01-01 e C-F01-02; `npm run seed` duas vezes | sobe sem erro; continua com exatamente 3 contas; `seed` sai com 0 |
| C-F01-05 | `npm run gates; echo $?` | saída mostra typecheck e testes do Vitest executados (≥ 1 arquivo de teste), código 0; nenhum container `catraca-gates-*` fica rodando |
| C-F01-06 | `ls -a` na raiz; `grep -ri "payment\|stripe\|secret" docker-compose.yml`; inspecionar env do app: `docker compose -p catraca exec app printenv GATEWAY_DELAY_SCALE` | não há `.env` nem chave de pagamento; `GATEWAY_DELAY_SCALE` = `1` |
| C-F01-07 | Ler `AGENTS.md` e `CLAUDE.md` | AGENTS.md tem os comandos `npm run up`, `npm run down`, `npm run gates`, as regras do projeto e o mapa dos artefatos (PRD, arquitetura, pasta de features, `project-state.json`); CLAUDE.md aponta para AGENTS.md |
| C-F01-08 | Testes nos gates: `grep -l "seed" app/test/*.test.ts` e saída dos gates | existe teste automatizado de seed idempotente e de migração reexecutável |

## Mapeamento critério → itens

| Critério (PRD) | Itens |
|---|---|
| F01-AC01 | C-F01-01, C-F01-02 |
| F01-AC02 | C-F01-03 |
| F01-AC03 | C-F01-04, C-F01-08 |
| F01-AC04 | C-F01-05, C-F01-08 |
| F01-AC05 | C-F01-06 |
| F01-AC06 | C-F01-07 |

Critérios cross-feature cobertos aqui: nenhum (F01 não consome features; as arestas que saem de F01
são cobertas nos contratos dos consumidores: CF-01 em F02, CF-02 em F03, CF-04 em F04, CF-09 em F05).
