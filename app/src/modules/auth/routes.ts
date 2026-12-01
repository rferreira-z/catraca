/**
 * Rotas de conta (F02, arquitetura §8): `/signup`, `/login`, `/logout` e o placeholder de `/org`
 * (F03 substitui o conteúdo de "Meus eventos").
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { html, sendPage } from '../../lib/html.js';
import { requireOrganizer } from './guards.js';
import { clearSessionCookie, SESSION_COOKIE, setSessionCookie } from './plugin.js';
import {
  authenticate,
  createParticipant,
  createSession,
  destroySession,
  MESSAGES,
  PASSWORD_MIN_LENGTH,
  type SessionUser,
  type SignupErrors,
} from './service.js';

type FormBody = Record<string, unknown>;

function formBody(request: FastifyRequest): FormBody {
  const body = request.body;
  return body && typeof body === 'object' ? (body as FormBody) : {};
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function fieldError(message: string | undefined) {
  return message ? html`<p class="error" data-testid="field-error">${message}</p>` : '';
}

/** Destino após login/cadastro, por papel. */
export function homeFor(user: SessionUser): string {
  return user.role === 'organizer' ? '/org' : '/';
}

/** Troca a sessão do navegador pela do usuário (descarta a anterior, se houver). */
async function startSession(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, user: SessionUser) {
  await destroySession(app.pool, request.cookies[SESSION_COOKIE]);
  const session = await createSession(app.pool, user.id, app.config.sessionTtlHours);
  setSessionCookie(reply, session.id, session.expiresAt);
}

interface SignupView {
  name?: string;
  email?: string;
  errors?: SignupErrors;
}

function signupForm({ name = '', email = '', errors = {} }: SignupView) {
  return html`<h1>Criar conta</h1>
    <form method="post" action="/signup" data-testid="signup-form">
      <label for="name">Nome</label>
      <input id="name" name="name" value="${name}" required>
      ${fieldError(errors.name)}
      <label for="email">E-mail</label>
      <input id="email" name="email" type="email" value="${email}" required>
      ${fieldError(errors.email)}
      <label for="password">Senha (mínimo ${PASSWORD_MIN_LENGTH} caracteres)</label>
      <input id="password" name="password" type="password" minlength="${PASSWORD_MIN_LENGTH}" required>
      ${fieldError(errors.password)}
      <p><button type="submit">Criar conta</button></p>
    </form>
    <p>Já tem conta? <a href="/login">Entrar</a></p>`;
}

function loginForm({ email = '', error }: { email?: string; error?: string }) {
  return html`<h1>Entrar</h1>
    ${error ? html`<p class="error" data-testid="form-error">${error}</p>` : ''}
    <form method="post" action="/login" data-testid="login-form">
      <label for="email">E-mail</label>
      <input id="email" name="email" type="email" value="${email}" required>
      <label for="password">Senha</label>
      <input id="password" name="password" type="password" required>
      <p><button type="submit">Entrar</button></p>
    </form>
    <p>Não tem conta? <a href="/signup">Criar conta</a></p>`;
}

export default async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/signup', async (request, reply) =>
    sendPage(reply, { title: 'Criar conta', user: request.user, body: signupForm({}) }),
  );

  app.post('/signup', async (request, reply) => {
    const body = formBody(request);
    const result = await createParticipant(app.pool, body);
    if (!result.ok) {
      return sendPage(reply, {
        title: 'Criar conta',
        status: 422,
        user: request.user,
        body: signupForm({ name: str(body.name), email: str(body.email), errors: result.errors }),
      });
    }
    await startSession(app, request, reply, result.user);
    return reply.redirect('/', 303);
  });

  app.get('/login', async (request, reply) =>
    sendPage(reply, { title: 'Entrar', user: request.user, body: loginForm({}) }),
  );

  app.post('/login', async (request, reply) => {
    const body = formBody(request);
    const user = await authenticate(app.pool, body.email, body.password);
    if (!user) {
      return sendPage(reply, {
        title: 'Entrar',
        status: 401,
        user: request.user,
        body: loginForm({ email: str(body.email), error: MESSAGES.invalidCredentials }),
      });
    }
    await startSession(app, request, reply, user);
    return reply.redirect(homeFor(user), 303);
  });

  app.post('/logout', async (request, reply) => {
    await destroySession(app.pool, request.cookies[SESSION_COOKIE]);
    clearSessionCookie(reply);
    return reply.redirect('/', 303);
  });

  // Placeholder da área do organizador: F03 substitui pelo conteúdo real de "Meus eventos".
  app.get('/org', { preHandler: requireOrganizer }, async (request, reply) =>
    sendPage(reply, {
      title: 'Meus eventos',
      user: request.user,
      body: html`<h1>Meus eventos</h1><p>Você ainda não tem eventos.</p>`,
    }),
  );
}
