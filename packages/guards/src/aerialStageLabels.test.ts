/**
 * **The summer aerial's stage rows are the stages core says they are** (B05-3, D364). Machinery's
 * Summer aerial entry draws a build from its stage rows, telling each row's stage from its kind and,
 * for `aerial_assemble` (both assemble and verify write it), its label (`@skating/core`'s
 * `aerialStageOf`). A verify label reworded in its writer would silently draw verify as assemble —
 * or as no stage at all — so this reads every `RunLogger` writer of an aerial kind under `scripts/`
 * as text (each `kind: 'aerial_…',` and the `label:` that follows it) and holds each to its stage.
 *
 * Read off disk, so it lives here (D236): the writers are in another package.
 */

import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AERIAL_STAGE_KINDS, aerialStageOf } from '../../core/src/aerialBuild';

const REPO = resolve(__dirname, '../../..');

/** Each writer (`file#kind`) and the stage its rows are. */
const WRITERS: Readonly<Record<string, string>> = {
  'scripts/aerial/src/stage/selectRun.ts#aerial_select': 'select',
  'scripts/aerial/src/stage/tilesStage.ts#aerial_tiles': 'tiles',
  'scripts/aerial/src/stage/assembleStage.ts#aerial_assemble': 'assemble',
  'scripts/aerial/src/stage/verifyStage.ts#aerial_assemble': 'verify',
};

const KINDS: ReadonlySet<string> = new Set(AERIAL_STAGE_KINDS);

/** A label expression's fixed text: a quoted label whole, or a template's text before its `${`. */
function fixedText(expression: string): string | null {
  const e = expression.trim().replace(/,$/, '').trim();
  const single = /^'((?:[^'\\]|\\.)*)'$/.exec(e);
  if (single) return single[1] as string;
  const template = /^`([^`$]*)(?:\$\{|`$)/.exec(e);
  return template ? (template[1] as string) : null;
}

function writers(): { key: string; label: string | null }[] {
  const files = execSync('git ls-files scripts', { cwd: REPO, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\/src\/.*\.ts$/.test(f) && !f.endsWith('.test.ts'));
  const found: { key: string; label: string | null }[] = [];
  for (const file of files) {
    const lines = readFileSync(resolve(REPO, file), 'utf8').split('\n');
    for (const [i, text] of lines.entries()) {
      const kind = /^\s*kind: '([a-z_0-9]+)',\s*$/.exec(text)?.[1];
      if (kind === undefined || !KINDS.has(kind)) continue;
      const labelLine = lines.slice(i + 1, i + 8).find((l) => /^\s*label: /.test(l));
      found.push({
        key: `${file}#${kind}`,
        label: labelLine === undefined ? null : fixedText(labelLine.replace(/^\s*label: /, '')),
      });
    }
  }
  return found;
}

const FOUND = writers();

describe('the summer aerial’s stage writers against core’s stages', () => {
  it('knows every writer, and reads each one’s label', () => {
    expect(FOUND.map((w) => w.key).sort()).toEqual(Object.keys(WRITERS).sort());
    for (const w of FOUND)
      expect(w.label, `${w.key} has a label this guard can't read`).not.toBeNull();
  });

  it('files every writer’s rows under its own stage', () => {
    for (const w of FOUND) {
      const kind = w.key.split('#')[1] as string;
      // A template's start stands for every label it makes: try it with a campaign after it.
      const label = `${w.label}naip-20261201`;
      expect(aerialStageOf({ kind, label }), `${w.key}: "${w.label}"`).toBe(WRITERS[w.key]);
    }
  });
});

/** A template's `${…}`, spelled as text: these are a writer's source lines, not templates here. */
const sub = (expression: string) => `$${'{'}${expression}}`;

describe('the label reader', () => {
  it('reads a quoted label and a template’s start, and refuses the rest', () => {
    expect(fixedText("'Summer aerial: the frame rule',")).toBe('Summer aerial: the frame rule');
    expect(fixedText(`\`verify ${sub('args.campaign')}\`,`)).toBe('verify ');
    expect(fixedText('`plain`,')).toBe('plain');
    expect(fixedText('labelOf(x),')).toBeNull();
  });
});
