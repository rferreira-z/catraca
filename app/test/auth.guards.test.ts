import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { requireOrganizer, requireParticipant, requireUser } from '../src/modules/auth/guards.js';
import { getTestPool, loginAs, resetDb, SEED, testConfig } from './helpers.js';

let app: FastifyInstance;
let participant: string;
let organizer: string;

beforeAll(async () => {
  await resetDb();
  // App real + rotas de teste num plugin encapsulado (como as features futuras registram as suas).
  app = buildApp({ config: testConfig(), pool: getTestPool() });
  app.register(async (scope) => {
    scope.get('/__participante', { preHandler: requireParticipant }, async (request) => ({ user: request.user }));
    scope.get('/__logado', { preHandler: requireUser }, async (request) => ({ user: request.user }));
    scope.post('/__org', { preHandler: requireOrganizer }, async () => ({ ok: true }));
    scope.get('/__quem', async (request) => ({ user: request.user }));
  });
  await app.ready();
  participant = await loginAs(app, SEED.participant.email, 'catraca123');
  organizer = await loginAs(app, SEED.organizerA.email, 'catraca123');
});
afterAll(async () => {
  await app.close();
});

describe('requireOrganizer em GET /org (F02-AC03, R13)', () => {
  it('visitante → 303 /login', async () => {
    const res = await app.inject({ method: 'GET', url: '/org' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/login');
  });

  it('participante → 403 "Acesso restrito a organizadores", sem conteúdo da área', async () => {
    const res = await app.inject({ method: 'GET', url: '/org', headers: { cookie: participant } });
    expect(res.statusCode).toBe(403);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Acesso restrito a organizadores');
    expect(res.body).not.toContain('<h1>Meus eventos</h1>');
  });

  it('organizador → 200 "Meus eventos"', async () => {
    const res = await app.inject({ method: 'GET', url: '/org', headers: { cookie: organizer } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h1>Meus eventos</h1>');
  });

  it('vale também para POST (guarda roda antes do handler)', async () => {
    const visitor = await app.inject({ method: 'POST', url: '/__org' });
    expect(visitor.statusCode).toBe(303);
    expect(visitor.headers.location).toBe('/login');
    const p = await app.inject({ method: 'POST', url: '/__org', headers: { cookie: participant } });
    expect(p.statusCode).toBe(403);
    const o = await app.inject({ method: 'POST', url: '/__org', headers: { cookie: organizer } });
    expect(o.json()).toEqual({ ok: true });
  });
});

describe('requireParticipant', () => {
  it('visitante → 303 /login; organizador → 403 "Acesso restrito a participantes"; participante passa', async () => {
    const visitor = await app.inject({ method: 'GET', url: '/__participante' });
    expect(visitor.statusCode).toBe(303);
    expect(visitor.headers.location).toBe('/login');

    const org = await app.inject({ method: 'GET', url: '/__participante', headers: { cookie: organizer } });
    expect(org.statusCode).toBe(403);
    expect(org.body).toContain('Acesso restrito a participantes');

    const ok = await app.inject({ method: 'GET', url: '/__participante', headers: { cookie: participant } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toMatchObject({ email: SEED.participant.email, role: 'participant' });
  });
});

describe('requireUser', () => {
  it('visitante → 303 /login; qualquer logado passa', async () => {
    const visitor = await app.inject({ method: 'GET', url: '/__logado' });
    expect(visitor.statusCode).toBe(303);
    expect(visitor.headers.location).toBe('/login');
    for (const cookie of [participant, organizer]) {
      const res = await app.inject({ method: 'GET', url: '/__logado', headers: { cookie } });
      expect(res.statusCode).toBe(200);
    }
  });
});

describe('request.user (plugin de sessão global)', () => {
  it('é preenchido em rotas de plugins encapsulados e é null para visitante ou sid inválido', async () => {
    const who = await app.inject({ method: 'GET', url: '/__quem', headers: { cookie: organizer } });
    expect(who.json().user).toMatchObject({ email: SEED.organizerA.email, role: 'organizer', name: SEED.organizerA.name });
    expect(who.json().user).not.toHaveProperty('password_hash');

    expect((await app.inject({ method: 'GET', url: '/__quem' })).json()).toEqual({ user: null });
    const bogus = await app.inject({ method: 'GET', url: '/__quem', headers: { cookie: 'sid=inventado' } });
    expect(bogus.json()).toEqual({ user: null });
  });

  it('a página 404 também mostra a navbar do usuário logado', async () => {
    const res = await app.inject({ method: 'GET', url: '/nao-existe', headers: { cookie: participant } });
    expect(res.statusCode).toBe(404);
    expect(res.body).toContain('Meus ingressos');
  });
});

describe('navbar por papel (arquitetura §8)', () => {
  it('visitante: Vitrine, Entrar e Criar conta', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.body).toContain('href="/"');
    expect(res.body).toContain('Vitrine');
    expect(res.body).toContain('<a href="/login" data-testid="nav-login">Entrar</a>');
    expect(res.body).toContain('<a href="/signup" data-testid="nav-signup">Criar conta</a>');
    expect(res.body).not.toContain('Meus ingressos');
    expect(res.body).not.toContain('Meus eventos');
    expect(res.body).not.toContain('Sair');
  });

  it('participante: Meus ingressos e Sair (POST /logout)', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { cookie: participant } });
    expect(res.body).toContain('<a href="/me/tickets" data-testid="nav-tickets">Meus ingressos</a>');
    expect(res.body).toMatch(/<form method="post" action="\/logout"[^>]*><button type="submit">Sair<\/button><\/form>/);
    expect(res.body).toContain('Vitrine');
    expect(res.body).not.toContain('Meus eventos');
    expect(res.body).not.toContain('Entrar');
    expect(res.body).not.toContain('Criar conta');
  });

  it('organizador: Meus eventos e Sair', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { cookie: organizer } });
    expect(res.body).toContain('<a href="/org" data-testid="nav-org">Meus eventos</a>');
    expect(res.body).toContain('Sair');
    expect(res.body).toContain('Vitrine');
    expect(res.body).not.toContain('Meus ingressos');
    expect(res.body).not.toContain('Entrar');
  });
});
