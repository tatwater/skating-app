import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 60s, past the other script packages' 20s: the seed's tests build full 153-table ZIPs, and on
    // CI's "everything else" job, under turbo's parallel load, one that takes 0.7s here took over
    // 20s (#280). The property tests keep their own 90s.
    testTimeout: 60_000,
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
