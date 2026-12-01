# F07 — Plano

1. `cancellation/service.ts` (`cancelEvent`) + testes de transição e irreversibilidade.
2. Rota `POST /org/events/:id/cancel` + seção `cancel` (order 40); registrar em `app.ts`.
3. Revisar as features de origem contra a lista "Imutabilidade" do spec; corrigir o que faltar (com teste).
4. Testes de corrida cancelamento × worker e de resposta tardia.
5. Testes de integração cruzada: vitrine, API, check-in, painel, ingressos da API (CF-16…CF-21).
6. `scripts/evaluator-flow.mjs` + `npm run flow`; rodar contra `npm run up` em modo padrão até passar.
7. `npm run gates` verde.
