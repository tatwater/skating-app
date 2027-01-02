/**
 * **A notification's email** (A08 PR 3 / D174, moved onto the HUD library in B08 §5): one resolved
 * `NotificationView` and its delivery-time detail (`lib/notificationEmailDetail`) → the `HudContent`
 * the send step renders. Pure: no reads, no clock but the one handed in, no REF (the send adds it).
 *
 * The words are the builders' (`@skating/email`, from the approved mocks); this decides only which
 * facts go where. A moderator's decision is the one email whose words are written here, per decision,
 * and its subject is the inbox's own sentence (`describeNotification`). The footer quotes the
 * setting that sent it, by its label in the settings page (`NOTIFICATION_PREF_LABELS`).
 */

import {
  ACCIDENT_MARK,
  type BountyNear,
  describeNotification,
  MAY_HAVE_HAZARDS,
  NOTIFICATION_PREF_KEY_FOR,
  NOTIFICATION_PREF_LABELS,
  type NotificationTarget,
  type NotificationView,
  type RequestKind,
  SHARE_MAP_HEIGHT,
  SHARE_MAP_WIDTH,
  SKATE_QUALITY_LABELS,
  type SkateQuality,
  skateDayWords,
  skateDoorPath,
  thinIceLabel,
  type Units,
} from '@skating/core';
import {
  bountyAnsweredEmail,
  bountyRequestEmail,
  camStillOffEmail,
  digestEmail,
  flagReviewedEmail,
  hudClock,
  hudDay,
  hudStamp,
  hudWhen,
  moderatorDecisionEmail,
  type NotificationLinks,
  ON_THE_MAP_CAUTION,
  skateDetectedEmail,
} from '@skating/email';
import type { HudContent } from './hudMail';
import type { EmailReport, NotificationEmailDetail } from './notificationEmailDetail';

/** The web route a target lands on — a push's link is always the web, never the app scheme. */
export function webPathForTarget(
  target: NotificationTarget | null,
  view: NotificationView,
): string | null {
  switch (target?.kind) {
    case 'report':
      return `/report/${target.id}`;
    case 'hazard':
      return `/hazard/${target.id}`;
    case 'bounty':
      return `/bounty/${target.id}`;
    case 'water':
      return `/water/${target.id}`;
    case 'unreported_skates':
      // A watch skate opens its own door (B09 §7.1): the sheet, filled in from the skate.
      if (target.activityId !== undefined) return skateDoorPath(target.activityId);
      return view.type === 'activity_detected' && view.body ? `/water/${view.body.id}` : null;
    case 'flags':
    case undefined:
      return null;
  }
}

/** The web app's notification settings: where a footer's "Choose which emails you get" goes. */
export function notificationSettingsUrl(webAppUrl: string): string {
  return `${webAppUrl}/settings/notifications`;
}

export interface NotificationEmailOptions {
  /** The web app's origin, no trailing slash. */
  webAppUrl: string;
  settingsUrl: string;
  unsubscribeUrl: string;
  /** The reader's zone (`hudMail.recipientZone`): every time in the email reads in it. */
  timeZone: string;
  /** And their units (D608): one person's email says every measure as their app does. A group's list
   *  has many readers, so its email doesn't come through here and stays in US units (D562). */
  units: Units;
  /** When it goes out: the meta line's stamp. */
  now: number;
}

/** A rating's word, as the layout draws it: "GOOD". */
const ratingWord = (q: SkateQuality | undefined): string | undefined =>
  q !== undefined ? SKATE_QUALITY_LABELS[q].toUpperCase() : undefined;

/**
 * A report's marks, as a feed card says them: that someone went through (D503), then the thin-ice mark
 * and its figure in the reader's units, "Thin ice: 1.5″" or "Thin ice: 4 cm" (D502, D608).
 */
const markOf = (r: EmailReport, units: Units): { mark?: string } => {
  const thin = thinIceLabel(r, units);
  const marks = [
    ...(r.wentThrough ? [ACCIDENT_MARK] : []),
    ...(thin === null ? [] : [thin]),
    ...(r.hazardsUnread ? [MAY_HAVE_HAZARDS] : []),
  ];
  return marks.length > 0 ? { mark: marks.join(' · ') } : {};
};

function dayKey(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
}

/** A digest row's time: the clock on the digest's own day, the weekday before it otherwise. */
export function digestTime(at: number, digestAt: number, timeZone: string): string {
  const clock = hudClock(at, timeZone).toUpperCase();
  if (dayKey(at, timeZone) === dayKey(digestAt, timeZone)) return clock;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(at);
  return `${weekday.toUpperCase()} ${clock}`;
}

