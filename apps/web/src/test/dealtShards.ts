/**
 * **`--shard=i/N`, dealt out evenly** (D619). Vitest's own split takes N runs of the files in the
 * order of a hash of their paths, so it's even in files but not in time: one of three shards of the
 * unit tests held a tenth more of the work than the others, and CI waits for the slowest. Here each
 * project's files are dealt in turn, in path order. A project's files cost about the same to set up,
 * and a folder's tests take about as long as each other, so what's slow is spread across the shards.
 *
 * Every shard works it out from the same checkout, so they agree without a list to keep.
 */

import { createRequire } from 'node:module';

/**
 * The parts of Vitest's own sequencer this uses, typed here and required rather than imported:
 * `vitest/node`'s types in the app's program break `toHaveTextContent(/…/)` across the tests
 * (`pointer.commands.ts` says how).
 */
type Spec = { moduleId: string; project: { name: string } };
type Context = { config: { shard?: { index: number; count: number } } };
type Sequencer = {
  new (ctx: Context): { ctx: Context; sort: <T extends Spec>(files: T[]) => Promise<T[]> };
};
const { BaseSequencer } = createRequire(import.meta.url)('vitest/node') as {
  BaseSequencer: Sequencer;
};

/** The part of `files` that shard `index` (from 1) of `count` runs: each file is in exactly one. */
export function dealt<T>(
  files: readonly T[],
  { index, count }: { index: number; count: number },
  keys: { project: (file: T) => string; path: (file: T) => string },
): T[] {
  const by = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...files]
    .sort((a, b) => by(keys.project(a), keys.project(b)) || by(keys.path(a), keys.path(b)))
    .filter((_, i) => i % count === index - 1);
}

export class DealtShards extends BaseSequencer {
  async shard<T extends Spec>(files: T[]): Promise<T[]> {
    const { shard } = this.ctx.config;
    if (shard === undefined) return files;
    return dealt(files, shard, {
      project: (spec) => spec.project.name,
      path: (spec) => spec.moduleId,
    });
  }
}
