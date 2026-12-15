/**
 * The season watch's four staff emails (A06i §4, D212), as settled with the founder on 2026-10-06.
 *
 * ⚠ **"Ice watch", never "season".** The first version announced *"Skating season winter-2026-27
 * has begun"* on a night two summits touched 32 °F and nobody was skating. Every subject here says
 * *Ice Watch*, and the opening email says in so many words that daily monitoring has begun — not
 * skating, and not ice (D3). The winter email says plainly that it measures air, not ice.
 *
 * Pure: everything a message reports arrives in its queued entry, so the copy is a function of what
 * was measured that night and of the settings that measured it.
 */

import {
  celsiusToFahrenheit,
  formatLow,
  type SeasonWatchSettings,
  seasonEmailLink,
  windowOptions,
  winterWindow,
} from '@skating/core';
import { IMAGERY_FOOTER, SEASON_FOOTER, type StaffContent } from '@skating/email';
import type { Infer } from 'convex/values';

import type { namedSiteLow, seasonEmail } from './seasonWatchValidators';

export type SeasonEmail = Infer<typeof seasonEmail>;
type NamedSiteLow = Infer<typeof namedSiteLow>;

/** A season email, composed: the staff frame's content (B08), its button included. */
export type ComposedEmail = StaffContent;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The calendar day in New York — the day "one email a day" counts in (D212). */
export function newYorkDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}

/** `2026-10-03` → `Saturday, October 3`. A label, so read in UTC — it names a night, not an instant. */
export function longDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** `2026-10-03` → `October 3`. */
export function shortDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** `winter-2026-27` → `Winter 2026-27`. */
export function seasonTitle(season: string): string {
  return season.replace(/^winter-/, 'Winter ');
}

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

/** Words up to ten, digits after — the way the copy reads aloud. */
export function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

/** `0.5` → `half`, otherwise a whole percent. */
export function shareWord(fraction: number): string {
  return fraction === 0.5 ? 'half' : `${Math.round(fraction * 100)}%`;
}

/** A temperature line as the founder reads it: `32°F`, one decimal only when it needs one. */
export function degreesF(c: number): string {
  const f = Math.round(celsiusToFahrenheit(c) * 10) / 10;
  return `${Number.isInteger(f) ? f.toFixed(0) : f.toFixed(1)}°F`.replace('-', '−');
}

function siteName(site: { name: string; state?: string | undefined }): string {
  return site.state ? `${site.name}, ${site.state}` : site.name;
}

/** `2026-12-08` → `Dec 8`: a table head's day. */
export function monthDay(date: string): string {
  return shortDate(date).replace(/^(\w{3})\w*/, '$1');
}