/** A report preview's time, in the mono caps the layout sets it in: "WED 17 DEC · 10:05 AM". */
export function reportWhen(at: number, timeZone: string): string {
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).formatToParts(at)) {
    p[part.type] = part.value;
  }
  return `${p.weekday} ${p.day} ${p.month} · ${hudClock(at, timeZone)}`.toUpperCase();
}

function previewOf(r: EmailReport, { timeZone, units }: NotificationEmailOptions) {
  const rating = ratingWord(r.quality);
  return {
    who: r.who,
    ...(r.where !== undefined ? { where: r.where } : {}),
    when: reportWhen(r.at, timeZone),
    ...(rating !== undefined ? { rating } : {}),
    ...markOf(r, units),
    ...(r.quote !== undefined ? { quote: r.quote } : {}),
  };
}

type DecisionView = Extract<NotificationView, { type: 'moderator_decision' }>;

/** A decision's own words: what the moderator did, said plainly, and never a word about the ice (D3). */
interface DecisionCopy {
  channel: string;
  /** The heading, when it says it better than the subject. */
  title?: string;
  lede: string;
  /** A link to the lake: only when the decision left it on the map. */
  lakeButton?: boolean;
  caution?: string;
  because?: string;
}

const PUBLIC_ACCESS_CAUTION =
  'Public access only means people can get to the shore. It says nothing about the ice.';
const DECLINED = 'MAP / REQUEST DECLINED';

interface AskCopy {
  because: string;
  approved: (lake: string | null) => DecisionCopy;
  declined: DecisionCopy;
}

/** Asking for a lake the map has but hides reads the same as asking for one it lacks. */
const ADD_ASK: AskCopy = {
  because: 'you asked Gli to add a lake',
  approved: (lake) => ({
    channel: 'MAP / LAKE ADDED',
    ...(lake ? { title: `${lake} is on the map` } : {}),
    lede: 'A moderator looked over your request and added it. Skaters can find it and report on it now.',
    lakeButton: true,
    caution: ON_THE_MAP_CAUTION,
  }),
  declined: {
    channel: DECLINED,
    lede: 'A moderator looked over your request and decided not to add it for now.',
  },
};

const ASKS: Record<RequestKind, AskCopy> = {
  admit: ADD_ASK,
  activate: ADD_ASK,
  restore: {
    because: 'you asked Gli to restore a lake',
    approved: (lake) => ({
      channel: 'MAP / LAKE RESTORED',
      ...(lake ? { title: `${lake} is back on the map` } : {}),
      lede: 'A moderator looked over your request and put it back. Skaters can find it and report on it again.',
      lakeButton: true,
      caution: ON_THE_MAP_CAUTION,
    }),
    declined: {
      channel: DECLINED,
      lede: 'A moderator looked over your request and decided to leave it off the map for now.',
    },
  },
  contest_access: {
    because: 'you asked Gli about public access to a lake',
    approved: () => ({
      channel: 'MAP / ACCESS UPDATED',
      lede: 'A moderator looked over what you sent and marked the lake as having public access.',
      lakeButton: true,
      caution: PUBLIC_ACCESS_CAUTION,
    }),
    declined: {
      channel: DECLINED,
      lede: 'A moderator looked over what you sent and decided to leave the lake’s access as it is.',
      lakeButton: true,
    },
  },
  takedown: {
    because: 'you asked Gli to take a lake off the map',
    approved: () => ({
      channel: 'MAP / LAKE REMOVED',
      lede: 'A moderator looked over your request and took the lake off the map.',
    }),
    declined: {
      channel: DECLINED,
      lede: 'A moderator looked over your request and decided to keep the lake on the map.',
      lakeButton: true,
    },
  },
  name_bay: {
    because: 'you suggested a name for a bay',
    approved: () => ({
      channel: 'MAP / BAY NAMED',
      lede: 'A moderator looked over the name you suggested and added it. It shows on the map now.',
      lakeButton: true,
    }),
    declined: {
      channel: DECLINED,
      lede: 'A moderator looked over the name you suggested and decided not to add it.',
      lakeButton: true,
    },
  },
  name_landmark: {
    because: 'you suggested a name for a place on a lake',
    approved: () => ({
      channel: 'MAP / PLACE NAMED',
      lede: 'A moderator looked over the name you suggested and added it. It shows on the map now.',
      lakeButton: true,
    }),
    declined: {
      channel: DECLINED,
      lede: 'A moderator looked over the name you suggested and decided not to add it.',
      lakeButton: true,
    },
  },
  suggest_camera: {
    because: 'you told Gli about a camera',
    approved: () => ({
      channel: 'LAKE CAM / ADDED',
      lede: 'A moderator looked over the camera you sent in and added it. You’ll find it with the lake’s cameras.',
      lakeButton: true,
    }),
    declined: {
      channel: 'LAKE CAM / NOT ADDED',
      lede: 'A moderator looked over the camera you sent in and decided not to add it.',
      lakeButton: true,
    },
  },
};

