import { D3_MUST_CATCH, d3Banned } from '@skating/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  FAIRLEE_DEMOTED,
  FAIRLEE_REFUSED,
  INLET,
  INLET_NO_CAPABILITY,
  NORTH_COVE,
  rowOf,
  SHAKER,
  SUNAPEE_RIDGE,
} from './featuresFixtures';
import {
  chainOf,
  demoteLine,
  featureBodyPath,
  featureCard,
  mapCaption,
  monthYear,
  offered,
  refusalsSaid,
  sinceLine,
  sourceLine,
  thumbPaths,
} from './featuresModel';
import { FEATURE_WORDS as W } from './featureWords';

/**
 * **Board 4.10's rules, pure** (B01-7d, GR44, GR46, GR49): a card's lines, the chain, *Since then*,
 * the demote's line, the verb drawn and the refusal said once, the thumbnail's drawing — and D3 over
 * every word the handler can say. Dates are asked in a named zone, so CI's GMT-14 and GMT+11 agree.
 */

const ZONE = 'America/New_York';

describe('a card (GR44)', () => {
  it('says its kind, its title, its lake where the title is a bay’s, and where it came from', () => {
    expect(featureCard(rowOf(NORTH_COVE), ZONE)).toEqual({
      kicker: 'Shallow water (early thaw)',
      title: 'North cove',
      lake: 'Mascoma Lake',
      source: 'From a pattern · 3 of 4 winters',
      demoted: null,
    });
    // A title that is the lake's own: the lake isn't said twice.
    expect(featureCard(rowOf(SHAKER), ZONE)).toMatchObject({
      title: 'Mascoma Lake',
      lake: null,
      source: 'Drawn by Rowan · Nov 2025',
    });
    expect(featureCard(rowOf(INLET), ZONE).source).toBe('From a pin · Jan 2026');
    expect(featureCard(rowOf(FAIRLEE_DEMOTED), ZONE).demoted).toBe('Demoted · Nov 2026');
  });

  it('a drawing by someone no longer here says who drew it no more', () => {
    expect(sourceLine({ kind: 'drawn', by: null, at: Date.UTC(2025, 10, 15, 12) }, ZONE)).toBe(
      'Drawn · Nov 2025',
    );
  });

  it('a month is the console zone’s', () => {
    // 1 Jan 00:30 UTC is still December in New York.
    expect(monthYear(Date.UTC(2026, 0, 1, 0, 30), ZONE)).toBe('Dec 2025');
    expect(monthYear(Date.UTC(2026, 0, 1, 0, 30), 'UTC')).toBe('Jan 2026');
  });
});

