/** Centavos → `R$ 1.234,56` (espaço comum, sem depender do ICU). */
export function formatBRL(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100).toString();
  const centavos = (abs % 100).toString().padStart(2, '0');
  const withThousands = reais.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}R$ ${withThousands},${centavos}`;
}

/**
 * Valor em reais digitado → centavos, ou `null` se o formato for inválido.
 * Aceita `100`, `100,00`, `100.00`, `100,5`, `1.234,56` e prefixo `R$` opcional.
 * Não valida positividade: quem chama decide (ex.: preço > 0).
 */
export function parseReais(input: string | null | undefined): number | null {
  if (typeof input !== 'string') return null;
  const s = input.trim().replace(/^R\$\s*/i, '');
  let intPart: string;
  let fracPart = '';
  let m = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s);
  if (m) {
    intPart = m[1]!;
    fracPart = m[2] ?? '';
  } else {
    m = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    intPart = m[1]!.replace(/\./g, '');
    fracPart = m[2] ?? '';
  }
  const cents = Number(intPart) * 100 + Number(fracPart.padEnd(2, '0') || '0');
  return Number.isSafeInteger(cents) ? cents : null;
}