const SOME_DECISION: DecisionCopy = {
  channel: 'MAP / DECISION',
  lede: 'A moderator made a decision on something you sent.',
};

/** A person's own report or comment, hidden, removed or brought back (D689): never why, or by whom. */
function takedownCopy(view: DecisionView): DecisionCopy {
  const what = view.about === 'comment' ? 'COMMENT' : 'REPORT';
  const because = view.about === 'comment' ? 'you wrote a comment' : 'you posted a report';
  const lede = describeNotification(view).detail;
  if (lede === undefined) return SOME_DECISION;
  switch (view.outcome) {
    case 'hidden':
      return { channel: `YOUR ${what} / HIDDEN`, lede, because };
    case 'removed':
      return { channel: `YOUR ${what} / REMOVED`, lede, because };
    case 'restored':
      return { channel: `YOUR ${what} / BACK UP`, lede, because };
    default:
      return SOME_DECISION;
  }
}

/** The words for one decision: by what it was about and what the moderator did. */
export function decisionCopy(view: DecisionView): DecisionCopy {
  const lake = view.body?.name ?? null;
  if (view.about === 'accessAlert') {
    return view.outcome === 'retracted'
      ? {
          channel: 'MAP / ALERT REMOVED',
          lede: 'A moderator took down the access alert you posted, so it no longer shows on the map.',
          lakeButton: true,
          because: 'you posted an access alert',
        }
      : SOME_DECISION;
  }
  if (view.about === 'report' || view.about === 'comment') return takedownCopy(view);
  if (view.about === 'drawn') {
    const because = 'you drew a lake on Gli';
    switch (view.outcome) {
      case 'approved':
        return {
          channel: 'MAP / LAKE ADDED',
          ...(lake ? { title: `${lake} is on the map` } : {}),
          lede: 'A moderator looked over the lake you drew and added it. Skaters can find it and report on it now.',
          lakeButton: true,
          caution: ON_THE_MAP_CAUTION,
          because,
        };
      case 'rejected':
        return {
          channel: 'MAP / DRAWING DECLINED',
          lede: 'A moderator looked over the lake you drew and decided not to add it.',
          because,
        };
      case 'merged':
        return {
          channel: 'MAP / DRAWING MERGED',
          lede: 'It matched a lake already on the map, so a moderator merged the two. Anything you reported there moved with it.',
          lakeButton: true,
          because,
        };
      default:
        return SOME_DECISION;
    }
  }
  const ask = Object.hasOwn(ASKS, view.about) ? ASKS[view.about] : undefined;
  if (!ask) return SOME_DECISION;
  if (view.outcome === 'approved') return { ...ask.approved(lake), because: ask.because };
  if (view.outcome === 'declined') return { ...ask.declined, because: ask.because };
  return SOME_DECISION;
}

/**
 * The email for one notification, or `null` when there is nothing to send: a digest whose reports
 * have all gone (hidden, withdrawn, or by someone blocked), a type no email is written for, or a row
 * whose detail never resolved.
 */
