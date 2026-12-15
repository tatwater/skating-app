import { DEFAULT_SEASON_WATCH_SETTINGS, fahrenheitToCelsius } from '@skating/core';
import {
  IMAGERY_FOOTER,
  renderHudText,
  SEASON_FOOTER,
  type StaffContent,
  staffEmail,
} from '@skating/email';
import { describe, expect, it } from 'vitest';

import { inlineText, legacyBlockToHud } from './emailBlocks';
import {
  composeImageryAlert,
  composeSeasonEmail,
  countWord,
  degreesF,
  longDate,
  monthDay,
  newYorkDate,
  seasonTitle,
  shareWord,
  shortWeekday,
} from './seasonWatchEmails';

/**
 * The four emails as the founder settled them (2026-10-06; the HUD frame, B08), as the staff
 * content each sends — so a copy change is a visible diff here, not a surprise in an inbox.
 */

const ctx = {
  season: 'winter-2026-27',
  settings: DEFAULT_SEASON_WATCH_SETTINGS,
  sentinelNames: ['Upper Lake of the Clouds', 'Eagle Lake', 'Kinsman Pond'],
};

const compose = (email: Parameters<typeof composeSeasonEmail>[0], c = ctx) =>
  composeSeasonEmail(email, c);

/** The plain-text part a mail client shows, as the send renders it. */
const asText = (content: StaffContent) =>
  renderHudText({
    ...staffEmail(content, { stamp: '03 OCT 2026 · 08:00 EDT', webAppUrl: 'https://app.test' }),
    ref: '0000-0000',
  });

/** One block of a kind, by kind. */
const blockOf = <K extends StaffContent['blocks'][number]['kind']>(c: StaffContent, kind: K) =>
  c.blocks.find((b) => b.kind === kind) as Extract<StaffContent['blocks'][number], { kind: K }>;

