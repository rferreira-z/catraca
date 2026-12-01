import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Os testes compartilham um Postgres real: um arquivo por vez.
    fileParallelism: false,
    // Lista cada teste na saída dos gates (ex.: as 10 rodadas da rajada e a política do gateway).
    reporters: ['verbose'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup.ts'],
  },
});
