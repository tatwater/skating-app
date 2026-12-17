/**
 * **The library's parts, one at a time**, for the bench (Storybook's *Email/Blocks* and
 * *Email/Layout*): a sample of every block kind and of every layout variant, each a finished spec.
 * Typed so a new block kind can't land without a sample, and so without a story.
 */

import type { HudBlock, HudSpec } from './hud/spec';

type Sample<K extends HudBlock['kind']> = Extract<HudBlock, { kind: K }>;

/** A gray placeholder photo: a sample needs pixels, not a network. */
const photo = (w: number, h: number, label: string): string =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#9aa4ad"/><text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="${Math.round(h / 8)}" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`,
  )}`;

/** One sample per block kind, in the order the spec lists them. */
export const BLOCK_SAMPLES: { [K in HudBlock['kind']]: Sample<K> } = {
  lede: { kind: 'lede', text: 'Skaters posted on three lakes within your range today.' },
  paragraph: {
    kind: 'paragraph',
    text: 'The watch looks at every ordinary lake each night and writes down the coldest hour.',
  },
  heading: { kind: 'heading', text: 'What happens next' },
  list: {
    kind: 'list',
    items: [
      'A moderator reads every flag.',
      'Nothing you flag is shown to the person who posted it.',
      'You hear back when there’s a decision.',
    ],
  },
  facts: {
    kind: 'facts',
    rows: [
      { label: 'Lake', value: 'Mascoma Lake', note: ' · South end' },
      { label: 'Quality', value: 'Wind-roughened', note: ' after noon' },
      { label: 'Suitability', value: 'Dangerously false', tone: 'safety' },
      { label: 'Author', value: 'Pat Lacasse', sub: 'user_2pQ8xLm4' },
      { label: 'Was', value: 'pat@old.example', mono: true, strike: true },
    ],
  },
  quote: {
    kind: 'quote',
    label: 'A note from the moderator',
    text: 'Thanks for drawing this. It overlaps Lake Fairlee, so we merged the two.',
    rule: 'ice',
  },
  code: { kind: 'code', digits: '482916' },
  button: { kind: 'button', label: 'See the latest', href: 'https://skate.report/latest' },
  link: {
    kind: 'link',
    label: 'Comment on Pat’s post in the app',
    href: 'https://skate.report/report/r1',
  },
  caution: {
    kind: 'caution',
    text: "Each report is one skater's experience. Ice changes fast, so check it yourself before you go.",
  },
  table: {
    kind: 'table',
    columns: ['Lake', 'Low, Dec 8'],
    rows: [
      ['Mascoma Lake', '18°F'],
      ['Lake Fairlee', '19°F'],
      ['Lake Morey', '21°F'],
      ['Shadow Lake', '22°F'],
    ],
    split: true,
  },
  report: {
    kind: 'report',
    who: 'Joy Okafor',
    where: 'Treasure Island',
    when: 'WED 17 DEC · 10:05 AM',
    rating: 'GOOD',
    quote:
      "Two inches of snow on top so I didn't drill past the island. Edges along the east shore were gray and soft.",
  },
  lakes: {
    kind: 'lakes',
    lakes: [
      {
        name: 'Mascoma Lake',
        href: 'https://skate.report/water/w1',
        reports: [
          { who: 'Pat Lacasse', where: 'South end', time: '11:40 AM', rating: 'GOOD' },
          { who: 'Ana Whitcomb', where: 'The Narrows', time: '9:15 AM', rating: 'FAIR' },
        ],
      },
      {
        name: 'Shadow Lake',
        href: 'https://skate.report/water/w2',
        reports: [{ who: 'Sam Rivera', time: '8:30 AM', rating: 'POOR' }],
      },
    ],
  },
  letter: {
    kind: 'letter',
    paragraphs: [
      'Hi Ana,',
      'Thanks for writing in. The report you mentioned is back up now.',
      'Let me know if anything else looks off.',
    ],
    signoff: 'Teagan',
  },
  terms: {
    kind: 'terms',
    sections: [
      {
        num: '01',
        title: 'Gli is not a safety authority',
        runs: [
          {
            kind: 'p',
            text: 'Reports on Gli are **one skater’s experience** at one moment. You decide for yourself.',
          },
          { kind: 'list', items: ['Check the ice yourself.', 'Never skate alone.'] },
        ],
      },
    ],
  },
  image: {
    kind: 'image',
    src: photo(1200, 600, 'Track map'),
    alt: 'The skate’s track on Mascoma Lake',
    width: 1200,
    height: 600,
    caption: 'Pat’s track, 4.2 mi',
  },
  thumbs: {
    kind: 'thumbs',
    items: [1, 2, 3].map((n) => ({ src: photo(320, 320, `Photo ${n}`), n, alt: `Photo ${n}` })),
    more: 3,
  },
  chips: { kind: 'chips', label: 'Seen', items: ['Black ice', 'Snow patches', 'Pressure ridge'] },
  section: {
    kind: 'section',
    head: '02 · MASCOMA LAKE · SOUTH',
    time: '09:40–11:40',
    calls: { label: 'Pat’s call', who: 'Experienced only', rating: 'Good' },
  },
  legend: {
    kind: 'legend',
    track: 'Track 6.2 mi',
    hazards: '2 hazards',
    photos: '5 photos',
    link: { label: 'Explore in Gli', href: 'https://skate.report/water/w1' },
  },
};

/** The frame every block sample sits in: a plain notification card. */
export function blockSpec(block: HudBlock): HudSpec {
  return {
    subject: `The ${block.kind} block`,
    preview: `A sample of the ${block.kind} block.`,
    channel: 'KIT / BLOCKS',
    ref: '4C1D-90AE',
    meta: ['16 DEC 2026 · 20:00 EST'],
    title: `The ${block.kind} block`,
    blocks: [block],
    footer: { text: 'A sample from the email kit.' },
  };
}

const base: HudSpec = {
  subject: 'A report came in on Lake Fairlee',
  preview: 'Mark it helpful if it answers your question.',
  channel: 'BOUNTIES / ANSWERED',
  ref: '5F20-9E3D',
  meta: ['17 DEC 2026 · 10:22 EST', 'LAKE FAIRLEE'],
  title: 'A report came in on Lake Fairlee',
  blocks: [
    { kind: 'lede', text: 'Mark it helpful if it answers your question.' },
    BLOCK_SAMPLES.report,
    { kind: 'button', label: 'Read the report', href: 'https://skate.report/bounty/b1' },
    { kind: 'caution', text: BLOCK_SAMPLES.caution.text },
  ],
  footer: {
    text: 'You get this because “A report comes in on a lake I asked about” is on in your settings.',
    links: [
      { label: 'Choose which emails you get', href: 'https://skate.report/settings/notifications' },
      { label: 'unsubscribe from all', href: 'https://example.convex.site/unsubscribe' },
    ],
  },
};

/** Each of the layout's switches, on one email. */
export const LAYOUT_SAMPLES = {
  /** The HUD card in the ice tone: every skater email. */
  ice: base,
  /** The safety tone: red brackets, dot and rule, for a safety flag or ticket. */
  safety: {
    ...base,
    tone: 'safety',
    channel: 'STAFF / SAFETY FLAG',
    title: 'A report was flagged as dangerously false',
    blocks: [
      {
        kind: 'lede',
        text: 'A skater flagged this report. Please look before it misleads anyone.',
      },
      BLOCK_SAMPLES.facts,
      { kind: 'button', label: 'Open in the Inbox', href: 'https://skate.report/admin/inbox' },
      {
        kind: 'caution',
        text: 'Hide it first if it could send someone onto bad ice.',
        tone: 'safety',
      },
    ],
    footer: { text: 'Sent to every active moderator and admin.', mark: 'GLI · SKATE.REPORT/ADMIN' },
  },
  /** On dev: the amber banner, the `[DEV]` subject and the host in the footer's mark. */
  dev: { ...base, dev: { host: 'skating-app-eight.vercel.app' } },
  /** The group post's lighter version: no brackets, no REF, no END OF MESSAGE. */
  light: {
    subject: 'Mascoma Lake · South end',
    preview: 'Smooth black ice off the town beach.',
    variant: 'light',
    channel: 'VT NORDIC SKATING',
    meta: ['16 DEC 2026'],
    kicker: 'Mascoma Lake · South end',
    title: 'Smooth black ice off the town beach',
    byline: 'Pat Lacasse, on Gli',
    blocks: [
      BLOCK_SAMPLES.image,
      {
        kind: 'paragraph',
        text: 'Four inches near shore, thinner past the point. Skated about an hour.',
      },
      BLOCK_SAMPLES.chips,
      BLOCK_SAMPLES.thumbs,
      { kind: 'button', label: 'See the report', href: 'https://skate.report/report/r1' },
      BLOCK_SAMPLES.link,
    ],
    footer: { text: 'Pat shared this from Gli. Replies go to Pat.' },
  },
  /** A title long enough to wrap, and a meta line long enough to break between its items. */
  long: {
    ...base,
    meta: ['17 DEC 2026 · 10:22 EST', 'LAKE FAIRLEE', 'VIA STRAVA', 'RANGE 45 MI'],
    title: 'Three reports came in on Lake Champlain · Malletts Bay overnight',
  },
} satisfies Record<string, HudSpec>;
