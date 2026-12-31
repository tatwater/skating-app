import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PEER_WINDOW_MS, type PeerCard, peerLine, peerSuggestions } from './peerSuggestions';

const NOW = Date.UTC(2026, 0, 10, 20);
const HOUR = 60 * 60 * 1000;

function card(username: string, ageHours: number, extra: Partial<PeerCard> = {}): PeerCard {
  return {
    skateEndTime: NOW - ageHours * HOUR,
    iceTypes: [],
    surfaceTags: [],
    author: { username },
    ...extra,
  };
}

describe('peerSuggestions (§4.4 / D188)', () => {
  it('counts distinct reporters per value inside the window, excluding the author, sorted by count', () => {
    const cards = [
      card('ann', 2, { iceTypes: ['black_ice'], surfaceTags: ['glass'], skateQuality: 'good' }),
      card('ann', 5, { iceTypes: ['black_ice'], surfaceTags: ['glass'] }), // ann twice — one vote
      card('bob', 3, {
        iceTypes: ['shell_ice', 'black_ice'],
        skateQuality: 'good',
        suitability: 'dont_go',
      }),
      card('me', 1, { iceTypes: ['snow_ice'] }), // the author's own
      card('cat', 30, { iceTypes: ['black_ice'] }), // last week
      { ...card('dan', -2, { iceTypes: ['black_ice'] }) }, // a clock in the future
    ];
    const s = peerSuggestions(cards, { now: NOW, authorUsername: 'me' });
    expect(s.reporters).toBe(2);
    expect(s.iceTypes).toEqual([
      { key: 'black_ice', count: 2, lastAt: NOW - 2 * HOUR },
      { key: 'shell_ice', count: 1, lastAt: NOW - 3 * HOUR },
    ]);
    expect(s.surfaceTags).toEqual([{ key: 'glass', count: 1, lastAt: NOW - 2 * HOUR }]);
    expect(s.quality).toEqual([{ key: 'good', count: 2, lastAt: NOW - 2 * HOUR }]);
    expect(s.suitability).toEqual([{ key: 'dont_go', count: 1, lastAt: NOW - 3 * HOUR }]);
    expect(s.span).toEqual({ from: NOW - 3 * HOUR, to: NOW - 2 * HOUR });
    expect(PEER_WINDOW_MS).toBe(24 * HOUR);
  });

  it('an empty window offers nothing', () => {
    const s = peerSuggestions([card('ann', 40)], { now: NOW });
    expect(s.reporters).toBe(0);
    expect(s.iceTypes).toEqual([]);
    expect(s.span).toBeUndefined();
  });
});

describe('peerLine', () => {
  // 3 PM on Saturday at the lake; NOW is 8 PM in London.
  const zone = { timeZone: 'America/New_York' };
  const line = (cards: PeerCard[], field: 'iceTypes' | 'suitability' = 'iceTypes', now = NOW) =>
    peerLine(peerSuggestions(cards, { now }), field, { now, ...zone });

  it('names up to three values and the number of people — as reporters, never as a count who said each; null with nothing to say', () => {
    expect(line([])).toBeNull();
    expect(line([card('ann', 2)])).toBeNull();
    expect(line([card('ann', 2, { iceTypes: ['shell_ice'] })])).toBe(
      'Someone said shell ice earlier today — same?',
    );
    expect(
      line([
        card('ann', 2, { iceTypes: ['black_ice', 'shell_ice', 'snow_ice'] }),
        card('bob', 3, { iceTypes: ['black_ice', 'shell_ice', 'snow_ice', 'white_ice'] }),
      ]),
    ).toBe('2 people reported earlier today: black ice, shell ice, snow ice — same?');
    // One of five said it: the line must not say five did.
    const five = ['a', 'b', 'c', 'd'].map((who) => card(who, 2));
    expect(line([...five, card('e', 1, { suitability: 'dont_go' })], 'suitability')).toBe(
      "5 people reported earlier today: don't go — same?",
    );
  });

  it('says yesterday once the reader’s midnight has passed', () => {
    const said = { iceTypes: ['black_ice'] as const };
    const at = (hour: number, minute = 0) => Date.UTC(2026, 0, 10, hour + 5, minute);
    const ann = (hour: number): PeerCard => ({
      ...card('ann', 0, { iceTypes: [...said.iceTypes] }),
      skateEndTime: at(hour),
    });
    const bob = (hour: number): PeerCard => ({ ...ann(hour), author: { username: 'bob' } });
    expect(line([ann(18)], 'iceTypes', at(23, 59))).toBe(
      'Someone said black ice earlier today — same?',
    );
    expect(line([ann(18)], 'iceTypes', at(24))).toBe(
      'Someone said black ice yesterday evening — same?',
    );
    expect(line([ann(9)], 'iceTypes', at(25))).toBe(
      'Someone said black ice yesterday morning — same?',
    );
    expect(line([ann(3)], 'iceTypes', at(25))).toBe('Someone said black ice yesterday — same?');
    expect(line([ann(9), bob(14)], 'iceTypes', at(25))).toBe(
      '2 people reported yesterday: black ice — same?',
    );
    expect(line([ann(14), bob(25)], 'iceTypes', at(30))).toBe(
      '2 people reported in the last day: black ice — same?',
    );
    // Said yesterday and again today: today's is the one that's asked about.
    expect(line([ann(14), ann(26)], 'iceTypes', at(30))).toBe(
      'Someone said black ice earlier today — same?',
    );
  });

  it('never says today of a report from another day (property)', () => {
    const start = Date.UTC(2026, 0, 1);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 365 * 24 * 60 }),
        fc.array(fc.integer({ min: 0, max: 24 * 60 }), { minLength: 1, maxLength: 4 }),
        fc.constantFrom('America/New_York', 'Asia/Kathmandu', 'UTC'),
        (nowMin, ages, timeZone) => {
          const now = start + nowMin * 60_000;
          const cards = ages.map((age, i) => ({
            ...card(`s${i}`, 0, { iceTypes: ['black_ice'] as PeerCard['iceTypes'] }),
            skateEndTime: now - age * 60_000,
          }));
          const text = peerLine(peerSuggestions(cards, { now }), 'iceTypes', { now, timeZone });
          const dayOf = (ms: number) =>
            new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(ms);
          const allToday = cards.every((c) => dayOf(c.skateEndTime) === dayOf(now));
          expect(text?.includes('earlier today')).toBe(allToday);
        },
      ),
    );
  });
});
