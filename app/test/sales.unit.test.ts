import { describe, expect, it } from 'vitest';
import { isValidCardNumber, last4 } from '../src/modules/sales/cards.js';
import { generateTicketCode, TICKET_CODE_ALPHABET, TICKET_CODE_RE } from '../src/modules/sales/codes.js';
import {
  createSimulatedGateway,
  GATEWAY_DEFAULT_RULE,
  GATEWAY_POLICY,
  gatewayRuleFor,
  RESPONSE_MARGIN_MS,
} from '../src/modules/sales/gateway.js';

const fixed = (r: number) => () => r;

describe('política do gateway simulado (R08, F04-AC08, C-F04-15)', () => {
  // Faixas do brief (escala 1): [mínimo, máximo] em ms.
  const CASES = [
    { card: '4000000000000001', outcome: 'approved', min: 2_000, max: 5_000 },
    { card: '4000000000000002', outcome: 'declined', min: 2_000, max: 5_000 },
    { card: '4000000000000003', outcome: 'approved', min: 30_000, max: 40_000 },
    { card: '4000000000000004', outcome: 'declined', min: 30_000, max: 40_000 },
    { card: '4000000000000009', outcome: 'declined', min: 2_000, max: 5_000 }, // qualquer outro final
  ] as const;

  it('tabela GATEWAY_POLICY = tabela do brief', () => {
    expect(GATEWAY_POLICY).toEqual({
      '0001': { outcome: 'approved', minMs: 2_000, maxMs: 5_000 },
      '0002': { outcome: 'declined', minMs: 2_000, maxMs: 5_000 },
      '0003': { outcome: 'approved', minMs: 30_000, maxMs: 40_000 },
      '0004': { outcome: 'declined', minMs: 30_000, maxMs: 40_000 },
    });
    expect(GATEWAY_DEFAULT_RULE).toEqual({ outcome: 'declined', minMs: 2_000, maxMs: 5_000 });
  });

  for (const c of CASES) {
    it(`final ${c.card.slice(-4)} → ${c.outcome} em ${c.min / 1000}–${c.max / 1000} s (escala 1)`, () => {
      const low = createSimulatedGateway({ delayScale: 1, random: fixed(0) }).authorize(c.card);
      const high = createSimulatedGateway({ delayScale: 1, random: fixed(0.999) }).authorize(c.card);
      expect(low.outcome).toBe(c.outcome);
      expect(high.outcome).toBe(c.outcome);
      // random = 0 → exatamente o mínimo da faixa
      expect(low.delayMs).toBe(c.min);
      // random ≈ 1 → dentro da faixa, deixando a margem de latência do worker antes do máximo
      expect(high.delayMs).toBeGreaterThan(c.min);
      expect(high.delayMs).toBeLessThanOrEqual(c.max - RESPONSE_MARGIN_MS);
      expect(high.delayMs).toBeLessThan(c.max);
      expect(gatewayRuleFor(c.card).outcome).toBe(c.outcome);
    });
  }

  it('1.000 sorteios reais (Math.random) ficam sempre dentro das faixas do brief', () => {
    const gw = createSimulatedGateway({ delayScale: 1 });
    for (let i = 0; i < 1_000; i++) {
      for (const c of CASES) {
        const { outcome, delayMs } = gw.authorize(c.card);
        expect(outcome).toBe(c.outcome);
        expect(delayMs).toBeGreaterThanOrEqual(c.min);
        expect(delayMs).toBeLessThanOrEqual(c.max - RESPONSE_MARGIN_MS);
      }
    }
  });

  it('o atraso é multiplicado pela escala (GATEWAY_DELAY_SCALE)', () => {
    const gw = createSimulatedGateway({ delayScale: 0.01, random: fixed(0) });
    expect(gw.authorize('4000000000000001').delayMs).toBe(20);
    expect(gw.authorize('4000000000000003').delayMs).toBe(300);
    expect(createSimulatedGateway({ delayScale: 0, random: fixed(0.5) }).authorize('4000000000000004').delayMs).toBe(0);
  });

  it('escala padrão é 1', () => {
    expect(createSimulatedGateway({ random: fixed(0) }).authorize('4000000000000003').delayMs).toBe(30_000);
  });

  it('só os 4 últimos dígitos decidem', () => {
    expect(gatewayRuleFor('9999999999990001').outcome).toBe('approved');
    expect(gatewayRuleFor('4000000000000101').outcome).toBe('declined');
    expect(gatewayRuleFor('4000000000010003')).toEqual(GATEWAY_POLICY['0003']);
  });
});

describe('cartão (F04-AC05)', () => {
  it('aceita exatamente 16 dígitos', () => {
    expect(isValidCardNumber('4000000000000001')).toBe(true);
    expect(isValidCardNumber('0000000000000000')).toBe(true);
  });

  it.each([
    ['123'],
    ['400000000000001'], // 15
    ['40000000000000011'], // 17
    ['4000 0000 0000 0001'],
    ['4000-0000-0000-0001'],
    ['400000000000000a'],
    [''],
    [' 4000000000000001'],
  ])('rejeita %j', (value) => {
    expect(isValidCardNumber(value)).toBe(false);
  });

  it('rejeita não-string', () => {
    expect(isValidCardNumber(4000000000000001)).toBe(false);
    expect(isValidCardNumber(undefined)).toBe(false);
    expect(isValidCardNumber(null)).toBe(false);
  });

  it('last4', () => {
    expect(last4('4000000000000003')).toBe('0003');
  });
});

describe('código do ingresso (R09, F04-AC07)', () => {
  it('8 caracteres do alfabeto da arquitetura (sem I, O, 0, 1)', () => {
    expect(TICKET_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    for (let i = 0; i < 1_000; i++) {
      const code = generateTicketCode();
      expect(code).toMatch(TICKET_CODE_RE);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    }
  });

  it('10.000 códigos sem repetição e usando todo o alfabeto', () => {
    const codes = new Set<string>();
    for (let i = 0; i < 10_000; i++) codes.add(generateTicketCode());
    expect(codes.size).toBe(10_000);
    const chars = new Set([...codes].join(''));
    expect([...chars].sort().join('')).toBe([...TICKET_CODE_ALPHABET].sort().join(''));
  });
});
