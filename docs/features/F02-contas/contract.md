# F02 — Contrato de avaliação

## Pré-requisitos de ambiente
- Clone limpo do commit avaliado; `npm run up` (F01). `WEB=http://localhost:3333`.
- Credenciais da seed: `organizador.a@catraca.dev`, `organizador.b@catraca.dev`, `participante@catraca.dev`, senha `catraca123`.
- Cookie jar por persona: `curl -c jar -b jar …`.

## Itens verificáveis

| Item | Como verificar | Resultado esperado |
|---|---|---|
| C-F02-01 | `curl -s -c v.jar -o /dev/null -w "%{http_code} %{redirect_url}" -X POST $WEB/signup -d "name=Nova&email=nova@ex.com&password=segredo1"`; depois `curl -s -b v.jar $WEB/` | `303` para `/`; a página mostra "Meus ingressos" e "Sair" (logado) |
| C-F02-02 | Repetir o signup com o mesmo e-mail; signup com `email=xx` e com `password=1` | `422` com "E-mail já cadastrado"; `422` nos inválidos; nenhuma conta nova (`scripts/psql.sh "select count(*) from users where email='xx'"` = 0) |
| C-F02-03 | `POST /login` com `participante@catraca.dev`/`catraca123` | `303` para `/`, cookie `sid` httpOnly |
| C-F02-04 | `POST /login` com senha errada | `401` com "E-mail ou senha inválidos" |
| C-F02-05 | Logado, `POST /logout`; depois `GET /org` com o mesmo jar | logout `303 → /`; a sessão não vale mais (`/org` → 303 `/login`) |
| C-F02-06 | Visitante: `curl -s -o /dev/null -w "%{http_code} %{redirect_url}" $WEB/org` | `303` para `/login` |
| C-F02-07 | Participante logado: `GET /org` | `403` com "Acesso restrito a organizadores" |
| C-F02-08 | Para cada conta da seed, `POST /login`; organizadores seguem o redirect com `GET /org` usando o mesmo jar (sem `-X POST`) | organizadores: `303 → /org` e `/org` responde `200` com "Meus eventos"; participante: `303 → /` |
| C-F02-09 | `npm run down && npm run up`; repetir C-F02-08 | credenciais da seed continuam válidas |
| C-F02-10 | `npm run gates` | verde; há testes de signup, login, logout e guardas (`app/test/auth*.test.ts`) |

## Mapeamento critério → itens

| Critério | Itens |
|---|---|
| F02-AC01 | C-F02-01, C-F02-02, C-F02-10 |
| F02-AC02 | C-F02-03, C-F02-04, C-F02-05, C-F02-10 |
| F02-AC03 (R13) | C-F02-06, C-F02-07, C-F02-10 |
| **CF-01** (F01 → F02) | C-F02-08, C-F02-09 |
