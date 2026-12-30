import { defineConfig } from 'vitest/config';

/** The tests that run the lab itself, one browser at a time. They need the full Chromium (`README.md`). */
export default defineConfig({
  test: {
    include: ['src/**/*.browser.test.ts'],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
