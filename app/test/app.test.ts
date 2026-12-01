import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createTestApp, getTestPool, testConfig } from './helpers.js';

describe('app', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
  });

  it('GET /health → 200 {status:"ok"}', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET / responde a vitrine (F04 substituiu o placeholder de F01)', async () => {
    const res = await app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Catraca');
    expect(res.body).toContain('<h1>Vitrine</h1>');
  });

  it('rota inexistente → 404 em HTML com o layout', async () => {
    const res = await app.inject({ method: 'GET', url: '/nao-existe' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('Página não encontrada');
    expect(res.body).toContain('<!doctype html>');
  });

  it('decora app.pool e app.config', async () => {
    expect(app.config.partnerApiKey).toBe('catraca-parceiro-dev-123');
    const { rows } = await app.pool.query('SELECT 1 AS one');
    expect(rows[0].one).toBe(1);
  });
});

describe('buildApp', () => {
  it('registra formbody e cookie para os módulos das features', async () => {
    const app = buildApp({ config: testConfig(), pool: getTestPool() });
    app.post('/__eco', async (request, reply) => {
      reply.setCookie('x', 'y', { path: '/' });
      return { body: request.body, cookies: request.cookies };
    });
    await app.ready();
    const res = await app.inject({
      method: 'POST',
      url: '/__eco',
      payload: 'a=1&b=x',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'sid=abc' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ body: { a: '1', b: 'x' }, cookies: { sid: 'abc' } });
    expect(String(res.headers['set-cookie'])).toContain('x=y');
    await app.close();
  });
});
