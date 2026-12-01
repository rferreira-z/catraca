/**
 * Configuração lida do ambiente. Nenhuma variável é obrigatória (arquitetura §6).
 * Não existe chave de pagamento: o gateway é simulado.
 */
export interface Config {
  port: number;
  databaseUrl: string;
  partnerApiKey: string;
  /** Multiplica os atrasos do gateway simulado. Modo do avaliador = 1. */
  gatewayDelayScale: number;
  gatewayPollMs: number;
  sessionTtlHours: number;
}

export const DEFAULTS: Config = {
  port: 3000,
  databaseUrl: 'postgres://catraca:catraca@db:5432/catraca',
  partnerApiKey: 'catraca-parceiro-dev-123',
  gatewayDelayScale: 1,
  gatewayPollMs: 250,
  sessionTtlHours: 24,
};

function num(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value: string | undefined, fallback: string): string {
  return value === undefined || value.trim() === '' ? fallback : value;
}

export function loadConfig(overrides: Partial<Config> = {}, env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: num(env.PORT, DEFAULTS.port),
    databaseUrl: str(env.DATABASE_URL, DEFAULTS.databaseUrl),
    partnerApiKey: str(env.PARTNER_API_KEY, DEFAULTS.partnerApiKey),
    gatewayDelayScale: num(env.GATEWAY_DELAY_SCALE, DEFAULTS.gatewayDelayScale),
    gatewayPollMs: num(env.GATEWAY_POLL_MS, DEFAULTS.gatewayPollMs),
    sessionTtlHours: num(env.SESSION_TTL_HOURS, DEFAULTS.sessionTtlHours),
    ...overrides,
  };
}
