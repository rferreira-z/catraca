import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  cookieFrom,
  createTestApp,
  getTestPool,
  loginAs,
  postForm,
  resetDb,
  SEED,
  SEED_USERS,
  signupAs,
} from './helpers.js';

let app: FastifyInstance;

beforeAll(async () => {
  app = await createTestApp();
});
afterAll(async () => {
  await app.close();
});
beforeEach(async () => {
  await resetDb();
});

async function countUsers(email: string): Promise<number> {
  const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM users WHERE email = $1', [email]);
  return rows[0].n;
}

function setCookieHeader(res: { headers: Record<string, unknown> }): string {
  const h = res.headers['set-cookie'];
  return Array.isArray(h) ? h.join('\n') : String(h ?? '');
}

describe('GET /signup e /login', () => {
  it('mostram os formulários com os campos da arquitetura §8', async () => {
    const signup = await app.inject({ method: 'GET', url: '/signup' });
    expect(signup.statusCode).toBe(200);
    for (const field of ['name="name"', 'name="email"', 'name="password"']) expect(signup.body).toContain(field);
    expect(signup.body).toContain('action="/signup"');

    const login = await app.inject({ method: 'GET', url: '/login' });
    expect(login.statusCode).toBe(200);
    expect(login.body).toContain('name="email"');
    expect(login.body).toContain('name="password"');
    expect(login.body).toContain('action="/login"');
  });
});