describe('Where it came from', () => {
  it('a pattern: its pins and people, its winters, the window, the promotion, the feature now', () => {
    const chain = chainOf(NORTH_COVE, ZONE);
    expect(chain.map((l) => l.head)).toEqual([
      '5 pins from 4 people',
      'A pattern',
      'Promoted · 15 Oct 2025',
      'Known feature',
    ]);
    expect(chain[0]?.sub).toBe('2021–22 to 2024–25');
    expect(chain[1]?.sub).toMatch(/^Seen in 3 of 4 winters · first reported /);
    expect(chain[2]).toMatchObject({
      person: 'Avery Lindqvist',
      quote: 'Reported in the lee of the island most Marches',
    });
    expect(chain[3]).toMatchObject({ sub: W.drawnSince, now: true });
  });

  it('each person comes with their photo: who drew it, promoted it, took it off', () => {
    const by = (name: string) => ({
      userId: name as never,
      username: name,
      displayName: name,
      profileImageUrl: `https://img.test/${name}`,
    });
    const srcs = (item: typeof SHAKER) =>
      chainOf(item, ZONE).flatMap((l) => (l.personSrc === undefined ? [] : [l.personSrc]));
    const drawn = { ...SHAKER, source: { ...SHAKER.source, by: by('drew') } } as typeof SHAKER;
    expect(srcs(drawn)).toEqual(['https://img.test/drew']);
    const promoted = {
      ...NORTH_COVE,
      promoted: { ...NORTH_COVE.promoted, by: by('promoted') },
    } as typeof SHAKER;
    expect(srcs(promoted)).toEqual(['https://img.test/promoted']);
    const demoted = {
      ...FAIRLEE_DEMOTED,
      demoted: { ...FAIRLEE_DEMOTED.demoted, by: by('demoted') },
    } as typeof SHAKER;
    expect(srcs(demoted)).toContain('https://img.test/demoted');
  });

  it('a pin: its kind, when and by whom; drawn: by hand; demoted: who took it off and why', () => {
    expect(chainOf(INLET, ZONE)[0]).toMatchObject({
      head: 'A pin · Pressure ridge',
      sub: 'Reported 15 Jan 2026 by Kim',
    });
    expect(chainOf(SHAKER, ZONE).map((l) => l.head)).toEqual(['Drawn by hand', 'Known feature']);
    const off = chainOf(FAIRLEE_DEMOTED, ZONE);
    expect(off.at(-1)).toMatchObject({
      head: 'Demoted · 15 Nov 2026',
      person: 'Avery Lindqvist',
      sub: 'Off the map',
      quote: 'The brook was diverted last summer',
      now: true,
    });
    expect(off.at(-2)).toMatchObject({ head: 'Known feature', now: false });
  });

  it('a pattern of one winter says its winter once', () => {
    const one = {
      ...NORTH_COVE,
      origin: { ...(NORTH_COVE.origin as object), seasons: { first: 2024, last: 2024 } },
    } as typeof NORTH_COVE;
    expect(chainOf(one, ZONE)[0]?.sub).toBe('2024–25');
  });
});

describe('Since then, and the demote’s line (GR41, GR49)', () => {
  it('Since then: the pins that joined, none, or not recorded; none drawn without a pattern', () => {
    expect(sinceLine(NORTH_COVE, ZONE)).toBe(
      '1 more pin joined the pattern; the newest first reported 15 Mar 2026.',
    );
    expect(sinceLine(SUNAPEE_RIDGE, ZONE)).toBe(W.since(0, null));
    expect(sinceLine({ ...NORTH_COVE, since: null }, ZONE)).toBe(W.sinceNotRecorded);
    expect(sinceLine({ ...NORTH_COVE, since: { pins: 2, latest: null } }, ZONE)).toBe(
      '2 more pins joined the pattern.',
    );
    expect(sinceLine(INLET, ZONE)).toBeNull();
  });

  it('the pattern goes back to Recurrence only from this season’s pass, else waits for July', () => {
    expect(demoteLine(NORTH_COVE)).toBe(W.demoteToRecurrence);
    expect(demoteLine(SUNAPEE_RIDGE)).toBe(W.demoteWaits);
    expect(demoteLine(INLET)).toBe(W.demoteFromPin);
    expect(demoteLine(SHAKER)).toBe(W.demoteDrawn);
  });
});

describe('the verbs drawn, and a refusal said once', () => {
  it('Demote on the map, Reactivate off it; a refused verb is no button, its reason a line', () => {
    expect(offered(NORTH_COVE, 'demoteFeature')).toBe(true);
    expect(offered(NORTH_COVE, 'reactivateFeature')).toBe(false);
    expect(offered(FAIRLEE_DEMOTED, 'reactivateFeature')).toBe(true);
    expect(offered(FAIRLEE_REFUSED, 'reactivateFeature')).toBe(false);
    expect(refusalsSaid(FAIRLEE_REFUSED)).toEqual([
      'This feature’s pattern has been promoted again since; demote that one first.',
    ]);
    expect(refusalsSaid(INLET_NO_CAPABILITY)).toEqual(['Requires moderator role']);
    expect(refusalsSaid(NORTH_COVE)).toEqual([]);
  });

  it('the head map says since when it is on the map, or off it', () => {
    expect(mapCaption(NORTH_COVE, ZONE)).toBe('On the map since 15 Oct 2025');
    expect(mapCaption(FAIRLEE_DEMOTED, ZONE)).toBe('Off the map since 15 Nov 2026');
  });

  it('Open in Body is the lake’s Hazards tab with the feature lit', () => {
    expect(featureBodyPath('k1/7', 'bf1')).toBe('/admin/body/k1%2F7?tab=hazards&lit=feature%3Abf1');
  });
});

