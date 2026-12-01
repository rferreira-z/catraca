/**
 * Código do ingresso (F04, R09, arquitetura §9): 8 caracteres do alfabeto sem ambiguidades
 * (sem I, O, 0, 1). A unicidade é garantida pela constraint `tickets.code UNIQUE` + retry em `purchaseTicket`.
 */
import { randomInt } from 'node:crypto';

export const TICKET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TICKET_CODE_LENGTH = 8;
export const TICKET_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

export function generateTicketCode(): string {
  let code = '';
  for (let i = 0; i < TICKET_CODE_LENGTH; i++) {
    code += TICKET_CODE_ALPHABET[randomInt(TICKET_CODE_ALPHABET.length)];
  }
  return code;
}
