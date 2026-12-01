# F02 — Plano

1. `auth/service.ts` + testes unitários (criar participante, duplicado, autenticação, sessão expirada).
2. `auth/plugin.ts` (hook `request.user`) e `auth/guards.ts`.
3. `auth/routes.ts` (signup, login, logout, placeholder `/org`); registrar em `app.ts`.
4. Navbar por papel em `renderPage`.
5. Completar `loginAs`/`signupAs` em `test/helpers.ts`.
6. Testes de integração com `app.inject`: signup → cookie → `/` mostra "Meus ingressos"; login seed organizador →
   `303 /org`; senha errada → 401; logout → `/org` volta a redirecionar; participante em `/org` → 403;
   visitante em `/org` → 303 `/login`.
7. `npm run gates` verde; teste manual com `npm run up` + curl com cookie jar.
