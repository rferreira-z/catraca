# Processo de desenvolvimento em modo agente

## Papéis

| Papel | Quem | Faz | Não faz |
|---|---|---|---|
| Orquestrador / spec writer | sessão principal do Claude Code | PRD, arquitetura, spec/plano/contrato, cria branches e worktrees, abre e mergeia PRs, atualiza `project-state.json`, commita relatórios | não implementa features nem avalia |
| Implementador | subagente Claude Code dedicado à feature (contexto próprio), trabalhando na branch/worktree da feature | código + testes seguindo spec e plano; `npm run gates` verde; commits pequenos | não escreve relatório de avaliação, não edita contrato |
| Avaliador | subagente Claude Code **novo, de contexto vazio**, que nunca viu a implementação ser feita | lê só `AGENTS.md`, PRD, arquitetura, contrato; exercita cada item no commit indicado, em **clone limpo**; escreve um relatório novo | não corrige código, não edita relatórios antigos |
| Corretor | novo subagente implementador (contexto próprio) | corrige itens reprovados lendo o relatório | não avalia |

## Ciclo por feature

1. Orquestrador cria `feat/Fxx-slug` a partir da `main` (e worktree em `.worktrees/Fxx` na wave paralela).
2. Implementador entrega na branch, com gates verdes; orquestrador abre o PR.
3. Avaliador recebe: SHA do commit, caminho do contrato e uma porta/projeto compose exclusivos. Clona o repositório
   local em diretório temporário, faz checkout do SHA, sobe com `CATRACA_PROJECT=… CATRACA_PORT=… npm run up`,
   executa todos os itens, derruba, e escreve `docs/features/Fxx/reports/AAAA-MM-DD-HHMM-avaliacao.md`.
4. Orquestrador commita o relatório **sem alterar** (um commit só por relatório). Reprovado → corretor → novo
   avaliador → **novo** relatório. Aprovado → `project-state.json` aponta para ele → merge do PR (merge commit).

## Isolamento da avaliação

- Implementador e avaliador são subagentes distintos, criados com prompts independentes; o avaliador não recebe
  o histórico, o raciocínio nem o resumo do implementador — só o SHA e o contrato.
- O avaliador roda num clone limpo (não no worktree do implementador), então avalia o que está commitado.
- Relatórios são imutáveis: correções geram relatório novo com timestamp novo.

## Template do relatório

Ver `docs/templates/relatorio-avaliacao.md`.
