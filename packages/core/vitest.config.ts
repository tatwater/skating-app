import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    /**
     * 20s, not vitest's 5s default.
     *
     * **The flaking set is load-dependent, which is why per-test bounds could not fix it.** Three
     * different tests timed out across three consecutive full-suite runs — a 60-bay convex-test
     * import, a 140,000-point density probe, a union-find chain sized to the call stack — and none
     * of them is slow in isolation (0.3-0.5s). They lose the race only when turbo runs 11 packages
     * at once on a machine already doing something else, and CI is measured at ~8x slower than
     * local. Bounding whichever test happened to lose is chasing the symptom.
     *
     * What it stops is a green suite reporting red for reasons that have nothing to do with the code.
     *
     * **It doesn't stop a test that never awaits.** The timeout is a timer in the test's own thread, so
     * it can't fire until the test lets go of it: a synchronous test fails for being late only once
     * it's done, however late that is. The two below are for those, and `ci.yml`'s time limit on the
     * job is behind them.
     */
    testTimeout: 20_000,
    // A failed property is reported 30 s after it failed, not when it's done shrinking.
    setupFiles: ['./test/setup.ts'],
    // Vitest's own, and one that names the files still running every two minutes.
    reporters: [...configDefaults.reporters, './test/stillRunning.ts'],
    coverage: {
      // Istanbul, not V8 (D619): the same numbers, and the geometry's long loops run at about their
      // own speed, where V8's counting made them three times slower.
      provider: 'istanbul',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/index.ts'],
      // Start realistic; ratchet upward over time (D40). Core is pure logic and
      // should stay near-total.
      thresholds: {
        lines: 90,
        functions: 90,
        branches: 85,
        statements: 90,
      },
    },
  },
});
