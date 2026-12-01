# F02 — Contas e acesso · Spec

Wave W2 · Consome: F01 (P1.2 tabelas `users`/`sessions`, P1.3 seed, P1.4 `renderPage`/`buildApp`)
Provê: P2.1 rotas de conta, P2.2 sessão, P2.3 guardas, P2.4 navbar · Base: `docs/arquitetura.md` §8

## Decisões técnicas

1. **Módulo** `app/src/modules/auth/`:
   - `service.ts`: `createParticipant({name,email,password})` (e-mail normalizado `trim().toLowerCase()`,
     senha ≥ 6, nome não vazio, `isEmail`), `authenticate(email,password)`, `createSession(userId)`,
     `getSessionUser(sid)` (ignora expiradas), `destroySession(sid)`.
   - `plugin.ts` (registrado com `fastify-plugin` ou `{ skipOverride }` equivalente para valer no app todo): hook
     `onRequest` que lê o cookie `sid` e preenche `request.user: { id, name, email, role } | null`.
   - `guards.ts`: `requireOrganizer` e `requireParticipant` (preHandlers) com o comportamento da arquitetura §8.
     Exporta também `requireUser`.
   - `routes.ts`: `GET/POST /signup`, `GET/POST /login`, `POST /logout`, e **placeholder** `GET /org`
     protegido por `requireOrganizer` com título "Meus eventos" (F03 substitui o conteúdo).
2. **Cookie**: `sid` com id aleatório de 32 bytes (base64url), `httpOnly`, `sameSite: 'lax'`, `path: '/'`, sem
   `secure` (ambiente local). Expira em `SESSION_TTL_HOURS`.
3. **Navbar** em `renderPage` (arquivo `lib/html.ts` de F01): visitante → links "Entrar" (`/login`) e "Criar conta"
   (`/signup`); participante → "Meus ingressos" (`/me/tickets`) e botão "Sair" (form POST `/logout`);
   organizador → "Meus eventos" (`/org`) e "Sair". Sempre um link "Vitrine" (`/`).
4. **Erros de formulário**: re-renderiza o formulário com os valores digitados (exceto senha) e status 422/401.
5. **TypeScript**: `declare module 'fastify' { interface FastifyRequest { user: SessionUser | null } }`.
6. **Helpers de teste**: completar `loginAs(app, email, password) → cookie string` e `signupAs(...)`.

## Fora do escopo
Cadastro de organizador, recuperação de senha, CSRF, rate limiting.
