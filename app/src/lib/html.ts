/**
 * HTML renderizado no servidor: escape, template seguro e layout comum.
 *
 * - `html\`...\`` escapa toda interpolação, exceto valores `SafeHtml` (vindos de `html` ou `raw`).
 * - `raw(str)` marca uma string como HTML confiável — use só com markup gerado pelo próprio código.
 * - `renderPage(...)` monta o documento completo; `sendPage(reply, ...)` responde com ele e o status.
 */
import type { FastifyReply } from 'fastify';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

export class SafeHtml {
  constructor(readonly value: string) {}
  toString(): string {
    return this.value;
  }
}

export function raw(markup: string): SafeHtml {
  return new SafeHtml(markup);
}

function renderValue(value: unknown): string {
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join('');
  if (value === null || value === undefined || value === false) return '';
  return escapeHtml(value);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0] ?? '';
  for (let i = 0; i < values.length; i++) {
    out += renderValue(values[i]) + (strings[i + 1] ?? '');
  }
  return new SafeHtml(out);
}

/** Usuário logado, como o layout o enxerga. F02 preenche a partir da sessão. */
export interface PageUser {
  id: string;
  name: string;
  email: string;
  role: 'participant' | 'organizer';
}

export interface PageOptions {
  title: string;
  /** Usuário logado (ou `null`/ausente para visitante). Define a navbar. */
  user?: PageUser | null;
  /** Conteúdo principal. String é tratada como HTML confiável; prefira `html\`...\``. */
  body: SafeHtml | string;
  /** Status HTTP da resposta (padrão 200). Usado por `sendPage`. */
  status?: number;
}

const LOGOUT_BUTTON = html`<form method="post" action="/logout" data-testid="nav-logout"><button type="submit">Sair</button></form>`;

/** Links da navbar por papel (F02): sempre "Vitrine"; o resto depende de quem está logado. */
function navLinks(user: PageUser | null | undefined): SafeHtml {
  if (!user) {
    return html`<a href="/login" data-testid="nav-login">Entrar</a><a href="/signup" data-testid="nav-signup">Criar conta</a>`;
  }
  const area =
    user.role === 'organizer'
      ? html`<a href="/org" data-testid="nav-org">Meus eventos</a>`
      : html`<a href="/me/tickets" data-testid="nav-tickets">Meus ingressos</a>`;
  return html`<span class="nav-user" data-testid="nav-user">${user.name}</span>${area}${LOGOUT_BUTTON}`;
}

export function renderNav(user: PageUser | null | undefined): SafeHtml {
  return html`<nav class="nav">
    <a class="brand" href="/">Catraca</a>
    <span class="nav-links"><a href="/" data-testid="nav-storefront">Vitrine</a>${navLinks(user)}</span>
  </nav>`;
}

const STYLE = `
  body { font-family: system-ui, sans-serif; margin: 0; color: #1d1d1f; background: #fafafa; }
  .nav { display: flex; justify-content: space-between; align-items: center; padding: 12px 24px; background: #1d3557; }
  .nav a, .nav span { color: #fff; text-decoration: none; margin-left: 16px; }
  .nav .brand { font-weight: 700; margin-left: 0; }
  .nav form { display: inline; margin-left: 16px; }
  .nav button { background: none; border: 1px solid #fff; color: #fff; border-radius: 4px; cursor: pointer; }
  main { max-width: 880px; margin: 24px auto; padding: 0 16px; }
  .error { color: #b00020; }
  .flash { padding: 8px 12px; background: #e8f4ea; border-radius: 4px; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #ddd; }
  label { display: block; margin: 8px 0 4px; }
`;

export function renderPage({ title, user, body }: PageOptions): string {
  const content = body instanceof SafeHtml ? body : raw(body);
  return (
    '<!doctype html>' +
    html`<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title === 'Catraca' ? title : `${title} · Catraca`}</title>
  <style>${raw(STYLE)}</style>
</head>
<body>
  ${renderNav(user)}
  <main>
    ${content}
  </main>
</body>
</html>`.value
  );
}

export function sendPage(reply: FastifyReply, options: PageOptions): FastifyReply {
  return reply
    .code(options.status ?? 200)
    .type('text/html; charset=utf-8')
    .send(renderPage(options));
}
