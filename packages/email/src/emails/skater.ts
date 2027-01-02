/**
 * **The emails a skater gets** (D443), each from its facts. The words are the Paper mocks' (*Gli ·
 * Emails*); a sentence that names the ice says it is one person's experience and asks the reader to
 * check it themselves (D3), never that it is fine.
 */

import type { HudBlock, HudFact, HudLake, HudSpec } from '../hud/spec';

type Content = Omit<HudSpec, 'ref' | 'dev'>;

/** Where a notification email's footer points: the settings page and the one-click unsubscribe. */
export interface NotificationLinks {
  settingsUrl: string;
  unsubscribeUrl: string;
}

/** The sentence every notification footer starts with: why this came, in the settings' own words. */
export function notificationFooter(
  label: string,
  links: NotificationLinks,
  because?: string,
): Content['footer'] {
  return {
    text: `You get this because ${because ? `${because} and ` : ''}“${label}” is on in your settings.`,
    links: [
      { label: 'Choose which emails you get', href: links.settingsUrl },
      { label: 'unsubscribe from all', href: links.unsubscribeUrl },
    ],
  };
}

const ONE_SKATER =
  "Each report is one skater's experience. Ice changes fast, so check it yourself before you go.";
const THIS_SKATER =
  "This is one skater's experience. Ice changes fast, so check it yourself before you go.";
const BOUNTY_CAUTION =
  'Only go if you were already planning to. Nobody should head out on the ice just to answer a bounty.';

const caution = (text: string): HudBlock => ({ kind: 'caution', text });
const lede = (text: string): HudBlock => ({ kind: 'lede', text });
const button = (label: string, href: string): HudBlock => ({ kind: 'button', label, href });

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
/** "three lakes", "12 lakes": a person writes small counts as words. */
export function countWords(n: number, one: string, many: string): string {
  const word = n >= 0 && n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : String(n);
  return `${word} ${n === 1 ? one : many}`;
}

// ── The daily digest ────────────────────────────────────────────────────────────────────────────

export function digestEmail(input: {
  stamp: string;
  /** The reader's digest range, in miles, for the meta line; absent when it isn't known. */
  rangeMiles?: number;
  lakes: HudLake[];
  /**
   * The digest's whole size, when the email lists only part of it (a sender caps the reports per
   * lake and the lakes shown): the subject and the lede count these, not the rows drawn.
   */
  counts?: { reports: number; lakes: number };
  latestUrl: string;
  label: string;
  links: NotificationLinks;
}): Content {
  const n =
    input.counts?.reports ?? input.lakes.reduce((sum, l) => sum + (l.count ?? l.reports.length), 0);
  const k = input.counts?.lakes ?? input.lakes.length;
  const reports = `${n} new ${n === 1 ? 'report' : 'reports'} near you`;
  const subject =
    k === 1 ? `${reports} on ${input.lakes[0]?.name ?? 'a lake'}` : `${reports} across ${k} lakes`;
  const text = `Skaters posted on ${countWords(k, 'lake', 'lakes')} within your range today.`;
  return {
    subject,
    preview: text,
    channel: 'REPORTS / NEAR YOU',
    meta: [
      input.stamp,
      ...(input.rangeMiles !== undefined ? [`RANGE ${input.rangeMiles} MI`] : []),
    ],
    title: reports,
    blocks: [
      lede(text),
      { kind: 'lakes', lakes: input.lakes },
      button('See the latest', input.latestUrl),
      caution(ONE_SKATER),
    ],
    footer: notificationFooter(input.label, input.links),
  };
}

// ── A skate nobody reported ─────────────────────────────────────────────────────────────────────

