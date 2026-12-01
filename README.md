# Catraca

MVP de venda de ingressos para eventos pequenos (shows em bar, workshops, meetups), construído **em modo agente**:
PRD → spec, plano e contrato por feature → implementação por agentes em waves (W5 em paralelo, por PRs) →
avaliação de cada feature por um agente independente → fluxo do avaliador na `main`, a partir de clone limpo.

## Como rodar

**Pré-requisitos:** Docker (com Compose v2), Git e Node.js LTS. Nada mais: Postgres e app rodam em containers,
não existe `.env` nem chave de pagamento (o gateway é simulado).

```bash
git clone https://github.com/rferreira-z/catraca.git && cd catraca
npm run up      # sobe tudo: build, Postgres, migrações e seed; volta quando o app está saudável
npm run gates   # typecheck + testes automatizados (Vitest) contra Postgres efêmero, tudo em container
npm run down    # derruba tudo que a subida iniciou (mantém os dados; `npm run down -- --volumes` apaga)
```

| Ação | Comando |
|---|---|
| Subir | `npm run up` |
| Derrubar | `npm run down` |
| Gates | `npm run gates` |
| Rodar a seed de novo (idempotente) | `npm run seed` |
| Fluxo do avaliador automatizado (passos 2–16, contra o produto de pé, ~2 min com os tempos reais do gateway) | `npm run flow` |
| Consultar o banco | `scripts/psql.sh "select …"` |
| Rajada de compras na API | `scripts/burst.sh <eventId> [n=30]` |

Opcional: `CATRACA_PORT` (porta no host, padrão `3333`) e `CATRACA_PROJECT` (projeto compose, padrão `catraca`)
permitem subir ambientes isolados lado a lado — foi assim que implementadores e avaliadores trabalharam ao mesmo tempo.

## Endereços

| | URL |
|---|---|
| Produto (`$WEB`) | http://localhost:3333 |
| API de parceiros (`$API`) | http://localhost:3333 (rotas em `/api/partner/...`) |

Vitrine `/` · Entrar `/login` · Criar conta `/signup` · Meus ingressos `/me/tickets` · Área do organizador `/org` ·
Página de gestão de um evento `/org/events/<id>`.

## Credenciais (seed)

| Papel | E-mail | Senha |
|---|---|---|
| Organizador A | `organizador.a@catraca.dev` | `catraca123` |
| Organizador B | `organizador.b@catraca.dev` | `catraca123` |
| Participante | `participante@catraca.dev` | `catraca123` |

Chave de parceiro (`$KEY`, cabeçalho `X-Api-Key`): **`catraca-parceiro-dev-123`**

```bash
curl -s -H "X-Api-Key: catraca-parceiro-dev-123" http://localhost:3333/api/partner/events
```

Cartões do gateway simulado (16 dígitos): final `0001` aprova em 2–5 s · `0002` recusa em 2–5 s · `0003` aprova em
30–40 s · `0004` recusa em 30–40 s · outros recusam em 2–5 s.

## Mapa dos artefatos

| Artefato | Onde |
|---|---|
| Porta de entrada dos agentes | [`AGENTS.md`](AGENTS.md) (o [`CLAUDE.md`](CLAUDE.md) aponta para ele) |
| Brief / enunciado | [`docs/desafio.txt`](docs/desafio.txt) |
| PRD — features com ID, provê/consome, grafo de dependências, waves, critérios por feature e cross-feature (CF-01…CF-21), rastreabilidade R01–R13, fora de escopo | [`docs/prd.md`](docs/prd.md) |
| Arquitetura e convenções compartilhadas (schema, concorrência, gateway, rotas e textos) | [`docs/arquitetura.md`](docs/arquitetura.md) |
| Processo (papéis, ciclo implementar → avaliar → corrigir, isolamento) | [`docs/processo.md`](docs/processo.md) |
| Prompts usados para os agentes implementador e avaliador | [`docs/prompts/`](docs/prompts/) |
| Template de relatório de avaliação | [`docs/templates/relatorio-avaliacao.md`](docs/templates/relatorio-avaliacao.md) |
| Estado do projeto (status e relatório mais recente de cada feature) | [`project-state.json`](project-state.json) |
| Fluxo do avaliador na `main` (clone limpo, ao final) | [`docs/fluxo-final/`](docs/fluxo-final/) |