describe('the season emails (D212)', () => {
  it('1 — the ice watch has begun, set off by a sentinel, and the road ahead', () => {
    const email = compose({
      kind: 'opened',
      date: '2026-10-03',
      sentinels: [
        { name: 'Upper Lake of the Clouds', state: 'NH', lowC: -0.4 },
        { name: 'Eagle Lake', state: 'NH', lowC: 0 },
      ],
      corpus: { frozen: 0, reporting: 25 },
    });
    expect(email).toEqual({
      subject: 'Winter 2026-27: Ice Watch Has Begun',
      channel: 'ICE WATCH',
      meta: ['WINTER 2026-27'],
      title: 'Ice watch began on Saturday, October 3',
      blocks: [
        {
          kind: 'lede',
          text: "The cold has started at our sentinel lakes. It's a weather signal, not a sign of ice.",
        },
        {
          kind: 'facts',
          rows: [
            {
              label: 'Set off by',
              value: 'Upper Lake of the Clouds, NH · sentinel · low 31.3°F (−0.4°C) on Sat, Oct 3',
              note: ' · and one more',
            },
            {
              label: 'The rule',
              value:
                'A sentinel lake has one night at or below 32°F, or 10% of the ordinary lakes we sample have one.',
            },
            {
              label: 'What changes',
              value:
                "Gli sweeps the weather every day. When the first 20°F night comes, you'll be asked to press Start imagery.",
            },
            {
              label: 'Still to come',
              value: 'START IMAGERY → WINTER SET IN → WATCH ENDED',
              mono: true,
            },
          ],
        },
      ],
      // The opening email sends its reader where Start imagery is pressed.
      button: { label: 'Open imagery', path: '/admin/machinery/imagery' },
      footer: SEASON_FOOTER,
    });
    // One sentinel alone has no "and more".
    const one = compose({
      kind: 'opened',
      date: '2026-10-03',
      sentinels: [{ name: 'Kinsman Pond', lowC: -1 }],
      corpus: { frozen: 0, reporting: 25 },
    });
    expect(blockOf(one, 'facts').rows[0]).toEqual({
      label: 'Set off by',
      value: 'Kinsman Pond · sentinel · low 30.2°F (−1.0°C) on Sat, Oct 3',
    });
  });

  it('1 — opened by the ordinary lakes, under edited settings, after a reset', () => {
    const email = compose(
      {
        kind: 'opened',
        date: '2026-11-04',
        sentinels: [],
        corpus: { frozen: 4, reporting: 25 },
        replaces: { opensOn: '2026-10-03', detectedAt: Date.parse('2026-10-04T20:46:00Z') },
      },
      {
        ...ctx,
        sentinelNames: [],
        settings: {
          ...DEFAULT_SEASON_WATCH_SETTINGS,
          sentinelNights: 3,
          winterFraction: 0.6,
          winterWindowNights: 21,
          winterEnterNights: 14,
          thawRunDays: 14,
        },
      },
    );
    expect(blockOf(email, 'lede').text).toBe(
      "The cold has started across our lakes. It's a weather signal, not a sign of ice.",
    );
    // The reset is said first, and by the New York day the old notice went out on.
    expect(email.blocks[1]).toEqual({
      kind: 'caution',
      text: 'This replaces the notice from Sunday, October 4: the watch was reset and began again under the current settings.',
    });
    const rows = blockOf(email, 'facts').rows;
    expect(rows[0]).toEqual({
      label: 'Set off by',
      value: '4 of 25 ordinary lakes at or below freezing on Wed, Nov 4',
    });
    expect(rows[1]?.value).toBe(
      'A sentinel lake has three nights in a row at or below 32°F, or 10% of the ordinary lakes we sample have one.',
    );
  });

  it('2 — time to start satellite imagery', () => {
    const email = compose({
      kind: 'imagery',
      date: '2026-10-06',
      sites: [{ name: 'Upper Lake of the Clouds', state: 'NH', lowC: -7.1 }],
    });
    expect(email).toEqual({
      subject: 'Winter 2026-27: Time to Start Satellite Imagery',
      channel: 'ICE WATCH',
      meta: ['WINTER 2026-27'],
      title: 'First 20°F night: Tuesday, October 6',
      blocks: [
        {
          kind: 'lede',
          text: "It's time to start this season's satellite imagery. Press Start imagery on the Imagery page in Machinery.",
        },
        {
          kind: 'table',
          columns: ['Sentinel', 'Low, Oct 6'],
          rows: [['Upper Lake of the Clouds, NH', '19.2°F (−7.1°C)']],
        },
      ],
      button: { label: 'Open imagery', path: '/admin/machinery/imagery' },
      footer: SEASON_FOOTER,
    });
  });

  it('3 — winter has set in region-wide on a window of nights, and says it is weather, not ice', () => {
    const email = compose({
      kind: 'winter',
      date: '2026-10-19',
      frozen: [
        { name: 'Umbagog Lake', state: 'ME', lowC: -3.1 },
        { name: 'Flagstaff Lake', state: 'ME', lowC: -2.7 },
      ],
      reporting: 3,
      nights: 11,
    });
    expect(email.subject).toBe('Winter 2026-27: Winter Has Set In Region-Wide');
    expect(email.title).toBe('Winter set in region-wide on Monday, October 19');
    expect(email.meta).toEqual(['2 OF 3 LAKES']);
    expect(email.button).toEqual({ label: 'Open seasons', path: '/admin/seasons' });
    expect(blockOf(email, 'lede').text).toBe(
      "2 of 3 ordinary lakes had a night at or below 32°F. On 11 of the last 14 nights, at least half of them froze; the rule needs 10. That's the weather turning, not ice forming. The watch keeps running until spring.",
    );
    expect(blockOf(email, 'table')).toEqual({
      kind: 'table',
      columns: ['Lake', 'Low, Oct 19'],
      rows: [
        ['Umbagog Lake, ME', '26.4°F (−3.1°C)'],
        ['Flagstaff Lake, ME', '27.1°F (−2.7°C)'],
      ],
    });
    // Saved as the old one-night rule, the lede says no window at all, rather than "1 of the last 1".
    const one = composeSeasonEmail(
      {
        kind: 'winter',
        date: '2026-10-19',
        frozen: [{ name: 'A', lowC: -1 }],
        reporting: 2,
        nights: 1,
      },
      {
        ...ctx,
        settings: { ...DEFAULT_SEASON_WATCH_SETTINGS, winterWindowNights: 1, winterEnterNights: 1 },
      },
    );
    expect(blockOf(one, 'lede').text).toBe(
      "1 of 2 ordinary lakes had a night at or below 32°F. That's the weather turning, not ice forming. The watch keeps running until spring.",
    );
    // A winter set in by one night, before the window (D290), has no window count to state either.
    const legacy = compose({
      kind: 'winter',
      date: '2026-10-19',
      frozen: [
        { name: 'A', lowC: -1 },
        { name: 'B', lowC: -1 },
      ],
      reporting: 3,
    });
    expect(blockOf(legacy, 'lede').text).not.toContain('of the last');
    const none = compose({ kind: 'winter', date: '2026-10-19', frozen: [], reporting: 0 });
    expect(none.meta).toEqual(['0 OF 0 LAKES']);
    expect(blockOf(none, 'lede').text).toContain('0 of 0');
  });

  it('a long list of lows lies as two halves side by side; twelve or fewer stay one column', () => {
    const lakes = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `L${i}`, lowC: -1 }));
    const long = compose({ kind: 'winter', date: '2026-10-19', frozen: lakes(13), reporting: 20 });
    expect(blockOf(long, 'table').split).toBe(true);
    const short = compose({ kind: 'winter', date: '2026-10-19', frozen: lakes(12), reporting: 20 });
    expect(blockOf(short, 'table')).not.toHaveProperty('split');
  });

  it('4 — the ice watch has ended', () => {
    const email = compose({ kind: 'closed', date: '2027-05-05', sitesSampled: 25 });
    expect(email.subject).toBe('Winter 2026-27: Ice Watch Has Ended');
    expect(email.title).toBe('The ice watch ended on Wednesday, May 5');
    expect(email.button).toEqual({ label: 'Open seasons', path: '/admin/seasons' });
    expect(blockOf(email, 'lede').text).toContain(
      'not a claim that any particular lake is unskateable',
    );
    expect(blockOf(email, 'facts').rows).toEqual([
      {
        label: 'Why',
        value:
          'Ten nights in a row with no freeze at any of the 25 lakes we sample, long enough to count as a thaw.',
      },
      { label: 'Standing down', value: 'The daily weather sweep and satellite imagery' },
      { label: 'Back', value: 'Next fall, with the first cold nights' },
    ]);
  });

  it('an admin alert from the imagery job', () => {
    const alert = composeImageryAlert(
      'winter-2026-27',
      'Satellite imagery is not configured',
      'Missing FLY_IMAGE.',
    );
    expect(alert).toMatchObject({
      subject: 'Winter 2026-27: Satellite Imagery Needs a Look',
      channel: 'IMAGERY',
      meta: ['WINTER 2026-27'],
      title: 'Satellite imagery is not configured',
      button: { label: 'Open imagery', path: '/admin/machinery/imagery' },
      footer: IMAGERY_FOOTER,
    });
    expect(blockOf(alert, 'facts').rows[0]).toEqual({
      label: 'What happened',
      value: 'Missing FLY_IMAGE.',
    });
    expect(asText(alert)).toContain('Missing FLY_IMAGE.');
    expect(asText(alert)).toContain('Open imagery: https://app.test/admin/machinery/imagery');
  });

  it('never says skateable, safe or ice in a way that claims any (D3)', () => {
    const all = [
      compose({
        kind: 'opened',
        date: '2026-10-03',
        sentinels: [{ name: 'A', lowC: -1 }],
        corpus: { frozen: 0, reporting: 1 },
      }),
      compose({
        kind: 'opened',
        date: '2026-10-03',
        sentinels: [],
        corpus: { frozen: 1, reporting: 1 },
        replaces: { opensOn: '2026-10-01', detectedAt: Date.parse('2026-10-01T12:00:00Z') },
      }),
      compose({ kind: 'imagery', date: '2026-10-06', sites: [] }),
      compose({ kind: 'winter', date: '2026-10-19', frozen: [], reporting: 1 }),
      compose({ kind: 'winter', date: '2026-10-19', frozen: [], reporting: 1, nights: 11 }),
      compose({ kind: 'closed', date: '2027-05-05', sitesSampled: 1 }),
      composeImageryAlert('winter-2026-27', 'A problem', 'Its detail.'),
    ]
      .map(asText)
      .join(' ');
    expect(all).not.toMatch(/\bsafe\b|good to go|skating season has begun/i);
    expect(all).not.toMatch(/\bskateable\b/i);
  });
});

