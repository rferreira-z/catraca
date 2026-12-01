/** Roda em cada arquivo de teste: fecha o pool compartilhado ao final. */
import { afterAll } from 'vitest';
import { closeTestPool } from './helpers.js';

afterAll(async () => {
  await closeTestPool();
});
