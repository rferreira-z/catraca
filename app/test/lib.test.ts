import { describe, expect, it } from 'vitest';
import { escapeHtml, html, raw, renderPage } from '../src/lib/html.js';
import { formatBRL, parseReais } from '../src/lib/money.js';
import { formatDateTimeBR, parseLocalDateTime, toInputValue, toIsoBR } from '../src/lib/dates.js';
import { newId, randomString } from '../src/lib/ids.js';
import { isEmail, normalizeEmail } from '../src/lib/validation.js';
import { loadConfig } from '../src/config.js';

describe('lib/html', () => {
  it('escapa os caracteres especiais', () => {
    expect(escapeHtml(`<script>alert("x") & 'y'</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;',
    );
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(42)).toBe('42');
  });

  it('html`` escapa interpolações, mas não SafeHtml nem raw()', () => {
    const name = '<b>Show</b>';
    const out = html`<p>${name}</p>${raw('<hr>')}${html`<i>${'&'}</i>`}`;
    expect(out.value).toBe('<p>&lt;b&gt;Show&lt;/b&gt;</p><hr><i>&amp;</i>');
  });

  it('html`` junta listas e ignora null/undefined/false', () => {
    const items = ['a<', 'b'].map((x) => html`<li>${x}</li>`);
    expect(html`<ul>${items}${null}${undefined}${false}</ul>`.value).toBe('<ul><li>a&lt;</li><li>b</li></ul>');
  });

  it('renderPage monta documento com título escapado, navbar e corpo', () => {
    const page = renderPage({ title: 'A & B', body: html`<h1>Oi</h1>` });
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('<title>A &amp; B · Catraca</title>');
    expect(page).toContain('<h1>Oi</h1>');
    expect(page).toContain('href="/"');
  });

  it('renderPage aceita usuário logado (ponto de extensão da navbar)', () => {
    const page = renderPage({
      title: 'X',
      user: { id: 'usr_1', name: 'Ana <3', email: 'ana@x.dev', role: 'participant' },
      body: '<p>ok</p>',
    });
    expect(page).toContain('Ana &lt;3');
    expect(page).toContain('<p>ok</p>');
  });
});

describe('lib/money', () => {
  it('formatBRL', () => {
    expect(formatBRL(35000)).toBe('R$ 350,00');
    expect(formatBRL(0)).toBe('R$ 0,00');
    expect(formatBRL(5)).toBe('R$ 0,05');
    expect(formatBRL(123456)).toBe('R$ 1.234,56');
    expect(formatBRL(100000000)).toBe('R$ 1.000.000,00');
  });

  it('parseReais aceita os formatos da arquitetura', () => {
    expect(parseReais('100')).toBe(10000);
    expect(parseReais('100,00')).toBe(10000);
    expect(parseReais('100.00')).toBe(10000);
    expect(parseReais('100,5')).toBe(10050);
    expect(parseReais(' 49,90 ')).toBe(4990);
    expect(parseReais('1.234,56')).toBe(123456);
    expect(parseReais('R$ 12,00')).toBe(1200);
    expect(parseReais('0')).toBe(0);
  });

  it('parseReais rejeita entradas inválidas', () => {
    for (const bad of ['', 'abc', '10,000', '-5', '1,2,3', '10.', ',50', undefined, null]) {
      expect(parseReais(bad as string)).toBeNull();
    }
  });
});

describe('lib/dates', () => {
  it('parseLocalDateTime interpreta em -03:00', () => {
    const d = parseLocalDateTime('2026-12-05T21:00');
    expect(d?.toISOString()).toBe('2026-12-06T00:00:00.000Z');
  });

  it('parseLocalDateTime rejeita formato e datas inexistentes', () => {
    expect(parseLocalDateTime('2026-02-30T10:00')).toBeNull();
    expect(parseLocalDateTime('2026-12-05 21:00')).toBeNull();
    expect(parseLocalDateTime('2026-12-05T25:00')).toBeNull();
    expect(parseLocalDateTime('')).toBeNull();
    expect(parseLocalDateTime(undefined)).toBeNull();
  });

  it('toIsoBR, toInputValue e formatDateTimeBR usam -03:00', () => {
    const d = new Date('2026-12-06T00:00:00.000Z');
    expect(toIsoBR(d)).toBe('2026-12-05T21:00:00-03:00');
    expect(toInputValue(d)).toBe('2026-12-05T21:00');
    expect(formatDateTimeBR(d)).toBe('05/12/2026 21:00');
  });

  it('ida e volta preserva o valor do input', () => {
    expect(toInputValue(parseLocalDateTime('2027-01-01T00:30')!)).toBe('2027-01-01T00:30');
  });
});

describe('lib/ids e validation', () => {
  it('newId gera prefixo + base36 do tamanho pedido', () => {
    expect(newId('evt', 8)).toMatch(/^evt_[0-9a-z]{8}$/);
    expect(newId('tkt', 10)).toMatch(/^tkt_[0-9a-z]{10}$/);
    const many = new Set(Array.from({ length: 1000 }, () => newId('usr', 10)));
    expect(many.size).toBe(1000);
  });

  it('randomString respeita o alfabeto', () => {
    expect(randomString(64, 'AB')).toMatch(/^[AB]{64}$/);
  });

  it('isEmail e normalizeEmail', () => {
    expect(isEmail('a@b.dev')).toBe(true);
    expect(isEmail('sem-arroba')).toBe(false);
    expect(isEmail('a@b')).toBe(false);
    expect(isEmail(undefined)).toBe(false);
    expect(normalizeEmail('  Ana@Catraca.DEV ')).toBe('ana@catraca.dev');
  });
});

describe('config', () => {
  it('padrões da arquitetura §6 sem nenhuma variável de ambiente', () => {
    const config = loadConfig({}, {});
    expect(config).toEqual({
      port: 3000,
      databaseUrl: 'postgres://catraca:catraca@db:5432/catraca',
      partnerApiKey: 'catraca-parceiro-dev-123',
      gatewayDelayScale: 1,
      gatewayPollMs: 250,
      sessionTtlHours: 24,
    });
  });

  it('lê env e aceita overrides', () => {
    const config = loadConfig({ port: 1 }, { GATEWAY_DELAY_SCALE: '0.1', PARTNER_API_KEY: 'k', PORT: '9' });
    expect(config.gatewayDelayScale).toBe(0.1);
    expect(config.partnerApiKey).toBe('k');
    expect(config.port).toBe(1);
  });
});
