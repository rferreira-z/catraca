# F06 — Plano

1. `checkin/service.ts`: `checkIn` (ordem R10 sob `lockEvent`) e `getEventDashboard` + testes de serviço.
2. Seções `checkin` (60) e `panel` (70) registradas no registro da página de gestão.
3. `checkin/routes.ts`: `POST /org/events/:id/checkin` com isolamento; registrar em `app.ts`.
4. Testes de integração via `app.inject` (mensagens, precedências, concorrência, painel, isolamento, guardas).
5. `npm run gates` verde; verificação manual com `npm run up`: compra na vitrine → check-in → painel.