describe('POST /signup (F02-AC01)', () => {
  it('cria participante, abre sessão e redireciona 303 → /; a vitrine mostra a navbar logada', async () => {
    const res = await postForm(app, '/signup', { name: 'Nova', email: 'nova@ex.com', password: 'segredo1' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    const cookie = cookieFrom(res.headers['set-cookie']);
    expect(cookie).toMatch(/^sid=[A-Za-z0-9_-]{43}$/);

    const { rows } = await getTestPool().query("SELECT role FROM users WHERE email = 'nova@ex.com'");
    expect(rows).toEqual([{ role: 'participant' }]);

    const home = await app.inject({ method: 'GET', url: '/', headers: { cookie } });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('Meus ingressos');
    expect(home.body).toContain('Sair');
    expect(home.body).toContain('Nova');
    expect(home.body).not.toContain('Criar conta');
  });

  it('e-mail duplicado → 422 "E-mail já cadastrado", sem conta nova', async () => {
    await signupAs(app, { email: 'nova@ex.com' });
    const res = await postForm(app, '/signup', { name: 'Outra', email: 'NOVA@ex.com', password: 'segredo2' });
    expect(res.statusCode).toBe(422);
    expect(res.body).toContain('E-mail já cadastrado');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await countUsers('nova@ex.com')).toBe(1);

    const seed = await postForm(app, '/signup', { name: 'X', email: SEED.participant.email, password: 'segredo1' });
    expect(seed.statusCode).toBe(422);
    expect(seed.body).toContain('E-mail já cadastrado');
  });

  it('campos inválidos → 422 com mensagem no formulário e valores preservados (exceto senha)', async () => {
    const badEmail = await postForm(app, '/signup', { name: 'Fulano', email: 'xx', password: 'segredo1' });
    expect(badEmail.statusCode).toBe(422);
    expect(badEmail.body).toContain('E-mail inválido');
    expect(badEmail.body).toContain('value="Fulano"');
    expect(badEmail.body).toContain('value="xx"');
    expect(badEmail.body).not.toContain('segredo1');
    expect(await countUsers('xx')).toBe(0);

    const shortPass = await postForm(app, '/signup', { name: 'Fulano', email: 'curta@ex.com', password: '1' });
    expect(shortPass.statusCode).toBe(422);
    expect(shortPass.body).toContain('A senha precisa ter pelo menos 6 caracteres');
    expect(await countUsers('curta@ex.com')).toBe(0);

    const noName = await postForm(app, '/signup', { name: '', email: 'semnome@ex.com', password: 'segredo1' });
    expect(noName.statusCode).toBe(422);
    expect(noName.body).toContain('Informe o nome');
    expect(await countUsers('semnome@ex.com')).toBe(0);

    const onlyEmail = await postForm(app, '/signup', { email: 'xx' });
    expect(onlyEmail.statusCode).toBe(422);

    const empty = await app.inject({ method: 'POST', url: '/signup' });
    expect(empty.statusCode).toBe(422);
  });

  it('escapa os valores devolvidos ao formulário', async () => {
    const res = await postForm(app, '/signup', { name: '<script>x</script>', email: 'a"b', password: '1' });
    expect(res.statusCode).toBe(422);
    expect(res.body).not.toContain('<script>x</script>');
    expect(res.body).toContain('&lt;script&gt;');
    expect(res.body).toContain('value="a&quot;b"');
  });
});

describe('POST /login (F02-AC02)', () => {
  it('participante da seed → 303 / com cookie sid httpOnly, SameSite=Lax, path /', async () => {
    const res = await postForm(app, '/login', { email: SEED.participant.email, password: 'catraca123' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    const header = setCookieHeader(res);
    expect(header).toMatch(/^sid=[A-Za-z0-9_-]{43};/);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain('Path=/');
    expect(header).toContain('Expires=');
    expect(header).not.toContain('Secure');

    const { rows } = await getTestPool().query(
      `SELECT s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1`,
      [SEED.participant.email],
    );
    expect(rows).toHaveLength(1);
  });

  it('todas as contas da seed entram: organizadores → /org (200 "Meus eventos"), participante → / (CF-01)', async () => {
    for (const user of SEED_USERS) {
      const res = await postForm(app, '/login', { email: user.email, password: user.password });
      expect(res.statusCode, user.email).toBe(303);
      if (user.role === 'organizer') {
        expect(res.headers.location).toBe('/org');
        const org = await app.inject({
          method: 'GET',
          url: '/org',
          headers: { cookie: cookieFrom(res.headers['set-cookie']) },
        });
        expect(org.statusCode).toBe(200);
        expect(org.body).toContain('Meus eventos');
      } else {
        expect(res.headers.location).toBe('/');
      }
    }
  });

  it('e-mail com caixa/espaços diferentes também entra', async () => {
    const res = await postForm(app, '/login', { email: '  ORGANIZADOR.A@catraca.dev ', password: 'catraca123' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/org');
  });

  it('senha errada ou e-mail inexistente → 401 "E-mail ou senha inválidos", sem sessão', async () => {
    for (const fields of [
      { email: SEED.participant.email, password: 'errada' },
      { email: 'ninguem@ex.com', password: 'catraca123' },
      { email: SEED.organizerA.email, password: '' },
    ]) {
      const res = await postForm(app, '/login', fields);
      expect(res.statusCode).toBe(401);
      expect(res.body).toContain('E-mail ou senha inválidos');
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    const missing = await app.inject({ method: 'POST', url: '/login' });
    expect(missing.statusCode).toBe(401);
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM sessions');
    expect(rows[0].n).toBe(0);
  });

  it('re-renderiza o formulário com o e-mail digitado e sem a senha', async () => {
    const res = await postForm(app, '/login', { email: 'quem@ex.com', password: 'senhaerrada' });
    expect(res.body).toContain('value="quem@ex.com"');
    expect(res.body).not.toContain('senhaerrada');
  });

  it('login com sessão anterior no navegador descarta a sessão antiga', async () => {
    const old = await loginAs(app, SEED.participant.email, 'catraca123');
    const res = await postForm(app, '/login', { email: SEED.organizerA.email, password: 'catraca123' }, old);
    expect(res.statusCode).toBe(303);
    const org = await app.inject({ method: 'GET', url: '/org', headers: { cookie: old } });
    expect(org.statusCode).toBe(303);
    expect(org.headers.location).toBe('/login');
  });
});

describe('POST /logout (F02-AC02)', () => {
  it('encerra a sessão: 303 → /, cookie limpo, e o mesmo sid não vale mais', async () => {
    const cookie = await loginAs(app, SEED.organizerA.email, 'catraca123');
    const before = await app.inject({ method: 'GET', url: '/org', headers: { cookie } });
    expect(before.statusCode).toBe(200);

    const res = await postForm(app, '/logout', {}, cookie);
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
    expect(setCookieHeader(res)).toMatch(/^sid=;/);

    const after = await app.inject({ method: 'GET', url: '/org', headers: { cookie } });
    expect(after.statusCode).toBe(303);
    expect(after.headers.location).toBe('/login');
    const { rows } = await getTestPool().query('SELECT count(*)::int AS n FROM sessions');
    expect(rows[0].n).toBe(0);

    const home = await app.inject({ method: 'GET', url: '/', headers: { cookie } });
    expect(home.body).toContain('Entrar');
    expect(home.body).not.toContain('Sair');
  });

  it('sem sessão também responde 303 → /', async () => {
    const res = await app.inject({ method: 'POST', url: '/logout' });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/');
  });
});

describe('sessão', () => {
  it('cookie de sessão expirada é tratado como visitante', async () => {
    const cookie = await loginAs(app, SEED.organizerA.email, 'catraca123');
    await getTestPool().query("UPDATE sessions SET expires_at = now() - interval '1 second'");
    const res = await app.inject({ method: 'GET', url: '/org', headers: { cookie } });
    expect(res.statusCode).toBe(303);
    expect(res.headers.location).toBe('/login');
  });

  it('respeita SESSION_TTL_HOURS', async () => {
    const short = await createTestApp({ sessionTtlHours: 1 });
    try {
      await loginAs(short, SEED.participant.email, 'catraca123');
      const { rows } = await getTestPool().query(
        "SELECT extract(epoch FROM expires_at - now())::int AS s FROM sessions",
      );
      expect(rows[0].s).toBeGreaterThan(3500);
      expect(rows[0].s).toBeLessThanOrEqual(3600);
    } finally {
      await short.close();
    }
  });
});
