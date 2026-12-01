/**
 * Datas do produto: armazenadas como instantes (timestamptz) e apresentadas em -03:00
 * (Brasil sem horário de verão).
 */
const OFFSET_HOURS = -3;
const OFFSET_MS = OFFSET_HOURS * 60 * 60 * 1000;

const pad = (n: number) => n.toString().padStart(2, '0');

/** Componentes de calendário do instante `date` no fuso -03:00. */
function brParts(date: Date) {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

/**
 * `AAAA-MM-DDTHH:MM` (valor de `<input type="datetime-local">`, segundos opcionais) interpretado
 * em -03:00. Retorna `null` se o formato ou a data forem inválidos (ex.: 2026-02-30).
 */
export function parseLocalDateTime(input: string | null | undefined): Date | null {
  if (typeof input !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(input.trim());
  if (!m) return null;
  const [year, month, day, hour, minute, second] = m.slice(1).map((v) => Number(v ?? 0)) as number[];
  const utcMs = Date.UTC(year!, month! - 1, day!, hour!, minute!, second!) - OFFSET_MS;
  const date = new Date(utcMs);
  const p = brParts(date);
  if (p.year !== year || p.month !== month || p.day !== day || p.hour !== hour || p.minute !== minute) {
    return null;
  }
  return date;
}

/** `2026-12-05T21:00:00-03:00` */
export function toIsoBR(date: Date): string {
  const p = brParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}-03:00`;
}

/** `2026-12-05T21:00` — valor para `<input type="datetime-local">`. */
export function toInputValue(date: Date): string {
  const p = brParts(date);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** `05/12/2026 21:00` — exibição na interface. */
export function formatDateTimeBR(date: Date): string {
  const p = brParts(date);
  return `${pad(p.day)}/${pad(p.month)}/${p.year} ${pad(p.hour)}:${pad(p.minute)}`;
}