describe('formatting helpers', () => {
  it.each([
    [0, '32°F'],
    [fahrenheitToCelsius(20), '20°F'],
    [-20, '−4°F'],
    [-0.5, '31.1°F'],
  ])('%d °C as a line reads %s', (c, f) => {
    expect(degreesF(c)).toBe(f);
  });

  it('words, shares, titles and dates', () => {
    expect(countWord(3)).toBe('three');
    expect(countWord(14)).toBe('14');
    expect(shareWord(0.5)).toBe('half');
    expect(shareWord(0.1)).toBe('10%');
    expect(seasonTitle('winter-2026-27')).toBe('Winter 2026-27');
    expect(longDate('2027-01-01')).toBe('Friday, January 1');
    // 1am UTC on 5 October is still the 4th in New York.
    expect(newYorkDate(Date.parse('2026-10-05T01:00:00Z'))).toBe('2026-10-04');
    expect(monthDay('2026-12-08')).toBe('Dec 8');
    expect(monthDay('2026-05-31')).toBe('May 31');
    expect(shortWeekday('2026-11-21')).toBe('Sat, Nov 21');
  });
});

describe('emailBlocks (the blocks queued before B08)', () => {
  it('reads the two inline marks as their words', () => {
    expect(inlineText('Press **Start** on `Imagery`')).toBe('Press Start on Imagery');
    expect(inlineText('a ** b')).toBe('a ** b');
  });

  it('reads each old block as the HUD block it became, its marks dropped', () => {
    expect(legacyBlockToHud({ kind: 'heading', text: '**H**' })).toEqual({
      kind: 'heading',
      text: 'H',
    });
    expect(legacyBlockToHud({ kind: 'paragraph', text: 'Press **Start**' })).toEqual({
      kind: 'paragraph',
      text: 'Press Start',
    });
    expect(legacyBlockToHud({ kind: 'list', items: ['`a`', 'b'] })).toEqual({
      kind: 'list',
      items: ['a', 'b'],
    });
    expect(
      legacyBlockToHud({
        kind: 'table',
        columns: ['**Name**', 'Low'],
        rows: [['`Clouds`', '31°F']],
      }),
    ).toEqual({ kind: 'table', columns: ['Name', 'Low'], rows: [['Clouds', '31°F']] });
  });

  it('a plain block is a stranger’s words: kept exactly as typed, marks and all', () => {
    const words = 'It says **closed** and `thin` <b>here</b> & there';
    expect(legacyBlockToHud({ kind: 'plain', text: words })).toEqual({
      kind: 'paragraph',
      text: words,
    });
  });

  it('a quote block is a stranger’s words kept a quotation, exactly as typed', () => {
    const words = 'It says **closed** <b>here</b>\nand `thin` & there';
    expect(legacyBlockToHud({ kind: 'quote', text: words })).toEqual({
      kind: 'quote',
      text: words,
    });
  });
});
