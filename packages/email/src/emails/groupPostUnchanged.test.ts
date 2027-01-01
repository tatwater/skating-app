import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GROUP_POST_SPARSE, GROUP_POST_TWO_LAKES } from '../fixtures';
import { renderHud } from '../hud/render';
import { groupPostEmail } from './groupPost';

/**
 * A post with no thin ice reads as it did before the thin-ice warning (D502), byte for byte: the
 * text in full, the HTML by its hash. Snapshots taken before the warning was built, and since then
 * with one line more: how few readings the thickness rests on (D706). A change to the layout itself
 * updates them (`pnpm --filter @skating/email exec vitest run -u`).
 */
describe('a group post with no thin ice', () => {
  for (const [name, input] of Object.entries({
    'two lakes': GROUP_POST_TWO_LAKES,
    sparse: GROUP_POST_SPARSE,
  })) {
    it(`${name}: the same bytes as before the warning`, async () => {
      const r = await renderHud(groupPostEmail(input), { base: 'https://skate.report' });
      expect(r.text).toMatchSnapshot('text');
      expect(createHash('sha256').update(r.html).digest('hex')).toMatchSnapshot('html');
    });
  }
});
