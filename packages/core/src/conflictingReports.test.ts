import { describe, expect, it } from 'vitest';
import { CONFLICTING_LABEL, CONFLICTING_WHY } from './conflictingReports';
import { buildFeedCardView, type FeedCardData } from './feed';
import { CORROBORATION_WINDOW_MS } from './reputationConfig';

const CARD: FeedCardData = {
  reportId: 'r1',
  waterBodyId: 'w1',
  bodyName: 'Mascoma Lake',
  skateEndTime: 0,
  iceTypes: [],
  surfaceTags: [],
  photoThumbUrls: [],
  author: { id: 'u1', displayName: 'Noreen', username: 'noreen' } as FeedCardData['author'],
  blocked: false,
};

describe('"Conflicting reports" (D660)', () => {
  it('says what conflicts: a rating, by someone else, in the window the server compares', () => {
    expect(CONFLICTING_WHY).toContain('rated this lake very differently within a week');
    expect(CORROBORATION_WINDOW_MS).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('takes no side, and never speaks for the ice (D3)', () => {
    for (const said of [CONFLICTING_LABEL, CONFLICTING_WHY]) {
      expect(said).not.toMatch(/\b(wrong|mistaken|trust|believe|better|worse|newer|latest)\b/i);
      expect(said).not.toMatch(
        /\b(un)?safe(ly|ty)?\b|skat(e)?able|good to go|\bclear\b|\bcareful/i,
      );
    }
  });

  it('reaches a card, and is false where nothing disagrees', () => {
    expect(buildFeedCardView({ ...CARD, conflicting: true }, 0).conflicting).toBe(true);
    expect(buildFeedCardView(CARD, 0).conflicting).toBe(false);
  });
});
