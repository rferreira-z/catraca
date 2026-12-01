# AGENTS.md — porta de entrada dos agentes

Catraca: MVP de venda de ingressos para eventos pequenos. Brief original em `docs/desafio.txt`.
Leia este arquivo inteiro antes de qualquer ação.

## Comandos (raiz do repositório)

| Comando | O que faz |
|---|---|
| `npm run up` | sobe tudo (Postgres + app) com Docker Compose, migra e roda a seed; espera o healthcheck. Produto em `http://localhost:3333` |
| `npm run down` | derruba tudo que a subida iniciou (containers e rede; mantém o volume). `npm run down -- --volumes` apaga os dados |
| `npm run gates` | gates do projeto: typecheck + testes automatizados (Vitest) contra Postgres efêmero, tudo em container |
| `npm run seed` | roda a seed de novo (idempotente) no ambiente que está de pé |
| `npm run flow` | fluxo do avaliador automatizado contra o produto de pé (disponível a partir de F07) |
| `scripts/psql.sh "SQL"` | consulta o banco do ambiente que está de pé |
| `scripts/burst.sh <eventId> [n]` | rajada de n compras simultâneas pela API de parceiros (disponível a partir de F04) |

Variáveis opcionais: `CATRACA_PROJECT` (nome do projeto compose, padrão `catraca`) e `CATRACA_PORT` (porta no host,
padrão `3333`) permitem subir ambientes isolados em paralelo (ex.: avaliador e implementador ao mesmo tempo).
Só Docker, Git e Node.js LTS são necessários no host. Nenhuma chave de pagamento existe: o gateway é simulado.

## Regras do projeto

1. **Spec antes de código.** Implemente só o que está na spec e no plano da sua feature
   (`docs/features/Fxx-*/`). Decisões transversais ficam em `docs/arquitetura.md` — não as contradiga; se precisar
   mudar, pare e reporte ao orquestrador.
2. **Uma feature, uma branch** (`feat/Fxx-slug`), integrada à `main` por PR. Commits pequenos e descritivos,
   prefixados com o ID da feature (`F04: ...`).
3. **Gates verdes antes de entregar.** `npm run gates` precisa passar. Todo critério verificável por código tem teste.
4. **Quem implementa não avalia.** A avaliação é feita por um agente novo, de contexto vazio, contra o
   `contract.md`, em clone limpo. Implementador não escreve nem edita relatórios; avaliador não corrige código.
5. **Relatórios são imutáveis.** Cada avaliação gera um arquivo novo em `docs/features/Fxx-*/reports/`; nunca edite
   um relatório já commitado.
6. **Estado do projeto** em `project-state.json`: status de cada feature e o caminho do relatório mais recente.
   Só o orquestrador atualiza.
7. **Regras de domínio que não podem quebrar quando as features se encontram:**
   - Toda mudança de status de ingresso acontece em transação com `lockEvent` (lock da linha do evento) — R07/R11.
   - Vagas ocupadas = pendentes + confirmados; evento cancelado tem 0 vagas — R05.
   - O worker do gateway só altera ingresso `pending` — R08/R11.
   - Receita soma só `confirmed`, com `tickets.price_cents` (preço da compra) — R03/R12.
   - Textos de interface e da API são exatos (ver `docs/arquitetura.md` §8 e o brief).
8. Não exponha o Postgres no host; não exija `.env`; mantenha o modo padrão com `GATEWAY_DELAY_SCALE=1`.

## Mapa dos artefatos

| Artefato | Caminho |
|---|---|
| Brief / desafio | `docs/desafio.txt` |
| PRD (features, dependências, waves, critérios, fora de escopo) | `docs/prd.md` |
| Arquitetura e convenções compartilhadas | `docs/arquitetura.md` |
| Processo (papéis, ciclo, isolamento da avaliação) | `docs/processo.md` |
| Spec, plano, contrato e relatórios de cada feature | `docs/features/Fxx-slug/{spec.md,plan.md,contract.md,reports/}` |
| Template de relatório de avaliação | `docs/templates/relatorio-avaliacao.md` |
| Estado do projeto | `project-state.json` |
| Código da aplicação | `app/` (`src/modules/<módulo>`, testes em `app/test`) |
| Infra e scripts | `docker-compose.yml`, `docker-compose.gates.yml`, `scripts/` |

Features: F01 plataforma · F02 contas · F03 eventos · F04 vitrine e compra · F05 API de parceiros · F06 check-in e painel ·
F07 cancelamento.