export function skateDetectedEmail(input: {
  stamp: string;
  /** The lake's name, when the skate was on one we know. */
  lake?: string;
  /** "Mascoma Lake, Enfield, NH". */
  where?: string;
  /** "Tue, Dec 16, 9:40 am". */
  started: string;
  /** "Strava": where the skate came from, when it came from somewhere. */
  source?: string;
  /**
   * A watch's skate: the device as its maker writes it, "Garmin fēnix 8". It names the From row in
   * place of `source`, and the meta line goes without its VIA stamp, which would set the maker's
   * name in capitals.
   */
  device?: string;
  /**
   * The map of the person's own track, when one was kept: drawn under the lede at its CSS size,
   * with its key.
   */
  map?: { src: string; alt: string; width: number; height: number };
  /**
   * Kept without a track (the watch passed near the lake, not across it): the person may have been
   * on the lake road, so it says they were out at the lake, on `day` ("today", "on Saturday").
   */
  nearOnly?: { day?: string };
  /** The evening's second ask, rather than the invitation. */
  reminder?: boolean;
  reportUrl: string;
  label: string;
  links: NotificationLinks;
}): Content {
  const lake = input.lake;
  const day = input.nearOnly?.day ? ` ${input.nearOnly.day}` : '';
  const title = input.reminder
    ? lake
      ? `Still want to add a report on ${lake}?`
      : 'Still want to add a report on your skate?'
    : input.nearOnly
      ? lake
        ? `You were out at ${lake}${day}. Add a report?`
        : `You were out near a lake${day}. Add a report?`
      : lake
        ? `You skated on ${lake}. Add a report?`
        : 'You recorded a skate. Add a report?';
  const text = input.reminder
    ? "There's still time to post about it. Even a line or two helps the next person decide whether it's worth a look."
    : "Even a line or two helps the next person decide whether it's worth a look. Please share what you saw!";
  const from = input.device ?? input.source;
  const facts: HudFact[] = [
    ...(input.where ? [{ label: 'Where', value: input.where }] : []),
    { label: 'Started', value: input.started },
    ...(from ? [{ label: 'From', value: `Your ${from} activity` }] : []),
  ];
  const via =
    input.device === undefined && input.source ? [`VIA ${input.source.toUpperCase()}`] : [];
  return {
    subject: title,
    preview: text,
    channel: 'SKATES / DETECTED',
    meta: [input.stamp, ...via],
    title,
    blocks: [
      lede(text),
      caution('Nothing gets posted unless you write the report and send it.'),
      ...(input.map
        ? [
            { kind: 'image' as const, ...input.map },
            { kind: 'legend' as const, track: 'Your track' },
          ]
        : []),
      { kind: 'facts', rows: facts },
      button('Add a report', input.reportUrl),
    ],
    footer: notificationFooter(input.label, input.links),
  };
}

// ── A new bounty ───────────────────────────────────────────────────────────────────────────────

/** Why this skater heard about the bounty: they reported there lately, or they live nearby. */
export type BountyReason =
  | { kind: 'reported'; lastLook?: string }
  /** `staying`: near where they're staying (a travel base), not their home. */
  | { kind: 'nearby'; staying?: boolean; drive?: string; lastReport?: string };

export function bountyRequestEmail(input: {
  stamp: string;
  lake?: string;
  /** "Today, 7:15 am". */
  posted: string;
  reason: BountyReason;
  bountyUrl: string;
  label: string;
  links: NotificationLinks;
}): Content {
  const title = input.lake
    ? `Someone’s looking for a report on ${input.lake}`
    : 'Someone’s looking for a report on a lake you know';
  const text =
    input.reason.kind === 'reported'
      ? "You reported there recently. Here's an excuse to return."
      : input.reason.staying
        ? 'You’re staying nearby. Can you scout it out?'
        : 'You live nearby. Can you scout it out?';
  const r = input.reason;
  const facts: HudFact[] = [
    { label: 'Posted', value: input.posted },
    ...(r.kind === 'reported' && r.lastLook
      ? [{ label: 'Your last look', value: r.lastLook }]
      : []),
    ...(r.kind === 'nearby' && r.drive ? [{ label: 'Drive', value: r.drive }] : []),
    ...(r.kind === 'nearby' && r.lastReport ? [{ label: 'Last report', value: r.lastReport }] : []),
  ];
  return {
    subject: title,
    preview: text,
    channel: 'BOUNTIES / NEW',
    meta: [input.stamp, ...(input.lake ? [input.lake.toUpperCase()] : [])],
    kicker: 'New bounty posted',
    title,
    blocks: [
      lede(text),
      { kind: 'facts', rows: facts },
      button('See the bounty', input.bountyUrl),
      caution(BOUNTY_CAUTION),
    ],
    footer: notificationFooter(input.label, input.links),
  };
}

// ── A bounty answered ──────────────────────────────────────────────────────────────────────────