export function notificationEmailContent(
  view: NotificationView,
  detail: NotificationEmailDetail | null,
  opts: NotificationEmailOptions,
): HudContent | null {
  // No detail is a row the re-read dropped (the person can no longer be mailed, or the row no
  // longer resolves): nothing is sent, whatever the type.
  if (view.type === 'unknown' || detail === null) return null;
  const tz = opts.timeZone;
  const base = opts.webAppUrl;
  const stamp = hudStamp(opts.now, tz);
  const label = NOTIFICATION_PREF_LABELS[NOTIFICATION_PREF_KEY_FOR[view.type]];
  const links: NotificationLinks = {
    settingsUrl: opts.settingsUrl,
    unsubscribeUrl: opts.unsubscribeUrl,
  };

  switch (view.type) {
    case 'nearby_report_digest': {
      if (detail?.type !== view.type || detail.lakes.length === 0) return null;
      return digestEmail({
        stamp,
        lakes: detail.lakes.map((lake) => ({
          name: lake.name,
          href: `${base}/water/${lake.id}`,
          count: lake.count,
          reports: lake.reports.map((r) => {
            const rating = ratingWord(r.quality);
            return {
              who: r.who,
              ...(r.where !== undefined ? { where: r.where } : {}),
              time: digestTime(r.at, view.createdAt, tz),
              ...(rating !== undefined ? { rating } : {}),
              ...markOf(r, opts.units),
            };
          }),
        })),
        counts: { reports: detail.reportCount, lakes: detail.lakeCount },
        latestUrl: `${base}/latest`,
        label,
        links,
      });
    }
    case 'activity_detected': {
      if (detail?.type !== view.type) return null;
      // A watch skate (B09 §5.2): its device names the From row, its map shows the track, and the
      // button opens the sheet filled in from the skate.
      const watch = view.credit !== undefined;
      const lakeName = view.body?.name;
      return skateDetectedEmail({
        stamp,
        ...(lakeName !== undefined ? { lake: lakeName } : {}),
        ...(detail.where !== undefined ? { where: detail.where } : {}),
        started: hudWhen(view.startTime, tz),
        ...(detail.source !== undefined ? { source: detail.source } : {}),
        ...(view.credit !== undefined ? { device: view.credit } : {}),
        ...(detail.mapUrl !== undefined && view.credit !== undefined && !view.nearOnly
          ? {
              map: {
                src: detail.mapUrl,
                alt: `Map of your track${lakeName !== undefined ? ` on ${lakeName}` : ''}, recorded on your ${view.credit}`,
                width: SHARE_MAP_WIDTH,
                height: SHARE_MAP_HEIGHT,
              },
            }
          : {}),
        ...(view.nearOnly
          ? { nearOnly: { day: skateDayWords(view.startTime, opts.now, tz) } }
          : {}),
        ...(view.reminder ? { reminder: true } : {}),
        reportUrl: watch
          ? `${base}${skateDoorPath(view.activityId)}`
          : view.body
            ? `${base}/water/${view.body.id}`
            : `${base}/notifications`,
        label,
        links,
      });
    }
    case 'bounty_request': {
      if (detail?.type !== view.type) return null;
      const look = detail.lastLook;
      const near = view.near;
      return bountyRequestEmail({
        stamp,
        ...(view.body ? { lake: view.body.name } : {}),
        posted: hudWhen(detail.postedAt, tz),
        reason:
          near !== undefined
            ? {
                kind: 'nearby',
                staying: near.from === 'travel',
                drive: driveLine(near),
                ...(detail.lastReport !== undefined
                  ? { lastReport: hudDay(detail.lastReport, tz) }
                  : {}),
              }
            : {
                kind: 'reported',
                ...(look
                  ? { lastLook: `${hudDay(look.at, tz)}${look.where ? ` · ${look.where}` : ''}` }
                  : {}),
              },
        bountyUrl: `${base}/bounty/${view.target.id}`,
        label,
        links,
      });
    }
    case 'bounty_answered': {
      if (detail?.type !== view.type) return null;
      return bountyAnsweredEmail({
        stamp,
        ...(view.body ? { lake: view.body.name } : {}),
        count: view.count,
        ...(detail.report ? { report: previewOf(detail.report, opts) } : {}),
        url: `${base}/bounty/${view.target.id}`,
        label,
        links,
      });
    }
    case 'content_flag_resolved':
      return view.stillOff === true
        ? camStillOffEmail({ stamp, label, links })
        : flagReviewedEmail({ stamp, resolution: view.resolution, label, links });
    case 'moderator_decision': {
      const copy = decisionCopy(view);
      const lake = view.body?.name;
      const note = view.note?.trim();
      return moderatorDecisionEmail({
        stamp,
        subject: describeNotification(view, { timeZone: tz }).title,
        channel: copy.channel,
        ...(copy.title !== undefined ? { title: copy.title } : {}),
        ...(lake !== undefined ? { lake } : {}),
        lede: copy.lede,
        ...(note ? { note } : {}),
        ...(copy.lakeButton && view.body
          ? { button: { label: `See ${view.body.name}`, href: `${base}/water/${view.body.id}` } }
          : {}),
        ...(view.reportId !== undefined && view.outcome !== 'removed'
          ? { button: { label: 'Open the report', href: `${base}/report/${view.reportId}` } }
          : {}),
        ...(copy.caution !== undefined ? { caution: copy.caution } : {}),
        ...(copy.because !== undefined ? { because: copy.because } : {}),
        label,
        links,
      });
    }
    default:
      // Push-and-inbox types never reach here (`NOTIFICATION_EMAIL_ELIGIBLE`); if one did, it has
      // no email written for it.
      return null;
  }
}

/** A nearby bounty's drive line (D445): the skater's own band, from where they're measured. */
export function driveLine(near: BountyNear): string {
  return `Within ${near.band} minutes of ${near.from === 'travel' ? 'where you’re staying' : 'home'}`;
}
