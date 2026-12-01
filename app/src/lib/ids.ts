import { randomBytes } from 'node:crypto';

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Sequência aleatória de `length` caracteres do alfabeto dado (sem viés: rejection sampling). */
export function randomString(length: number, alphabet: string = BASE36): string {
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      if (byte >= limit) continue;
      out += alphabet[byte % alphabet.length];
      if (out.length === length) break;
    }
  }
  return out;
}

/** `newId('evt', 8)` → `evt_k3j9x0ab`. Prefixos usados: `usr` (10), `evt` (8), `tkt` (10). */
export function newId(prefix: string, length: number): string {
  return `${prefix}_${randomString(length)}`;
}
