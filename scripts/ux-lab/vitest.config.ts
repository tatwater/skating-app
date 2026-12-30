import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Load-dependent, as in the other script packages: a hang still fails, slow green code doesn't.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      // The parts with logic worth a unit test. The rest drives a real browser or dev's Clerk, and is
      // proven by running it.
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