/** `2026-11-21` → `Sat, Nov 21`. */
export function shortWeekday(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]?.slice(0, 3)}, ${monthDay(date)}`;
}

function lowsTable(label: string, date: string, sites: readonly NamedSiteLow[]) {
  return {
    kind: 'table' as const,
    columns: [label, `Low, ${monthDay(date)}`],
    rows: sites.map((s) => [siteName(s), formatLow(s.lowC)]),
    // A long list sits as two halves side by side, as the winter email's does.
    ...(sites.length > 12 ? { split: true } : {}),
  };
}

/** The button every season email ends with: where `seasonEmailLink` sends its kind. */
function seasonButton(kind: SeasonEmail['kind']): NonNullable<StaffContent['button']> {
  const path = seasonEmailLink(kind);
  return { label: path === '/admin/seasons' ? 'Open seasons' : 'Open imagery', path };
}

function nightsPhrase(nights: number): string {
  return nights === 1 ? 'one night' : `${countWord(nights)} nights in a row`;
}

export interface EmailContext {
  season: string;
  settings: SeasonWatchSettings;
  /** The sentinel names the watch reads, in roster order, for the rule sentence. */
  sentinelNames: readonly string[];
}

/** Where every imagery sentence sends its reader (B01-8b-2): Machinery › Imagery, not the Seasons page. */
const IMAGERY_PAGE = 'the Imagery page in Machinery';

/** The road ahead, as the opening email draws it. */
const STILL_TO_COME = 'START IMAGERY → WINTER SET IN → WATCH ENDED';

export function composeSeasonEmail(email: SeasonEmail, ctx: EmailContext): ComposedEmail {
  const title = seasonTitle(ctx.season);
  const meta = [title.toUpperCase()];
  const { settings } = ctx;
  const freezing = degreesF(settings.freezeC);
  const nudge = degreesF(settings.imageryNudgeC);
  const { window, enter } = winterWindow(windowOptions(settings));
  const frame = {
    channel: 'ICE WATCH',
    footer: SEASON_FOOTER,
    button: seasonButton(email.kind),
  };

  switch (email.kind) {
    case 'opened': {
      const bySentinel = email.sentinels.length > 0;
      const first = email.sentinels[0];
      const more = email.sentinels.length - 1;
      const setOffBy =
        bySentinel && first
          ? {
              label: 'Set off by',
              value: `${siteName(first)} · sentinel · low ${formatLow(first.lowC)} on ${shortWeekday(email.date)}`,
              ...(more > 0 ? { note: ` · and ${countWord(more)} more` } : {}),
            }
          : {
              label: 'Set off by',
              value: `${email.corpus.frozen} of ${email.corpus.reporting} ordinary lakes at or below freezing on ${shortWeekday(email.date)}`,
            };
      const rule = `A sentinel lake has ${nightsPhrase(settings.sentinelNights)} at or below ${freezing}, or ${shareWord(settings.corpusFraction)} of the ordinary lakes we sample have one.`;
      return {
        ...frame,
        subject: `${title}: Ice Watch Has Begun`,
        meta,
        title: `Ice watch began on ${longDate(email.date)}`,
        blocks: [
          {
            kind: 'lede',
            text: bySentinel
              ? "The cold has started at our sentinel lakes. It's a weather signal, not a sign of ice."
              : "The cold has started across our lakes. It's a weather signal, not a sign of ice.",
          },
          ...(email.replaces
            ? [
                {
                  kind: 'caution' as const,
                  // The notice went out on its New York day, so it is named by that day (D212's clock).
                  text: `This replaces the notice from ${longDate(newYorkDate(email.replaces.detectedAt))}: the watch was reset and began again under the current settings.`,
                },
              ]
            : []),
          {
            kind: 'facts',
            rows: [
              setOffBy,
              { label: 'The rule', value: rule },
              {
                label: 'What changes',
                value: `Gli sweeps the weather every day. When the first ${nudge} night comes, you'll be asked to press Start imagery.`,
              },
              { label: 'Still to come', value: STILL_TO_COME, mono: true },
            ],
          },
        ],
      };
    }

    case 'imagery':
      return {
        ...frame,
        subject: `${title}: Time to Start Satellite Imagery`,
        meta,
        title: `First ${nudge} night: ${longDate(email.date)}`,
        blocks: [
          {
            kind: 'lede',
            text: `It's time to start this season's satellite imagery. Press Start imagery on ${IMAGERY_PAGE}.`,
          },
          lowsTable('Sentinel', email.date, email.sites),
        ],
      };

    case 'winter': {
      // A winter set in before D290 has no window count: one night set it in, against the share.
      const over =
        email.nights === undefined || window === 1
          ? ''
          : ` On ${email.nights} of the last ${window} nights, at least ${shareWord(settings.winterFraction)} of them froze; the rule needs ${enter}.`;
      return {
        ...frame,
        subject: `${title}: Winter Has Set In Region-Wide`,
        meta: [`${email.frozen.length} OF ${email.reporting} LAKES`],
        title: `Winter set in region-wide on ${longDate(email.date)}`,
        blocks: [
          {
            kind: 'lede',
            text: `${email.frozen.length} of ${email.reporting} ordinary lakes had a night at or below ${freezing}.${over} That's the weather turning, not ice forming. The watch keeps running until spring.`,
          },
          lowsTable('Lake', email.date, email.frozen),
        ],
      };
    }

    case 'closed': {
      const nights = countWord(settings.thawRunDays);
      return {
        ...frame,
        subject: `${title}: Ice Watch Has Ended`,
        meta,
        title: `The ice watch ended on ${longDate(email.date)}`,
        blocks: [
          {
            kind: 'lede',
            text: 'This is about the weather, not a claim that any particular lake is unskateable. Skaters can still report wherever they go.',
          },
          {
            kind: 'facts',
            rows: [
              {
                label: 'Why',
                value: `${nights[0]?.toUpperCase()}${nights.slice(1)} nights in a row with no freeze at any of the ${email.sitesSampled} lakes we sample, long enough to count as a thaw.`,
              },
              { label: 'Standing down', value: 'The daily weather sweep and satellite imagery' },
              { label: 'Back', value: 'Next fall, with the first cold nights' },
            ],
          },
        ],
      };
    }
  }
}

/** An admin-only alert from the live imagery job (founder, 2026-10-06: admins, not all staff). */
export function composeImageryAlert(
  season: string,
  problem: string,
  detail: string,
): ComposedEmail {
  return {
    subject: `${seasonTitle(season)}: Satellite Imagery Needs a Look`,
    channel: 'IMAGERY',
    meta: [seasonTitle(season).toUpperCase()],
    title: problem,
    blocks: [
      { kind: 'lede', text: 'At most one of these a day for each kind of problem.' },
      {
        kind: 'facts',
        rows: [
          { label: 'What happened', value: detail },
          {
            label: 'Where to look',
            value: `The run history and each failed cut's log are on ${IMAGERY_PAGE}.`,
          },
          {
            label: 'Next try',
            value: 'Nothing is retried until the next scheduled check, about 6 hours from now.',
          },
        ],
      },
    ],
    button: { label: 'Open imagery', path: '/admin/machinery/imagery' },
    footer: IMAGERY_FOOTER,
  };
}
