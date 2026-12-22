/**
 * **What an email says, as a Convex validator** (B08, D443): `@skating/email`'s `HudBlock` and its
 * staff frame (`StaffContent`), so a mutation can compose a staff email from what it knows and hand
 * it across the scheduler to the sending action, which stamps, renders and sends it. A test holds
 * these to the library's types (`emailSpec.test.ts`), both ways.
 */

import { v } from 'convex/values';

const tone = v.union(v.literal('ice'), v.literal('safety'));

const fact = v.object({
  label: v.string(),
  value: v.string(),
  mono: v.optional(v.boolean()),
  strike: v.optional(v.boolean()),
  tone: v.optional(tone),
  note: v.optional(v.string()),
  sub: v.optional(v.string()),
});

const lakeReport = v.object({
  who: v.string(),
  where: v.optional(v.string()),
  time: v.string(),
  rating: v.optional(v.string()),
  mark: v.optional(v.string()),
});

const termsRun = v.union(
  v.object({ kind: v.literal('p'), text: v.string() }),
  v.object({ kind: v.literal('list'), items: v.array(v.string()) }),
);

export const hudBlock = v.union(
  v.object({ kind: v.literal('lede'), text: v.string() }),
  v.object({ kind: v.literal('paragraph'), text: v.string() }),
  v.object({ kind: v.literal('heading'), text: v.string() }),
  v.object({ kind: v.literal('list'), items: v.array(v.string()) }),
  v.object({ kind: v.literal('facts'), rows: v.array(fact) }),
  v.object({
    kind: v.literal('quote'),
    label: v.optional(v.string()),
    text: v.string(),
    rule: v.optional(tone),
  }),
  v.object({ kind: v.literal('code'), digits: v.string() }),
  v.object({ kind: v.literal('button'), label: v.string(), href: v.string() }),
  v.object({ kind: v.literal('link'), label: v.string(), href: v.string() }),
  v.object({
    kind: v.literal('caution'),
    lead: v.optional(v.string()),
    text: v.string(),
    tone: v.optional(tone),
  }),
  v.object({
    kind: v.literal('table'),
    columns: v.array(v.string()),
    rows: v.array(v.array(v.string())),
    split: v.optional(v.boolean()),
  }),
  v.object({
    kind: v.literal('report'),
    who: v.string(),
    where: v.optional(v.string()),
    when: v.string(),
    rating: v.optional(v.string()),
    mark: v.optional(v.string()),
    quote: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal('lakes'),
    lakes: v.array(
      v.object({
        name: v.string(),
        href: v.string(),
        reports: v.array(lakeReport),
        count: v.optional(v.number()),
      }),
    ),
  }),
  v.object({
    kind: v.literal('letter'),
    paragraphs: v.array(v.string()),
    signoff: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal('terms'),
    sections: v.array(v.object({ num: v.string(), title: v.string(), runs: v.array(termsRun) })),
  }),
  v.object({
    kind: v.literal('image'),
    src: v.string(),
    alt: v.string(),
    width: v.number(),
    height: v.number(),
    caption: v.optional(v.string()),
  }),
  v.object({
    kind: v.literal('thumbs'),
    items: v.array(v.object({ src: v.string(), n: v.number(), alt: v.string() })),
    more: v.optional(v.number()),
  }),
  v.object({ kind: v.literal('chips'), label: v.string(), items: v.array(v.string()) }),
  v.object({
    kind: v.literal('section'),
    head: v.string(),
    time: v.optional(v.string()),
    calls: v.optional(
      v.object({ label: v.string(), who: v.optional(v.string()), rating: v.optional(v.string()) }),
    ),
  }),
  v.object({
    kind: v.literal('legend'),
    track: v.optional(v.string()),
    hazards: v.optional(v.string()),
    photos: v.optional(v.string()),
    link: v.optional(v.object({ label: v.string(), href: v.string() })),
  }),
);

/** `@skating/email`'s `StaffContent`: a staff email before the send step stamps it. */
export const staffContent = v.object({
  subject: v.string(),
  preview: v.optional(v.string()),
  channel: v.string(),
  tone: v.optional(tone),
  meta: v.optional(v.array(v.string())),
  title: v.string(),
  blocks: v.array(hudBlock),
  button: v.optional(v.object({ label: v.string(), path: v.string() })),
  footer: v.optional(v.string()),
});