describe('the thumbnail draws the shape alone (GR44)', () => {
  it('a closed ring fills, an open one is a line, a lone point a dot; nothing is nothing', () => {
    const [area] = thumbPaths(NORTH_COVE.thumb, 76);
    expect(area?.closed).toBe(true);
    expect(area?.d.endsWith('Z')).toBe(true);
    const [line] = thumbPaths(SHAKER.thumb, 76);
    expect(line).toMatchObject({ closed: false });
    expect(thumbPaths([[[0, 0]]], 76)[0]?.d).toBe('M38 38h0');
    expect(thumbPaths([], 76)).toEqual([]);
  });

  it('every point lands inside the square, whatever the shape (fast-check)', () => {
    const pt = fc.tuple(
      fc.double({ min: -80, max: -60, noNaN: true }),
      fc.double({ min: 40, max: 48, noNaN: true }),
    );
    fc.assert(
      fc.property(
        fc.array(fc.array(pt, { minLength: 1, maxLength: 30 }), { maxLength: 3 }),
        (rings) => {
          for (const p of thumbPaths(rings as [number, number][][], 76)) {
            for (const n of p.d.match(/-?\d+(\.\d+)?/g) ?? []) {
              expect(Number(n)).toBeGreaterThanOrEqual(0);
              expect(Number(n)).toBeLessThanOrEqual(76);
            }
          }
        },
      ),
    );
  });
});

describe('D3: every word the lane can say (GR50)', () => {
  it('carries no banned stem, whatever it is handed', () => {
    const said: string[] = [];
    for (const value of Object.values(W)) if (typeof value === 'string') said.push(value);
    for (const n of [0, 1, 2, 1_000]) {
      said.push(
        W.fromPattern(n, 4),
        W.pinsFrom(n, n),
        W.seenIn(n, 4, 'late Feb to Mar'),
        W.seenIn(n, 4, null),
        W.since(n, '12 Mar 2026'),
        W.since(n, null),
      );
    }
    said.push(
      W.fromPin('Jan 2026'),
      W.drawnBy('Rowan', 'Nov 2025'),
      W.drawnBy(null, 'Nov 2025'),
      W.promotedOn('15 Oct 2025'),
      W.onTheMapSince('15 Oct 2025'),
      W.offTheMapSince('15 Nov 2026'),
      W.demotedIn('Nov 2026'),
      W.thumb('Delta', 'North cove'),
      W.winterSpan('2021–22', '2024–25'),
      W.aPin('Pressure ridge'),
      W.reportedBy('15 Jan 2026', 'Kim'),
      W.reportedBy('15 Jan 2026', null),
      W.drawnOn('15 Nov 2025', 'Rowan'),
      W.demotedOn('15 Nov 2026'),
      W.demotedWhy('Avery', 'The brook was diverted'),
      W.demotedWhy(null, null),
      W.receiptDemoted('North cove'),
      W.receiptReactivated('North cove'),
      W.mapKey('Delta'),
    );
    for (const item of [NORTH_COVE, INLET, SHAKER, SUNAPEE_RIDGE, FAIRLEE_DEMOTED]) {
      said.push(demoteLine(item), sinceLine(item, ZONE) ?? '');
      for (const link of chainOf(item, ZONE)) said.push(link.head, link.sub ?? '');
    }
    expect(said.length).toBeGreaterThan(60);
    // D3 (GR50): the one list (core's `d3Words`), as every pass surface's.
    for (const words of said) expect(d3Banned(words), words).toBeNull();
  });

  it('the stems catch what they are for', () => {
    for (const bad of [...D3_MUST_CATCH, 'the ice is safe here', 'will thaw early']) {
      expect(d3Banned(bad), bad).not.toBeNull();
    }
  });
});
