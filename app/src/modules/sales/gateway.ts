/**
 * Gateway de pagamento simulado (F04, R08, arquitetura §5). Não existe gateway real nem chave de pagamento.
 *
 * Política pelo final do cartão (tabela do brief):
 *
 *   | final  | desfecho  | resposta   |
 *   |--------|-----------|------------|
 *   | 0001   | aprovado  | 2–5 s      |
 *   | 0002   | recusado  | 2–5 s      |
 *   | 0003   | aprovado  | 30–40 s    |
 *   | 0004   | recusado  | 30–40 s    |
 *   | outros | recusado  | 2–5 s      |
 *
 * `authorize` só decide o desfecho e sorteia o atraso: quem chama (`purchaseTicket`) grava em `payment_attempts`
 * `respond_at = agora + delayMs`, e o worker (`worker.ts`) aplica a resposta quando ela vence. A compra nunca espera.
 *
 * Margem de latência: o atraso é sorteado uniformemente em `[minMs, maxMs − RESPONSE_MARGIN_MS]`, e não na faixa
 * inteira. O status só muda quando o worker vê a tentativa vencida (até `GATEWAY_POLL_MS` = 250 ms depois, mais a
 * transação), e quem confere recarrega a página a cada ~1 s; com a margem, a resposta observada continua dentro da
 * faixa do brief (0001 confirmado em ≤ 5 s após a compra; 0003/0004 respondidos em ≤ 40 s), nunca antes do mínimo.
 * Assim as faixas efetivas são 2,0–4,0 s e 30–39 s, ambas contidas nas faixas da tabela.
 *
 * O atraso final é multiplicado por `GATEWAY_DELAY_SCALE` (padrão 1, modo do avaliador; testes usam escala pequena).
 */
export type GatewayOutcome = 'approved' | 'declined';

export interface GatewayRule {
  outcome: GatewayOutcome;
  /** Faixa do brief, em ms (escala 1). */
  minMs: number;
  maxMs: number;
}

export const FAST_RANGE = { minMs: 2_000, maxMs: 5_000 } as const;
export const SLOW_RANGE = { minMs: 30_000, maxMs: 40_000 } as const;

/** Finais de cartão com regra própria; qualquer outro final usa `GATEWAY_DEFAULT_RULE`. */
export const GATEWAY_POLICY: Readonly<Record<string, GatewayRule>> = Object.freeze({
  '0001': { outcome: 'approved', ...FAST_RANGE },
  '0002': { outcome: 'declined', ...FAST_RANGE },
  '0003': { outcome: 'approved', ...SLOW_RANGE },
  '0004': { outcome: 'declined', ...SLOW_RANGE },
});

/** Qualquer outro final: recusado em 2–5 s. */
export const GATEWAY_DEFAULT_RULE: GatewayRule = Object.freeze({ outcome: 'declined', ...FAST_RANGE });

/** Folga reservada no topo de cada faixa para a latência do worker e de quem observa (ver cabeçalho). */
export const RESPONSE_MARGIN_MS = 1_000;

export function gatewayRuleFor(cardNumber: string): GatewayRule {
  return GATEWAY_POLICY[cardNumber.slice(-4)] ?? GATEWAY_DEFAULT_RULE;
}

export interface Authorization {
  outcome: GatewayOutcome;
  /** Em quanto tempo (ms, já com a escala) o gateway responde. */
  delayMs: number;
}

export interface PaymentGateway {
  /** Recebe um cartão já validado (16 dígitos). Síncrono: não faz I/O. */
  authorize(cardNumber: string): Authorization;
}

export interface SimulatedGatewayOptions {
  /** `GATEWAY_DELAY_SCALE` (padrão 1). */
  delayScale?: number;
  /** Fonte de aleatoriedade em [0, 1) — injetável nos testes. */
  random?: () => number;
}

export function createSimulatedGateway({ delayScale = 1, random = Math.random }: SimulatedGatewayOptions = {}): PaymentGateway {
  return {
    authorize(cardNumber) {
      const rule = gatewayRuleFor(cardNumber);
      const drawMax = rule.maxMs - RESPONSE_MARGIN_MS;
      const r = Math.min(Math.max(random(), 0), 1);
      const baseMs = rule.minMs + r * (drawMax - rule.minMs);
      return { outcome: rule.outcome, delayMs: Math.max(0, Math.round(baseMs * delayScale)) };
    },
  };
}
