/**
 * Página de gestão do evento `/org/events/:id` (F03, P3.3, R04) composta por seções registradas.
 *
 * Outras features adicionam a sua seção sem editar este arquivo, por exemplo no plugin de rotas:
 *
 *   registerManagementSection({ id: 'checkin', order: 60, render: (ctx) => html`<h2>Check-in</h2>…` });
 *
 * O registro é idempotente por `id` (registrar de novo substitui), então pode ser chamado a cada `buildApp`.
 * Ordem combinada (arquitetura §8): details 10 · edit 20 · publish 30 · cancel 40 (F07) · checkin 60 · panel 70 (F06).
 *
 * Flash: por padrão a página mostra `ctx.flash` no topo, com `data-testid` = `flash.testid` (ou `flash-error`/`flash-info`).
 * Se `flash.section` for o id de uma seção, o topo não mostra nada e essa seção é responsável por exibi-lo.
 *
 * Dados assíncronos (ex.: o painel de F06 consulta o banco): a seção declara `load(ctx)`; `sendManagementPage`
 * chama todos os `load` antes de renderizar e entrega cada resultado em `ctx.data[id]`. O `render` continua síncrono.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { formatDateTimeBR } from '../../lib/dates.js';
import { html, renderPage, sendPage, type SafeHtml, type PageUser } from '../../lib/html.js';
import { formatBRL } from '../../lib/money.js';
import { EVENT_STATUS_LABEL, type EventRecord } from './repo.js';
import type { EventFieldErrors, EventFormValues } from './validation.js';
import { eventToFormValues, renderEventFields } from './views.js';

export interface ManagementFlash {
  kind: 'error' | 'info';
  /** Texto exato exibido. */
  message: string;
  /** `data-testid` do elemento da mensagem (padrão `flash-error` / `flash-info`). */
  testid?: string;
  /** Id da seção que exibe este flash (o topo da página então não o mostra). */
  section?: string;
}

export interface ManagementContext {
  /** Evento já verificado como do organizador logado. */
  event: EventRecord;
  organizer: PageUser;
  flash?: ManagementFlash;
  request: FastifyRequest;
  /** Formulário de edição re-renderizado após erro de validação (F03). */
  editForm?: { values: EventFormValues; errors: EventFieldErrors };
  /** Resultado do `load` de cada seção, por id (preenchido por `loadManagementData`/`sendManagementPage`). */
  data?: Record<string, unknown>;
}

export interface ManagementSection {
  /** Identificador único; registrar de novo com o mesmo id substitui a seção. */
  id: string;
  /** Posição na página (menor primeiro). */
  order: number;
  /** Opcional: carrega dados (ex.: consultas) antes do render; o resultado fica em `ctx.data[id]`. */
  load?(ctx: ManagementContext): Promise<unknown>;
  /** HTML da seção (use `html\`...\``), ou `null` para omiti-la neste contexto. */
  render(ctx: ManagementContext): SafeHtml | null | undefined;
}

const sections = new Map<string, ManagementSection>();

/** Registra (ou substitui, pelo `id`) uma seção da página de gestão. */
export function registerManagementSection(section: ManagementSection): void {
  sections.set(section.id, section);
}

/** Seções registradas, na ordem de exibição. */
export function listManagementSections(): ManagementSection[] {
  return [...sections.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

function renderFlash(flash: ManagementFlash | undefined): SafeHtml | '' {
  if (!flash || flash.section) return '';
  if (flash.kind === 'error') {
    return html`<p class="error" role="alert" data-testid="${flash.testid ?? 'flash-error'}">${flash.message}</p>`;
  }
  return html`<p class="flash" data-testid="${flash.testid ?? 'flash-info'}">${flash.message}</p>`;
}

/** Corpo da página de gestão (sem o layout): título, flash e as seções na ordem. */
export function renderManagementBody(ctx: ManagementContext): SafeHtml {
  const rendered = listManagementSections()
    .map((s) => ({ id: s.id, content: s.render(ctx) }))
    .filter((s): s is { id: string; content: SafeHtml } => !!s.content && s.content.value.trim() !== '');
  return html`<p><a href="/org">← Meus eventos</a></p>
    <h1 data-testid="event-title">${ctx.event.name}</h1>
    ${renderFlash(ctx.flash)}
    ${rendered.map((s) => html`<section class="mgmt-section" data-section="${s.id}">${s.content}</section>`)}`;
}

/**
 * Roda o `load` das seções que o têm (em paralelo) e devolve o contexto com `data[id]` preenchido.
 * Dados já presentes em `ctx.data` são mantidos (quem chama pode pré-carregar).
 */
export async function loadManagementData(ctx: ManagementContext): Promise<ManagementContext> {
  const data: Record<string, unknown> = { ...ctx.data };
  await Promise.all(
    listManagementSections()
      .filter((s) => s.load && !(s.id in data))
      .map(async (s) => {
        data[s.id] = await s.load!(ctx);
      }),
  );
  return { ...ctx, data };
}

/** Documento HTML completo da página de gestão (síncrono: chame `loadManagementData` antes, se precisar dos dados). */
export function renderManagementPage(ctx: ManagementContext): string {
  return renderPage({ title: ctx.event.name, user: ctx.request.user, body: renderManagementBody(ctx) });
}

/** Carrega os dados das seções e responde com a página de gestão (status padrão 200; 422/409 para erros de regra). */
export async function sendManagementPage(
  reply: FastifyReply,
  ctx: ManagementContext,
  status = 200,
): Promise<FastifyReply> {
  const loaded = await loadManagementData(ctx);
  return sendPage(reply, {
    title: ctx.event.name,
    user: ctx.request.user,
    status,
    body: renderManagementBody(loaded),
  });
}

// --- seções de F03 ---

registerManagementSection({
  id: 'details',
  order: 10,
  render: ({ event }) => html`<h2>Dados do evento</h2>
    <dl>
      <dt>Status</dt><dd><span data-testid="event-status">${EVENT_STATUS_LABEL[event.status]}</span></dd>
      <dt>Nome</dt><dd data-testid="event-name">${event.name}</dd>
      <dt>Data e hora</dt><dd data-testid="event-starts-at">${formatDateTimeBR(event.startsAt)}</dd>
      <dt>Local</dt><dd data-testid="event-venue">${event.venue}</dd>
      <dt>Lotação</dt><dd data-testid="event-capacity">${event.capacity}</dd>
      <dt>Preço</dt><dd data-testid="event-price">${formatBRL(event.priceCents)}</dd>
    </dl>`,
});

registerManagementSection({
  id: 'edit',
  order: 20,
  render: ({ event, editForm }) => {
    if (event.status === 'cancelled') return null;
    const values = editForm?.values ?? eventToFormValues(event);
    return html`<h2>Editar evento</h2>
      <form method="post" action="/org/events/${event.id}" data-testid="edit-form">
        ${renderEventFields(values, editForm?.errors, 'edit')}
        <p><button type="submit">Salvar alterações</button></p>
      </form>`;
  },
});

registerManagementSection({
  id: 'publish',
  order: 30,
  render: ({ event }) => {
    if (event.status !== 'draft') return null;
    return html`<h2>Publicação</h2>
      <p>O evento está em rascunho e não aparece na vitrine.</p>
      <form method="post" action="/org/events/${event.id}/publish" data-testid="publish-form">
        <button type="submit">Publicar</button>
      </form>`;
  },
});
