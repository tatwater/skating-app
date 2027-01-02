import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { boundariesPath, readBoundaries } from './boundariesFile';

let scripts: string;
beforeEach(() => {
  scripts = mkdtempSync(join(tmpdir(), 'boundaries-'));
});
afterEach(() => rmSync(scripts, { recursive: true, force: true }));

describe('the state outlines on this machine', () => {
  it('are the built ones where there are any, and the merge’s export where there aren’t', () => {
    expect(boundariesPath(scripts)).toBe(
      join(scripts, 'etl', '.scratch', 'merge', 'boundaries.ndjson'),
    );
    const built = join(scripts, 'basemap', '.scratch', 'boundaries.ndjson');
    mkdirSync(join(built, '..'), { recursive: true });
    writeFileSync(built, '{"name":"Vermont"}\n\n{"name":"Maine"}\n');
    expect(boundariesPath(scripts)).toBe(built);
    expect(readBoundaries(built)).toEqual([{ name: 'Vermont' }, { name: 'Maine' }]);
  });

  it('say how to make them when there are none', () => {
    expect(() => readBoundaries(boundariesPath(scripts))).toThrow('build-region');
  });
});