export function bountyAnsweredEmail(input: {
  stamp: string;
  lake?: string;
  /** How many reports came in on it, this time. */
  count: number;
  /** The newest report's preview, when it can be shown. */
  report?: {
    who: string;
    where?: string;
    when: string;
    rating?: string;
    /** The report's warning, when it carries one: "Thin ice: 1.5″" (D502). */
    mark?: string;
    quote?: string;
  };
  url: string;
  label: string;
  links: NotificationLinks;
}): Content {
  const what = input.count === 1 ? 'A report' : `${input.count} reports`;
  const title = `${what} came in on ${input.lake ?? 'a lake you asked about'}`;
  const text = 'Mark it helpful if it answers your question.';
  return {
    subject: title,
    preview: text,
    channel: 'BOUNTIES / ANSWERED',
    meta: [input.stamp, ...(input.lake ? [input.lake.toUpperCase()] : [])],
    title,
    blocks: [
      lede(text),
      ...(input.report ? [{ kind: 'report' as const, ...input.report }] : []),
      button(input.count === 1 ? 'Read the report' : 'Read the reports', input.url),
      caution(input.count === 1 ? THIS_SKATER : ONE_SKATER),
    ],
    footer: notificationFooter(
      input.label,
      input.links,
      `you posted a bounty on ${input.lake ?? 'a lake'}`,
    ),
  };
}

// ── A flag decided ─────────────────────────────────────────────────────────────────────────────

export function flagReviewedEmail(input: {
  stamp: string;
  resolution: 'actioned' | 'dismissed';
  label: string;
  links: NotificationLinks;
}): Content {
  const actioned = input.resolution === 'actioned';
  const subject = actioned
    ? 'A moderator reviewed something you flagged and took action'
    : 'A moderator reviewed something you flagged and left it up';
  const title = actioned
    ? 'A moderator reviewed what you flagged and took action'
    : 'A moderator reviewed what you flagged and left it up';
  const text = actioned
    ? 'Thanks for speaking up. We keep the details private, for you and for the person who posted it, but your flag made a difference.'
    : 'Thanks for speaking up. A moderator looked closely and decided it can stay. We keep the details private, for you and for the person who posted it.';
  return {
    subject,
    preview: text,
    channel: 'FLAGS / REVIEWED',
    meta: [input.stamp],
    title,
    blocks: [
      lede(text),
      caution('If you see anything else that looks wrong or unsafe, flag it. We read every one.'),
    ],
    footer: notificationFooter(input.label, input.links),
  };
}

/** To somebody who said a lake cam was back, when staff looked and it isn't. */
export function camStillOffEmail(input: {
  stamp: string;
  label: string;
  links: NotificationLinks;
}): Content {
  const title = 'We looked at the camera you said was back, and it’s still off';
  const text = 'Thanks for telling us. If you see it working again, let us know.';
  return {
    subject: title,
    preview: text,
    channel: 'FLAGS / REVIEWED',
    meta: [input.stamp],
    title,
    blocks: [lede(text)],
    footer: notificationFooter(input.label, input.links),
  };
}

// ── A moderator's decision ─────────────────────────────────────────────────────────────────────

export function moderatorDecisionEmail(input: {
  stamp: string;
  /** The sentence the inbox shows (core's `describeNotification`): the subject. */
  subject: string;
  /** "MAP / LAKE ADDED". */
  channel: string;
  /** The email's own heading, when it says it better than the subject: "Shadow Lake is on the map". */
  title?: string;
  lake?: string;
  lede: string;
  note?: string;
  /** The lake's page, when the decision left it on the map. */
  button?: { label: string; href: string };
  /** Said under the button when the decision put a lake on the map. */
  caution?: string;
  /** Why it came: "you asked Gli to add a lake". */
  because?: string;
  label: string;
  links: NotificationLinks;
}): Content {
  return {
    subject: input.subject,
    preview: input.lede,
    channel: input.channel,
    meta: [input.stamp, ...(input.lake ? [input.lake.toUpperCase()] : [])],
    title: input.title ?? input.subject,
    blocks: [
      lede(input.lede),
      ...(input.note
        ? [
            {
              kind: 'quote' as const,
              label: 'A note from the moderator',
              text: input.note,
              rule: 'ice' as const,
            },
          ]
        : []),
      ...(input.button ? [button(input.button.label, input.button.href)] : []),
      ...(input.caution ? [caution(input.caution)] : []),
    ],
    footer: notificationFooter(input.label, input.links, input.because),
  };
}

/** The caution under a lake put on the map. */
export const ON_THE_MAP_CAUTION =
  "Being on the map doesn't say anything about the ice. It only means skaters can share what they see there.";
