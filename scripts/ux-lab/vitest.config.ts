import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Load-dependent, as in the other script packages: a hang still fails, slow green code doesn't.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      // The parts with logic worth a unit test. The rest of `src/` drives a real browser or dev's
      // Clerk, or reads the command line for what does, and is proven by running it. So are the two
      // scripts beside it: `tiles.mjs` passes files through, and `register-page.mjs` draws one page,
      // whose counts it checks against the register's own each time it is built.
      include: [
        'src/exif.ts',
        'src/gpx.ts',
        'src/hosts.ts',
        'src/redact.ts',
        'src/runs.ts',
        'src/summary.ts',
      ],
      thresholds: { lines: 90, functions: 90, branches: 85, statements: 90 },
    },
  },
});
