/**
 * Cartão de pagamento (F04, arquitetura §5): validado antes de criar o ingresso.
 * Exatamente 16 dígitos; nada de espaços, traços ou outros caracteres.
 */
export const CARD_NUMBER_RE = /^\d{16}$/;

export function isValidCardNumber(value: unknown): value is string {
  return typeof value === 'string' && CARD_NUMBER_RE.test(value);
}

/** Últimos 4 dígitos (o que fica guardado em `tickets.card_last4`; o número completo nunca é persistido). */
export function last4(cardNumber: string): string {
  return cardNumber.slice(-4);
}
