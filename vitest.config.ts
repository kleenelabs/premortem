import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// o1js keeps a global "active instance", so test files must not run in parallel.
export default defineConfig({
  resolve: { alias: { '@premortem/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)) } },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 300_000,
    hookTimeout: 600_000,
    pool: 'forks',
  },
});
