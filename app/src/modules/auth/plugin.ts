/**
 * Sessão (F02): hook `onRequest` que lê o cookie `sid` e preenche `request.user` em toda a aplicação.
 * Registrado com `fastify-plugin` para não ficar encapsulado: vale para as rotas de todas as features e para o 404.
 */
import type { FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { getSessionUser, type SessionUser } from './service.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Usuário logado (`null` para visitante). Preenchido pelo plugin de sessão de F02. */
    user: SessionUser | null;
  }
}

export const SESSION_COOKIE = 'sid';

/** Grava o cookie de sessão (`httpOnly`, `SameSite=Lax`, sem `secure`: ambiente local). */
export function setSessionCookie(reply: FastifyReply, sid: string, expiresAt: Date): void {
  reply.setCookie(SESSION_COOKIE, sid, { httpOnly: true, sameSite: 'lax', path: '/', expires: expiresAt });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/' });
}

export default fp(
  async (app) => {
    app.decorateRequest('user', null);

    app.addHook('onRequest', async (request) => {
      const sid = request.cookies[SESSION_COOKIE];
      request.user = sid ? await getSessionUser(app.pool, sid) : null;
    });
  },
  { name: 'catraca-auth-session', dependencies: ['@fastify/cookie'] },
);
