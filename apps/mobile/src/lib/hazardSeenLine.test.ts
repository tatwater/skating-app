import { describe, expect, it } from 'vitest';
import { hazardSeenLine } from './hazardSeenLine';

const when = (at: number) => `on day ${at}`;
const h = { firstReportedAt: 1, lastConfirmedAt: 2 };

describe('hazardSeenLine', () => {
  it('says nobody else has confirmed it only when nobody else has seen it', () => {
    expect(hazardSeenLine(h, null, when)).toBe(
      'Reported on day 1 · nobody else has confirmed it yet.',
    );
    expect(hazardSeenLine({ ...h, seenByAnother: 'last' }, null, when)).toBe(
      'Reported on day 1 · last seen on day 2 by another skater.',
    );
    const own = { ...h, seenByAnother: 'before' as const, seenAgainByReporter: true };
    expect(hazardSeenLine({ ...own, clusterLastConfirmedAt: 3 }, null, when)).toBe(
      'Reported on day 1 · last seen on day 3 by the same skater.',
    );
    // Seen by somebody before the time it’s dated, and by nobody since.
    expect(hazardSeenLine({ ...h, lastConfirmedAt: 1, seenByAnother: 'before' }, null, when)).toBe(
      'Reported on day 1.',
    );
  });

  it('says who stands behind it, where somebody does', () => {
    expect(hazardSeenLine(h, 'confirmed by Pat', when)).toBe(
      'Reported on day 1 · confirmed by Pat.',
    );
  });
});
