import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 20s, as in the other script packages: under turbo's parallel load a fast test can lose a race.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      // The command line is argument parsing and printing around the tested library; its paths are
      // proven end to end on a local backend (README), not here.
      exclude: ['src/**/*.test.ts', 'src/cli.ts'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
