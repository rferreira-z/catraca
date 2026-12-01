import { describe, expect, it } from 'vitest';
import { validateEventInput, VALIDATION_MESSAGES as M } from '../src/modules/events/validation.js';

const NOW = new Date('2026-12-01T12:00:00-03:00');
const VALID = { name: 'Show no Bar', startsAt: '2026-12-20T21:00', venue: 'Bar do Zé', capacity: '50', price: '100,00' };

function errorsFor(overrides: Record<string, string>) {
  const result = validateEventInput({ ...VALID, ...overrides }, NOW);
  if (result.ok) throw new Error('esperava erro de validação');
  return result.errors;
}

describe('validateEventInput (R01)', () => {
  it('aceita evento válido e normaliza os campos', () => {
    const result = validateEventInput({ ...VALID, name: '  Show no Bar  ', venue: ' Bar do Zé ' }, NOW);
    expect(result).toEqual({
      ok: true,
      value: {
        name: 'Show no Bar',
        startsAt: new Date('2026-12-21T00:00:00.000Z'), // 21:00 em -03:00
        venue: 'Bar do Zé',
        capacity: 50,
        priceCents: 10000,
      },
    });
  });

  it.each([
    ['100', 10000],
    ['100,00', 10000],
    ['100.00', 10000],
    ['99,9', 9990],
    ['0,01', 1],
    ['1.234,56', 123456],
  ])('preço "%s" → %i centavos', (price, cents) => {
    const result = validateEventInput({ ...VALID, price }, NOW);
    expect(result.ok && result.value.priceCents).toBe(cents);
  });

  it('data no passado é rejeitada com a mensagem exata', () => {
    expect(errorsFor({ startsAt: '2026-11-30T21:00' })).toEqual({ startsAt: 'A data de início precisa estar no futuro' });
  });

  it('data igual a agora também é rejeitada (precisa ser futura)', () => {
    expect(errorsFor({ startsAt: '2026-12-01T12:00' }).startsAt).toBe(M.startsAtPast);
    const oneMinuteLater = validateEventInput({ ...VALID, startsAt: '2026-12-01T12:01' }, NOW);
    expect(oneMinuteLater.ok).toBe(true);
  });

  it('data ausente ou mal formada', () => {
    expect(errorsFor({ startsAt: '' }).startsAt).toBe(M.startsAtRequired);
    expect(errorsFor({ startsAt: '20/12/2026 21:00' }).startsAt).toBe(M.startsAtInvalid);
    expect(errorsFor({ startsAt: '2026-02-30T10:00' }).startsAt).toBe(M.startsAtInvalid);
  });

  it.each(['0', '-1', '1.5', '1,5', 'x', '', ' ', '99999999999'])('lotação "%s" é rejeitada', (capacity) => {
    expect(errorsFor({ capacity }).capacity).toBe('A lotação deve ser um número inteiro maior ou igual a 1');
  });

  it('lotação 1 é aceita', () => {
    const result = validateEventInput({ ...VALID, capacity: '1' }, NOW);
    expect(result.ok && result.value.capacity).toBe(1);
  });

  it.each(['0', '0,00', '0.00', '-5', '-10,00'])('preço "%s" → "O preço deve ser maior que zero"', (price) => {
    expect(errorsFor({ price }).price).toBe('O preço deve ser maior que zero');
  });

  it('preço ausente ou mal formado', () => {
    expect(errorsFor({ price: '' }).price).toBe(M.priceRequired);
    expect(errorsFor({ price: 'abc' }).price).toBe(M.priceInvalid);
    expect(errorsFor({ price: '10,999' }).price).toBe(M.priceInvalid);
  });

  it('nome e local são obrigatórios', () => {
    expect(errorsFor({ name: '   ', venue: '' })).toEqual({ name: M.nameRequired, venue: M.venueRequired });
  });

  it('reporta todos os erros de uma vez e devolve os valores digitados', () => {
    const result = validateEventInput({ name: 'X', startsAt: '2020-01-01T10:00', venue: 'Y', capacity: '0', price: '0' }, NOW);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual({ startsAt: M.startsAtPast, capacity: M.capacityInvalid, price: M.priceNotPositive });
    expect(result.values).toEqual({ name: 'X', startsAt: '2020-01-01T10:00', venue: 'Y', capacity: '0', price: '0' });
  });

  it('corpo vazio/ausente não quebra', () => {
    const result = validateEventInput(undefined, NOW);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(['capacity', 'name', 'price', 'startsAt', 'venue']);
  });
});
