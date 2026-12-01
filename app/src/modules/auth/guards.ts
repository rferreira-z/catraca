/**
 * Guardas de acesso (F02, arquitetura §8). Use como `preHandler` nas rotas:
 *
 *   app.get('/org/events/new', { preHandler: requireOrganizer }, handler)
 *
 * Visitante → `303 → /login`. Papel errado → `403` com a mensagem exata da arquitetura.
 * Dependem de `request.user`, preenchido pelo plugin de sessão (`auth/plugin.ts`).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { html, sendPage } from '../../lib/html.js';
import type { Role } from './service.js';

export type Guard = (request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | undefined>;

export const FORBIDDEN_MESSAGES: Record<Role, string> = {
  organizer: 'Acesso restrito a organizadores',
  participant: 'Acesso restrito a participantes',
};

function redirectToLogin(reply: FastifyReply): FastifyReply {
  return reply.redirect('/login', 303);
}

function forbidden(request: FastifyRequest, reply: FastifyReply, message: string): FastifyReply {
  return sendPage(reply, {
    title: 'Acesso negado',
    status: 403,
    user: request.user,
    body: html`<h1>Acesso negado</h1><p class="error" data-testid="forbidden">${message}</p>`,
  });
}

function requireRole(role: Role): Guard {
  return async (request, reply) => {
    if (!request.user) return redirectToLogin(reply);
    if (request.user.role !== role) return forbidden(request, reply, FORBIDDEN_MESSAGES[role]);
    return undefined;
  };
}

/** Qualquer usuário logado; visitante → `303 → /login`. */
export const requireUser: Guard = async (request, reply) => {
  if (!request.user) return redirectToLogin(reply);
  return undefined;
};

/** Só organizador; participante → `403` "Acesso restrito a organizadores". */
export const requireOrganizer: Guard = requireRole('organizer');

/** Só participante; organizador → `403` "Acesso restrito a participantes". */
export const requireParticipant: Guard = requireRole('participant');
