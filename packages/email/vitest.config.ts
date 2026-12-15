import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Same 20s as the other packages — see `packages/convex/vitest.config.ts`.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      // The previews are one line each for `email dev`; the fixtures they draw are tested.
      exclude: ['src/**/*.test.{ts,tsx}', 'src/index.ts', 'src/previews/**'],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
