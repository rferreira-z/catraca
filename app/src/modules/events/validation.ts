/**
 * Validação do formulário de evento (F03, regra R01). Usada na criação e na edição.
 * Pura: não toca no banco; `now` é injetável para testes.
 */
import { parseLocalDateTime } from '../../lib/dates.js';
import { parseReais } from '../../lib/money.js';

/** Mensagens exatas (spec F03 §3 e mensagens complementares de campo obrigatório/formato). */
export const VALIDATION_MESSAGES = {
  nameRequired: 'Informe o nome do evento',
  startsAtRequired: 'Informe a data de início',
  startsAtInvalid: 'Data de início inválida',
  startsAtPast: 'A data de início precisa estar no futuro',
  venueRequired: 'Informe o local',
  capacityInvalid: 'A lotação deve ser um número inteiro maior ou igual a 1',
  priceRequired: 'Informe o preço',
  priceInvalid: 'Informe um preço válido (ex.: 100,00)',
  priceNotPositive: 'O preço deve ser maior que zero',
} as const;

/** Limite das colunas `int` do Postgres. */
const INT_MAX = 2_147_483_647;

export type EventField = 'name' | 'startsAt' | 'venue' | 'capacity' | 'price';

/** Valores do formulário como digitados (para re-renderizar após erro). */
export type EventFormValues = Record<EventField, string>;

export type EventFieldErrors = Partial<Record<EventField, string>>;

/** Entrada validada, pronta para o serviço. */
export interface EventInput {
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
}

export type EventValidationResult =
  | { ok: true; value: EventInput }
  | { ok: false; errors: EventFieldErrors; values: EventFormValues };

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Extrai os campos do corpo do formulário como strings (ausente/não-string → ''). */
export function eventFormValues(form: Record<string, unknown> | null | undefined): EventFormValues {
  const f = form ?? {};
  return {
    name: text(f.name),
    startsAt: text(f.startsAt),
    venue: text(f.venue),
    capacity: text(f.capacity),
    price: text(f.price),
  };
}

/**
 * R01: todos os campos obrigatórios; `startsAt` (`AAAA-MM-DDTHH:MM` em -03:00) estritamente depois de `now`;
 * `capacity` inteiro ≥ 1; `price` em reais (`100`, `100,00`, `100.00`) > 0.
 */
export function validateEventInput(
  form: Record<string, unknown> | null | undefined,
  now: Date = new Date(),
): EventValidationResult {
  const values = eventFormValues(form);
  const errors: EventFieldErrors = {};

  const name = values.name.trim();
  if (!name) errors.name = VALIDATION_MESSAGES.nameRequired;

  const venue = values.venue.trim();
  if (!venue) errors.venue = VALIDATION_MESSAGES.venueRequired;

  let startsAt: Date | null = null;
  if (!values.startsAt.trim()) {
    errors.startsAt = VALIDATION_MESSAGES.startsAtRequired;
  } else {
    startsAt = parseLocalDateTime(values.startsAt);
    if (!startsAt) errors.startsAt = VALIDATION_MESSAGES.startsAtInvalid;
    else if (startsAt.getTime() <= now.getTime()) errors.startsAt = VALIDATION_MESSAGES.startsAtPast;
  }

  let capacity = NaN;
  const capacityText = values.capacity.trim();
  if (/^\d+$/.test(capacityText)) capacity = Number(capacityText);
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > INT_MAX) {
    errors.capacity = VALIDATION_MESSAGES.capacityInvalid;
  }

  let priceCents: number | null = null;
  const priceText = values.price.trim();
  if (!priceText) {
    errors.price = VALIDATION_MESSAGES.priceRequired;
  } else if (/^-/.test(priceText) && parseReais(priceText.slice(1)) !== null) {
    errors.price = VALIDATION_MESSAGES.priceNotPositive; // valor negativo
  } else {
    priceCents = parseReais(priceText);
    if (priceCents === null || priceCents > INT_MAX) errors.price = VALIDATION_MESSAGES.priceInvalid;
    else if (priceCents <= 0) errors.price = VALIDATION_MESSAGES.priceNotPositive;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors, values };
  return { ok: true, value: { name, startsAt: startsAt!, venue, capacity, priceCents: priceCents! } };
}
