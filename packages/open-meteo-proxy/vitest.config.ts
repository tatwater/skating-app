import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      // A security boundary in a hundred lines: every line and branch is tested (D40).
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
