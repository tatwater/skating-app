/**
 * **Latest never asks for a drive time there's nowhere to measure from** (D677). Core's `filtersToAsk` says
 * what to ask with, and its own test holds that. What this holds is that both apps ask with its answer: the
 * filters as chosen are for the filters themselves to show, and every read takes the others. The phone's
 * screens have no rendering test (`apps/mobile/vitest.config.ts`), so nothing else would notice one that
 * went back.
 *
 * It reads the two sources, so it lives here (D236). What it can't see: the chosen filters passed on
 * under another name.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { uncommented } from './sourceScan';

const REPO = resolve(__dirname, '../../..');
const SCREENS = {
  'apps/mobile/app/(tabs)/feed.tsx': { chosen: 'filters.value', asked: 'asking' },
  'apps/web/src/components/skater/latest/LatestPage.tsx': { chosen: 'chosen', asked: 'value' },
};

test.each(Object.entries(SCREENS))('%s asks with what filtersToAsk gives', (file, names) => {
  const code = uncommented(readFileSync(resolve(REPO, file), 'utf8'));
  expect(code).toMatch(
    new RegExp(
      `asked: ${names.asked}\\b[^}]*\\} = filtersToAsk\\(${names.chosen}, profile, now\\)`,
    ),
  );
  // Each object a read is handed: `{ filters: … }`, among other arguments or alone. One spelled out on
  // the spot (the recent cold nights) is nobody's choice.
  const sent = [...code.matchAll(/\bfilters: ([^,}\n]+)/g)]
    .map((m) => m[1]?.trim())
    .filter((filters) => !filters?.startsWith('{'));
  expect(sent.length).toBeGreaterThan(3);
  for (const filters of sent)
    expect([
      names.asked,
      `askLeftOut(${names.asked})`,
      `${names.asked} as Record<string`,
    ]).toContain(filters);
});