| Feature | Wave | Pasta (spec, plano, contrato, relatórios) | PR |
|---|---|---|---|
| F01 Plataforma e harness | W1 | [`docs/features/F01-plataforma/`](docs/features/F01-plataforma/) | [#1](https://github.com/rferreira-z/catraca/pull/1) |
| F02 Contas e acesso | W2 | [`docs/features/F02-contas/`](docs/features/F02-contas/) | [#2](https://github.com/rferreira-z/catraca/pull/2) |
| F03 Eventos do organizador | W3 | [`docs/features/F03-eventos/`](docs/features/F03-eventos/) | [#3](https://github.com/rferreira-z/catraca/pull/3) |
| F04 Vitrine e compra | W4 | [`docs/features/F04-vitrine-compra/`](docs/features/F04-vitrine-compra/) | [#4](https://github.com/rferreira-z/catraca/pull/4) |
| F05 API de parceiros | **W5 (paralela)** | [`docs/features/F05-api-parceiros/`](docs/features/F05-api-parceiros/) | [#5](https://github.com/rferreira-z/catraca/pull/5) |
| F06 Check-in e painel | **W5 (paralela)** | [`docs/features/F06-checkin-painel/`](docs/features/F06-checkin-painel/) | [#6](https://github.com/rferreira-z/catraca/pull/6) |
| F07 Cancelamento | W6 | [`docs/features/F07-cancelamento/`](docs/features/F07-cancelamento/) | [#7](https://github.com/rferreira-z/catraca/pull/7) |

Cada pasta tem `spec.md`, `plan.md`, `contract.md` e `reports/AAAA-MM-DD-HHMM-avaliacao.md`. A F02 tem dois relatórios:
o primeiro ficou inconclusivo (a ferramenta do avaliador bloqueou `npm run gates`), o segundo, de outro avaliador novo, aprovou.

### Wave paralela (W5: F05 + F06)

- PRs: **[#5 F05 — API de parceiros](https://github.com/rferreira-z/catraca/pull/5)** e
  **[#6 F06 — Check-in e painel](https://github.com/rferreira-z/catraca/pull/6)**.
- Cada feature foi implementada por um agente próprio, na sua branch, em um `git worktree` separado
  (`.worktrees/F05`, `.worktrees/F06`), ao mesmo tempo. Commits (horário de autoria, -03:00):
  - F05: primeiro `997f796` 10:44:32 … último de código `72980e2` 10:49:02
  - F06: primeiro `d0872d6` 10:45:16 … último de código `7298698` 10:49:02
  - O primeiro commit de cada PR é anterior ao último commit do outro.
- A F05 foi mergeada primeiro; a F06 integrou a `main` com conflito em `app/src/app.ts` (os dois registraram plugin
  na mesma linha), resolvido mantendo os dois; os gates rodaram verdes no resultado integrado antes do merge.

## Decisões

### Stack
Node.js 22 + TypeScript, Fastify 5 com HTML renderizado no servidor, PostgreSQL 16, Vitest, Docker Compose.
- **Uma linguagem só** e nenhum runtime além do Node no host do avaliador; tudo o mais em container.
- **HTML no servidor, sem build de front:** nenhum critério avalia design, e páginas simples com `data-testid` são
  fáceis de verificar por curl e pelo fluxo automatizado.
- **Postgres** porque R07 e R11 são problemas de concorrência: transações e `SELECT … FOR UPDATE` resolvem isso
  de forma direta e testável. SQLite serializaria tudo e esconderia o problema em vez de resolvê-lo.
- **Fastify** pelo `app.inject()`: os testes exercitam as rotas reais, sem abrir porta, inclusive em rajadas concorrentes.

### Como R07 (lotação sob concorrência) foi garantida
**Toda mudança de status de ingresso de um evento serializa no lock da linha do evento** (`lockEvent` =
`SELECT … FROM events WHERE id = $1 FOR UPDATE`, [`app/src/modules/events/repo.ts`](app/src/modules/events/repo.ts)).
A compra ([`sales/service.ts`](app/src/modules/sales/service.ts)) abre uma transação, trava o evento, confere que está
publicado, conta as vagas ocupadas (pendentes + confirmados) e só então insere o ingresso pendente. Duas compras
simultâneas no mesmo evento nunca leem a contagem ao mesmo tempo: a segunda espera a primeira terminar e vê o
ingresso dela. A edição de lotação (R03), a resposta do gateway e o cancelamento usam o mesmo lock.

Como provamos:
- testes automatizados de rajada, repetidos em vários eventos novos a cada execução dos gates: 10 rodadas de 30 compras
  simultâneas no serviço e na vitrine (F04), e 5 rodadas de 30 pela API (F05), sempre exatamente 5 vendidas;
- teste de mutação feito pelo implementador da F04: com o `FOR UPDATE` removido, as rodadas de rajada falham;
- `scripts/burst.sh` e o passo 15 do `npm run flow` (comando `seq 30 | xargs -P 30` do brief), executados várias vezes em
  eventos novos pelos avaliadores de F05 e F07 e no fluxo final: sempre `5 202` e `25 409`.

### Resposta assíncrona do gateway
O gateway simulado ([`sales/gateway.ts`](app/src/modules/sales/gateway.ts)) decide o desfecho pelo final do cartão
e sorteia o atraso na faixa do brief. A compra grava na mesma transação o ingresso `pending` e uma linha em
`payment_attempts` com o desfecho e `respond_at = agora + atraso`, e responde na hora (R06). Um worker dentro do
processo ([`sales/worker.ts`](app/src/modules/sales/worker.ts), a cada 250 ms) pega as tentativas vencidas e aplica a
resposta, sob o lock do evento, com `UPDATE … WHERE status = 'pending'`. Com isso:
- a recusa libera a vaga (recusado não conta como ocupado);
- uma resposta que chega depois do cancelamento encontra o ingresso `cancelled`/`refunded` e é descartada (R11);
- por estar persistido, o atraso sobrevive a reinício do container.

O sorteio usa a parte de baixo de cada faixa (2–4 s e 30–39 s), deixando 1 s de margem para o polling do worker:
a mudança de status visível fica dentro de 2–5 s e de 30–40 s. `GATEWAY_DELAY_SCALE` (padrão `1`) acelera os atrasos
só em testes; o modo padrão, o do avaliador, segue a tabela.

O cancelamento ([`cancellation/service.ts`](app/src/modules/cancellation/service.ts)) faz, na própria requisição e
sob o mesmo lock, `confirmed → refunded` e `pending → cancelled` num único `UPDATE … CASE` (bem abaixo dos 10 s).

### Isolamento da avaliação
- **Papéis separados:** a sessão principal do Claude Code fez o papel de orquestrador e spec writer, escrevendo PRD,
  specs, contratos, branches, PRs e o arquivo de estado. Ela não implementou nem avaliou nenhuma feature.
- **Implementação:** cada feature foi implementada por um **subagente implementador** próprio.
- **Avaliação:** cada avaliação foi feita por um **subagente avaliador novo, de contexto vazio**. Ele recebeu só o SHA,
  o caminho do contrato e uma porta e um projeto compose exclusivos, nunca o histórico nem o resumo do implementador.
  O prompt padrão está em [`docs/prompts/avaliador.md`](docs/prompts/avaliador.md).
- **Clone limpo:** o avaliador clona o repositório num diretório temporário, faz checkout do SHA, sobe o produto
  isolado (`CATRACA_PROJECT`/`CATRACA_PORT`), executa cada item do contrato com comandos reais e escreve um relatório
  **novo**. Ele não corrige código.
- **Relatório imutável:** o orquestrador commita o relatório sem alterá-lo, num commit só. Uma reprovação ou uma
  avaliação inconclusiva gera outra avaliação, por outro agente novo, e outro relatório. Para conferir:
  `git log --format="%h %ad" --date=iso -- docs/features/*/reports/*.md`.
- **Regressão:** depois do último merge, um avaliador novo rodou o fluxo do avaliador inteiro contra a `main`, a partir
  de um clone limpo do GitHub. A evidência está em [`docs/fluxo-final/`](docs/fluxo-final/).

Ferramenta: Claude Code 2.1.236; modelo `claude-opus-5-5` para orquestrador, implementadores e avaliadores.
