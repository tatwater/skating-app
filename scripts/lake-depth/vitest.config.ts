import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 20s, not vitest's 5s default — see the note in `packages/convex/vitest.config.ts`. The
    // flaking set is load-dependent: turbo runs 11 packages at once and CI is ~8x slower than
    // local, so whichever test loses the race times out while being fast in isolation. A hang is
    // unbounded and still fails; this only stops green code reporting red.
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      // The transform is the tested logic. `cli.ts` is subprocess + file-I/O glue (an untestable
      // shell; all real work is in the covered transform + `@skating/core`), and `types.ts` is
      // type-only. `load.ts` is measured: `load.test.ts` drives it against a stand-in deployment
      // (B01-8d-2). Mirrors the water ETL and admin-areas configs.
      exclude: [
        'src/archiveCli.ts',
        'src/**/*.test.ts',
        'src/cli.ts',
        'src/corroborateAlsc.ts', // read-only census joining the ALSC archive to the merge artifacts
        'src/elevationTelemetry.ts', // exercised by the CLI subprocess and a local Sentry collector
        'src/loadElevation.ts', // reads the archive + writes; the rules are in elevationArchive/epqs
        'src/probeIdentify.ts', // read-only census; argv + concurrency, rules are in demIdentify
        'src/sweepElevations.ts', // paged read + fetch + write; the rules are in demIdentify
        'src/snapshotAlsc.ts', // serial fetch + file I/O; the parser is in alsc.ts and covered
        'src/snapshotCslap.ts', // one query + file I/O; the parser is in cslap.ts and covered
        'src/snapshotNhBands.ts', // paged query + file I/O; the rules are in nhBands.ts and covered
        'src/snapshotElevation.ts', // argv + archive I/O; covered logic lives in epqs/elevationArchive/fetchElevation
        'src/types.ts',
      ],
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
