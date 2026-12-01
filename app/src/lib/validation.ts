const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value.trim());
}

/** E-mails são guardados sempre em minúsculas e sem espaços nas pontas. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}
