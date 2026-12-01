/**
 * Worker do gateway simulado (F04, P4.3, R08/R11, arquitetura §4/§5).
 *
 * A compra grava em `payment_attempts` o desfecho e `respond_at`; este worker aplica cada resposta vencida.
 * Como fica tudo no banco, uma resposta pendente sobrevive a reinício do container.
 *
 * Aplicação de uma resposta (uma transação por tentativa):
 *   BEGIN; lockEvent(evento do ingresso);
 *   tentativa ainda não processada? (FOR UPDATE SKIP LOCKED — outro worker já pegou → pula);
 *   UPDATE tickets SET status = confirmed|declined WHERE id = $1 AND status = 'pending';
 *   UPDATE payment_attempts SET processed_at = now(); COMMIT.
 * Se o ingresso não está mais `pending` (ex.: cancelado em F07), a resposta é só marcada como processada (R11).
 * Ordem de locks evento → tentativa, a mesma da compra (que trava o evento e depois insere a tentativa).
 */
import type { Pool } from '../../db/pool.js';
import { withTx } from '../../db/tx.js';
import { lockEvent } from '../events/repo.js';
import type { GatewayOutcome } from './gateway.js';

/** Tentativas por lote; o worker emenda lotes enquanto vierem cheios. */
export const DUE_BATCH_LIMIT = 50;

export interface ProcessSummary {
  /** Tentativas marcadas como processadas nesta chamada. */
  processed: number;
  confirmed: number;
  declined: number;
  /** Respostas descartadas porque o ingresso já não estava `pending` (R11). */
  discarded: number;
  /** Tentativas que falharam (ficam para a próxima rodada). */
  failed: number;
}

/** Subconjunto de logger compatível com `console` e com o logger do Fastify (pino). */
export interface WorkerLogger {
  error(obj: unknown, msg?: string): void;
}

type ApplyResult = 'confirmed' | 'declined' | 'discarded' | 'skipped';

async function applyAttempt(pool: Pool, ticketId: string, eventId: string): Promise<ApplyResult> {
  return withTx(pool, async (tx) => {
    await lockEvent(tx, eventId);
    const { rows } = await tx.query<{ outcome: GatewayOutcome }>(
      `SELECT outcome FROM payment_attempts
        WHERE ticket_id = $1 AND processed_at IS NULL
        FOR UPDATE SKIP LOCKED`,
      [ticketId],
    );
    const attempt = rows[0];
    if (!attempt) return 'skipped';

    const next = attempt.outcome === 'approved' ? 'confirmed' : 'declined';
    const updated = await tx.query(
      `UPDATE tickets SET status = $2, updated_at = now() WHERE id = $1 AND status = 'pending'`,
      [ticketId, next],
    );
    await tx.query('UPDATE payment_attempts SET processed_at = now() WHERE ticket_id = $1', [ticketId]);
    return updated.rowCount ? next : 'discarded';
  });
}

/**
 * Aplica as respostas do gateway com `respond_at <= now` ainda não processadas (até `DUE_BATCH_LIMIT`).
 * Os testes chamam direto (ex.: `processDueAttempts(pool, new Date(Date.now() + 60_000))`); em produção
 * quem chama é `startGatewayWorker`. Falha numa tentativa é logada e não impede as outras.
 */
export async function processDueAttempts(
  pool: Pool,
  now: Date = new Date(),
  log: WorkerLogger = console,
): Promise<ProcessSummary> {
  const summary: ProcessSummary = { processed: 0, confirmed: 0, declined: 0, discarded: 0, failed: 0 };
  const { rows } = await pool.query<{ ticket_id: string; event_id: string }>(
    `SELECT pa.ticket_id, t.event_id
       FROM payment_attempts pa JOIN tickets t ON t.id = pa.ticket_id
      WHERE pa.processed_at IS NULL AND pa.respond_at <= $1
      ORDER BY pa.respond_at
      LIMIT ${DUE_BATCH_LIMIT}`,
    [now],
  );
  for (const row of rows) {
    try {
      const result = await applyAttempt(pool, row.ticket_id, row.event_id);
      if (result === 'skipped') continue;
      summary.processed++;
      summary[result]++;
    } catch (err) {
      summary.failed++;
      log.error({ err, ticketId: row.ticket_id }, '[gateway-worker] falha ao aplicar a resposta do gateway');
    }
  }
  return summary;
}

export interface GatewayWorkerOptions {
  pool: Pool;
  /** `GATEWAY_POLL_MS` (padrão 250). */
  intervalMs: number;
  log?: WorkerLogger;
}

/**
 * Roda `processDueAttempts` a cada `intervalMs`. Guarda de reentrância: se uma rodada ainda está em andamento,
 * o tique seguinte é pulado. Erros são logados e o worker continua. Devolve `stop()` (espera a rodada em curso).
 * Registrado em `server.ts` (gancho de jobs de F01); não roda dentro de `createTestApp`.
 */
export function startGatewayWorker({ pool, intervalMs, log = console }: GatewayWorkerOptions): () => Promise<void> {
  let running: Promise<void> | null = null;
  let stopped = false;

  const tick = () => {
    if (running || stopped) return;
    running = (async () => {
      try {
        // Lote cheio → provavelmente há mais vencidas: emenda sem esperar o próximo tique.
        for (;;) {
          const summary = await processDueAttempts(pool, new Date(), log);
          if (stopped || summary.processed < DUE_BATCH_LIMIT) break;
        }
      } catch (err) {
        log.error({ err }, '[gateway-worker] falha na rodada');
      } finally {
        running = null;
      }
    })();
  };

  const timer = setInterval(tick, Math.max(1, intervalMs));
  timer.unref?.();
  tick();

  return async () => {
    stopped = true;
    clearInterval(timer);
    if (running) await running;
  };
}
