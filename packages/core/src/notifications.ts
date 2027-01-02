/**
 * The notification vocabulary and the inbox's rendering model (A08 / D167).
 *
 * Two things live here, and both are here because **web and mobile must agree**:
 *
 * 1. **The type list and its preference keys.** D16 says every type is toggleable, and the D78-style
 *    rule A08 adds is that a type may not exist without a producer *and* a place it renders. The list
 *    used to live only in the backend's `lib/enums.ts`, which meant the two settings pages each carried
 *    their own hand-picked subset of toggles — three of ten — and nobody could tell from either page
 *    which types the other one had. The list moves here, with a label per key, so a settings page
 *    iterates the vocabulary rather than re-typing it.
 *
 * 2. **`NotificationView` and `describeNotification`.** The server resolves a stored row (ids in a
 *    payload) into a view with names attached; the clients turn that view into a sentence and a tap
 *    target. Putting the sentence here means "Ellie found your report on Lake Morey helpful" reads
 *    identically on both surfaces, and a copy change is one edit.
 */

import { ACCIDENT_MARK, ACCIDENT_READ, accidentDaypart } from './accident';
import type { RequestKind } from './corpusRequests';
import type { HazardLifecyclePhase } from './hazardLifecycle';
import { formatSkateTime } from './reportView';
import { runtimeTimeZone, skateDayLabel, skateDayWords, skateTimeRange } from './skateInvite';
import { THIN_ICE_CM_SHOWN, THIN_ICE_INCHES } from './thicknessShown';
import { THIN_ICE_MARK, type ThinIce, thinFound, thinIceMark } from './thinIce';
import type { Units } from './units';

// ── Types and preferences ────────────────────────────────────────────────────────────────────────

/**
 * Notification types (snake_case). Every one has a producer and renders in the inbox — see the A08
 * plan's Correction 2 for the four that didn't, and D168 for why that's now a rule rather than a
 * hope.
 */
export const NOTIFICATION_TYPES = [
  'activity_detected', // a recorded skate nobody was asked about (A08 §2.4) — our recorder only
  'bounty_request', // a bounty opened on a lake you recently reported (Phase 06)
  'hazard_confirmation', // your hazard's lifecycle moved: confirmed, disputed, healed (A08 §2.2)
  'bounty_answered', // a report landed on your open bounty (A08; replaces `bounty_fulfilled`)
  'report_rated', // someone found your report/hazard helpful, or corroborated your report (Phase 06)
  'report_commented', // someone commented on your report or replied to your comment (D21; A08 §2.1)
  'content_flag_resolved', // a moderator ruled on a flag you filed (A08 §2.3)
  'favorite_report', // a report on a body you favorited (Phase 04, decision #4)
  'nearby_report_digest', // daily 8pm digest of all reports within X₁ (Phase 04)
  'great_report_nearby', // a `great` report within X₂ (Phase 04)
  'moderator_decision', // a moderator decided an ask you filed, a body you drew, or retracted your access alert (D285)
  'support_email_received', // an email you sent to support arrived — in-app only, never a push or an email (D432)
  'accident_report', // someone went through the ice, on a favorite or nearby (D503)
  'thin_ice_report', // a report thin throughout, on a favorite or within the drive, for people who asked for it (D502)
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** The matching `notificationPrefs` keys (camelCase). D16 invariant: mirrors `NOTIFICATION_TYPES` 1:1. */
export const NOTIFICATION_PREF_KEYS = [
  'activityDetected',
  'bountyRequest',
  'hazardConfirmation',
  'bountyAnswered',
  'reportRated',
  'reportCommented',
  'contentFlagResolved',
  'favoriteReport',
  'nearbyReportDigest',
  'greatReportNearby',
  'moderatorDecision',
  'supportEmailReceived',
  'accidentReport',
  'thinIceReport',
] as const;
export type NotificationPrefKey = (typeof NOTIFICATION_PREF_KEYS)[number];

/** Type → pref key, so a producer can gate on the right toggle without spelling the pair twice. */
export const NOTIFICATION_PREF_KEY_FOR: Record<NotificationType, NotificationPrefKey> = {
  activity_detected: 'activityDetected',
  bounty_request: 'bountyRequest',
  hazard_confirmation: 'hazardConfirmation',
  bounty_answered: 'bountyAnswered',
  report_rated: 'reportRated',
  report_commented: 'reportCommented',
  content_flag_resolved: 'contentFlagResolved',
  favorite_report: 'favoriteReport',
  nearby_report_digest: 'nearbyReportDigest',
  great_report_nearby: 'greatReportNearby',
  moderator_decision: 'moderatorDecision',
  support_email_received: 'supportEmailReceived',
  accident_report: 'accidentReport',
  thin_ice_report: 'thinIceReport',
};

/**
 * Per-key default for a fresh profile (D16). Everything defaults ON *except* the two opt-in Phase-04
 * drive-time buckets (decision #4): favorites notify by default, but "all reports nearby" and "great
 * reports nearby" are the surfaces a user must opt into. So is thin ice (D502), which only the person
 * can say they have the experience for; a profile from before it has no value, read as off. An accident
 * nearby (D503) is the one nearby alert that starts on: it should be rare, and it is the one people
 * would be sorry to have missed. A profile from before it has no value, read as on.
 */
export const NOTIFICATION_PREF_DEFAULTS: Record<NotificationPrefKey, boolean> = {
  activityDetected: true,
  bountyRequest: true,
  hazardConfirmation: true,
  bountyAnswered: true,
  reportRated: true,
  reportCommented: true,
  contentFlagResolved: true,
  favoriteReport: true,
  nearbyReportDigest: false,
  greatReportNearby: false,
  moderatorDecision: true,
  supportEmailReceived: true,
  accidentReport: true,
  thinIceReport: false,
};

/**
 * The settings-page label for each toggle, in the order the page shows them. Grouped so the two
 * radius-bearing Phase-04 buckets sit together at the end where their "within" rows hang off them.
 */
export const NOTIFICATION_PREF_LABELS: Record<NotificationPrefKey, string> = {
  favoriteReport: "New reports on lakes I've favorited",
  reportCommented: 'Comments on my reports and replies to my comments',
  reportRated: 'Someone found my report helpful, or backed it up',
  hazardConfirmation: 'Updates on hazards I marked',
  bountyRequest: "Someone's looking for a report on a lake near me or one I know",
  bountyAnswered: 'A report comes in on a lake I asked about',
  contentFlagResolved: 'A moderator rules on something I flagged',
  activityDetected: "Skates I recorded but haven't reported",
  nearbyReportDigest: 'Daily digest of all reports nearby',
  greatReportNearby: "Great reports nearby (I'll drive farther for perfect ice)",
  // Invented, for the copy pass (D285).
  moderatorDecision: 'A moderator decides something I asked for or posted',
  // Drafted in the plan (D432), for the copy pass.
  supportEmailReceived: 'Email to support arrived',
  accidentReport: 'Someone went through the ice nearby or on a lake I’ve favorited',
  // The person says it of themselves (D502): the switch is a claim of experience, not a treat.
  thinIceReport: `I’m experienced on thin ice. Tell me about reports under ${THIN_ICE_INCHES}″`,
};

/** The labels as the settings page shows them, with the thin-ice line in the reader's units. */
export const notificationPrefLabel = (key: NotificationPrefKey, units: Units): string =>
  key === 'thinIceReport' && units === 'metric'
    ? `I’m experienced on thin ice. Tell me about reports of ${THIN_ICE_CM_SHOWN} cm or less`
    : NOTIFICATION_PREF_LABELS[key];

/**
 * A toggle's quieter second line, where its label needs one — the same words on the web and the
 * phone. Capitalized, as every sub-line is.
 */
export const notificationPrefSubline = (
  key: NotificationPrefKey,
  units: Units = 'us',
): string | undefined => {
  switch (key) {
    case 'supportEmailReceived':
      return 'When an email you send to support reaches us';
    case 'accidentReport':
      return 'No alert doesn’t mean nobody went through.';
    case 'thinIceReport':
      return `When nothing over ${units === 'metric' ? `${THIN_ICE_CM_SHOWN} cm` : `${THIN_ICE_INCHES}″`} was reported, on your favorites and within your drive. With this off, a favorite’s still lands in your notifications, without a push unless it says Don’t go.`;
    default:
      return undefined;
  }
};

/** The toggles a settings page renders, in display order — everything, per D16. */
export const NOTIFICATION_PREF_ORDER: readonly NotificationPrefKey[] = [
  'accidentReport',
  'favoriteReport',
  'reportCommented',
  'reportRated',
  'hazardConfirmation',
  'bountyRequest',
  'bountyAnswered',
  'contentFlagResolved',
  'moderatorDecision',
  'activityDetected',
  'supportEmailReceived',
  'nearbyReportDigest',
  'greatReportNearby',
  'thinIceReport',
];

// ── Channels (A08 PR 3 / D174) ────────────────────────────────────────────────────────────────────

/**
 * The two transports over the inbox. Not a per-type × per-channel matrix (founder call): the
 * per-type toggles above decide *what* reaches you, these two switches decide *how far* it reaches —
 * the inbox always, a phone push if `push`, an email if `email` **and** the type is one of
 * {@link NOTIFICATION_EMAIL_ELIGIBLE}. Both default on; a fresh profile has no row for them.
 */
export const NOTIFICATION_CHANNELS = ['push', 'email'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface ChannelPrefs {
  push: boolean;
  email: boolean;
}

export const CHANNEL_PREF_DEFAULTS: ChannelPrefs = { push: true, email: true };

export const CHANNEL_PREF_LABELS: Record<NotificationChannel, string> = {
  push: 'Push notifications on my phone',
  email: 'Email me the ones worth an email',
};

/**
 * The types that go out by email when the switch is on — fixed in code rather than a matrix. The
 * rule: mail is for things worth opening a laptop over, not for every thumb. The daily digest, an
 * unreported skate, a bounty asked or answered, and a moderator's ruling qualify; a thumb, a comment,
 * a favorited lake's new report, a "great ice" alert and a thin ice one are push-and-inbox only — they are frequent,
 * they age in hours, and an email about each would be spam the user configured.
 */
export const NOTIFICATION_EMAIL_ELIGIBLE: ReadonlySet<NotificationType> = new Set<NotificationType>(
  [
    'nearby_report_digest',
    'activity_detected',
    'bounty_request',
    'bounty_answered',
    'content_flag_resolved',
    'moderator_decision',
  ],
);

/**
 * **Whether a type may ring a phone** — a property of the type, read by the push sender
 * (`notificationDelivery.loadForDelivery`), never decided at a call site. Every type pushes when the
 * person has push on, except the in-app-only ones: `support_email_received` tells someone their own
 * email reached us, and a push for it would be Gli answering an email by itself in all but name
 * (D432). A `Record`, so a new type has to say which it is.
 */
export const NOTIFICATION_PUSHES: Readonly<Record<NotificationType, boolean>> = {
  activity_detected: true,
  bounty_request: true,
  hazard_confirmation: true,
  bounty_answered: true,
  report_rated: true,
  report_commented: true,
  content_flag_resolved: true,
  favorite_report: true,
  nearby_report_digest: true,
  great_report_nearby: true,
  moderator_decision: true,
  support_email_received: false,
  accident_report: true,
  // Only ever written for someone who asked for it. A favorite's thin ice report for everyone else is a
  // `favorite_report` whose own row says it stays in the bell (`quiet`, `notifications.settleReportNotice`).
  thin_ice_report: true,
};

/** Whether `type` may go out as a push (see {@link NOTIFICATION_PUSHES}); `false` for a name it lacks. */
export function notificationPushes(type: string): boolean {
  return Object.hasOwn(NOTIFICATION_PUSHES, type)
    ? NOTIFICATION_PUSHES[type as NotificationType]
    : false;
}

/** Effective channel prefs for a profile that may predate the field. */
export function effectiveChannelPrefs(stored: Partial<ChannelPrefs> | undefined): ChannelPrefs {
  return { ...CHANNEL_PREF_DEFAULTS, ...(stored ?? {}) };
}

// ── The resolved view ────────────────────────────────────────────────────────────────────────────

/**
 * A reference to a lake, with the name a sentence needs. `null` at the use site means the body is
 * gone — vanishingly rare (bodies are pruned by the ETL, not by users) but the sentence has to cope.
 */
export interface NotificationBodyRef {
  id: string;
  name: string;
}

/**
 * A reference to a piece of content — a report, hazard, bounty, or comment — the notification is
 * about. `available: false` is the degraded case the founder settled at scoping (A08 #5): the target
 * was hidden, removed, or never resolved, so the row is **shown, described, and not tappable**. A row
 * that silently vanished would read as a bug; a tap that lands on "not found" would read as one too.
 */
export interface NotificationContentRef {
  id: string;
  available: boolean;
}

/**
 * The people behind an actor-keyed notification, already reduced to what a sentence needs: the
 * first couple of display names and the total. Names come through `publicAuthor`, so a departed
 * skater reads as their tombstone name rather than as a hole. Blocked actors are filtered *before*
 * this is built (block == mute, Phase 03), and a notification with no unblocked actors left is
 * dropped from the list rather than rendered as "0 people".
 */
export interface NotificationActors {
  names: string[];
  /** The first-named person's photo, for the row's face; absent when they have none. */
  imageUrl?: string;
  count: number;
}

/** A resolved, renderable notification. One variant per type (plus the degraded fallback). */
export type NotificationView = { id: string; createdAt: number; readAt?: number } & (
  | {
      type: 'report_rated';
      kind: 'thumb';
      targetType: 'report' | 'hazard';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      actors: NotificationActors;
    }
  | {
      type: 'report_rated';
      kind: 'corroboration';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      /** How many later reports agreed with yours inside the settle window. */
      count: number;
    }
  | {
      type: 'report_commented';
      /** `true` when this is a reply to *your comment* rather than a comment on *your report*. */
      reply: boolean;
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      actors: NotificationActors;
      count: number;
    }
  | {
      type: 'hazard_confirmation';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      /**
       * The lifecycle transition this reports (A08 §2.2) — `hazardLifecyclePhase` in `hazardLifecycle.ts`.
       * The re-check at flush is an equality on this value: if the pin has moved on again, the older
       * transition is no longer news.
       */
      phase: HazardLifecyclePhase;
      /** It's a crossing, whose answers mean other things than a danger's (`crossingPhaseTitle`). */
      crossing?: boolean;
    }
  | {
      type: 'content_flag_resolved';
      resolution: 'actioned' | 'dismissed';
      /** They said a lake cam was back (B10), and it isn't. Only beside `dismissed`. */
      stillOff?: true;
    }
  | {
      type: 'bounty_request';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      /** Told because the lake is within their drive time (D445); absent: they reported there. */
      near?: BountyNear;
    }
  | {
      type: 'bounty_answered';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      count: number;
    }
  | {
      type: 'favorite_report' | 'great_report_nearby' | 'thin_ice_report';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      count: number;
      /**
       * The bay the report was stamped with (A09), when the bucket holds exactly one report — so a
       * favorite of Malletts Bay reads *"New report in Malletts Bay (Lake Champlain)"* rather than
       * naming the whole lake. Absent on a bucket of several, which may span bays.
       */
      subAreaName?: string;
      /**
       * A report in the bucket carries the thin-ice warning (D502), read from its readings as they stand now, so an
       * edit is followed. Absent when none is, which says nothing about the ice.
       */
      thinIce?: ThinIce;
    }
  | {
      type: 'accident_report';
      target: NotificationContentRef;
      body: NotificationBodyRef | null;
      /** The bay the report was stamped with (A09). */
      subAreaName?: string;
      /** When it was, in the lake's own zone. */
      when: { at?: number; skateEndTime: number };
      timeZone: string;
    }
  | {
      type: 'nearby_report_digest';
      bodies: {
        body: NotificationBodyRef | null;
        target: NotificationContentRef;
        count: number;
        /** The lake has a report in the digest that carries the thin-ice warning (D502). */
        thinIce?: ThinIce;
        /** The lake has a report in the digest that says someone went through (D503). */
        wentThrough?: true;
      }[];
      totalCount: number;
    }
  | {
      type: 'activity_detected';
      activityId: string;
      body: NotificationBodyRef | null;
      startTime: number;
      /**
       * A watch maker's skate (B09 §5.3): its device credit (*Garmin fēnix 8*), and when it ended.
       * Absent for our own recordings and imports, which keep the lake door and today's words.
       */
      credit?: string;
      endTime?: number;
      /** Kept without its track: the person was out at the lake, not necessarily on it (§5.1). */
      nearOnly?: boolean;
      /** The evening reminder, rather than the invitation (§5.1). */
      reminder?: boolean;
    }
  | {
      /**
       * A moderator decided something this person asked for or posted (D285): an ask of theirs (its
       * kind), a body they drew, or their access alert, retracted. A decline carries the moderator's
       * note, which the asker reads (D179); a retraction carries no reason (the governor's ruling,
       * 2026-11-21: the reason is audit-facing). `merged` is enqueued from the drawn merge (PR 4).
       */
      type: 'moderator_decision';
      about: RequestKind | 'drawn' | 'accessAlert' | 'report' | 'comment';
      outcome:
        | 'approved'
        | 'declined'
        | 'merged'
        | 'rejected'
        | 'retracted'
        | 'hidden'
        | 'removed'
        | 'restored';
      body: NotificationBodyRef | null;
      note?: string;
      /**
       * A retracted access alert's spot — the put-in's or the lot's own name, where it has one — so
       * the sentence says which alert ("at the Route 5 lot, Lake Morey"). Absent for every other
       * decision, and for a spot with no name of its own.
       */
      place?: string;
      /** Their report a moderator hid, removed or brought back, or the one their comment is on (D689). */
      reportId?: string;
      /** How many of one post's reports that was. */
      count?: number;
    }
  | {
      /**
       * An email the person sent to support arrived (D432): written only when the sender's address
       * matches their account, regardless of case, and the sender check passed. It carries nothing
       * of the email — not its words, subject or sender — and goes nowhere when tapped (there is no
       * skater-facing view of an emailed ticket).
       */
      type: 'support_email_received';
    }
  | {
      /**
       * A stored row whose payload the resolver didn't recognize — a shape from before the payloads
       * were typed, or a type retired after the row was written. Rendered as a plain line rather than
       * hidden, for the same reason a removed target is (A08 #5). The season purge retires these.
       */
      type: 'unknown';
    }
);

// ── Rendering ────────────────────────────────────────────────────────────────────────────────────

/** Where a tap on a notification goes. Both clients map these onto their own routes. */
export type NotificationTarget =
  | { kind: 'report'; id: string }
  | { kind: 'hazard'; id: string }
  | { kind: 'bounty'; id: string }
  | { kind: 'water'; id: string }
  /**
   * The person's skate waiting for a report. `activityId` is set for a watch maker's skate, whose
   * own door opens it (the website's skate door, the phone's track door); without it, the list of
   * unreported skates (the You tab on the phone, the lake on the web).
   */
  | { kind: 'unreported_skates'; activityId?: string }
  | { kind: 'flags' };

export interface NotificationDescription {
  /** The one-line sentence. */
  title: string;
  /** An optional second, quieter line. */
  detail?: string;
  /** `null` when there's nowhere to go — the degraded case, or a type with no natural target. */
  target: NotificationTarget | null;
}

const UNAVAILABLE_REPORT = 'a report that’s no longer available';
const UNAVAILABLE_HAZARD = 'a hazard that’s no longer available';
const UNAVAILABLE_BOUNTY = 'a bounty that’s no longer open';

/** "Ellie", "Ellie and Sam", "Ellie, Sam and 3 others" — the actor phrase for a sentence. */
export function describeActors(actors: NotificationActors): string {
  const [first, second] = actors.names;
  if (actors.count <= 0 || first === undefined) return 'Someone';
  if (actors.count === 1) return first;
  if (actors.count === 2 && second !== undefined) return `${first} and ${second}`;
  const rest = actors.count - (second === undefined ? 1 : 2);
  if (second === undefined) return `${first} and ${rest} ${rest === 1 ? 'other' : 'others'}`;
  return `${first}, ${second} and ${rest} ${rest === 1 ? 'other' : 'others'}`;
}

function onLake(body: NotificationBodyRef | null): string {
  return body ? ` on ${body.name}` : '';
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** The tap target for a content ref, or `null` when it's degraded. */
function contentTarget(
  kind: 'report' | 'hazard' | 'bounty',
  ref: NotificationContentRef,
): NotificationTarget | null {
  return ref.available ? { kind, id: ref.id } : null;
}

export interface DescribeNotificationOptions {
  /**
   * The IANA zone any wall-clock time in the copy is written in (the `activity_detected` detail
   * line). Absent ⇒ the runtime's own zone, which is the right answer on a device and the wrong one on
   * a server: a transport composing this sentence in Convex (UTC) must pass the recipient's
   * `profiles.timezone` (or the digest default), or a 2pm skate reads as 7pm.
   */
  timeZone?: string;
  /**
   * The clock a sentence about *today* reads against (a watch skate's invitation: *You were out at
   * Mascoma Lake today*, *Today · 9:30–11:30 AM*). Absent ⇒ the words name the date instead.
   */
  now?: number;
  /**
   * Where the sentence is read. A push writes a watch skate's line as one sentence, *Today,
   * 9:30–11:30 AM · Garmin fēnix 8*; the bell (the default) sets the device off with a bar.
   */
  surface?: 'bell' | 'push';
  /** The units of whoever reads it: their own in the bell, and in a push the recipient's. Absent ⇒ US. */
  units?: Units;
}

/**
 * What became of a crossing, to whoever marked it. Never in a danger's words: "healing" is what's stored for
 * one somebody says has gotten worse, and "healed" for one whose ridge has closed (D3).
 */
function crossingPhaseTitle(phase: HazardLifecyclePhase, where: string): string {
  switch (phase) {
    case 'provisional':
      return `The crossing you marked${where} is back to unconfirmed`;
    case 'confirmed':
      return `Other skaters say they got across at the crossing you marked${where}`;
    case 'healing_unsafe':
      return `A skater says the crossing you marked${where} looks dicey now`;
    case 'disputed':
      return `A skater says the ridge has closed at the crossing you marked${where}`;
    case 'archived':
      return `Skaters say there’s no crossing where you marked one${where}, so it’s off the map`;
  }
}

/**
 * The sentence and tap target for a resolved notification. Pure given `options`, and the only place
 * notification copy lives — see the module note.
 */
export function describeNotification(
  view: NotificationView,
  options: DescribeNotificationOptions = {},
): NotificationDescription {
  switch (view.type) {
    case 'report_rated': {
      if (view.kind === 'thumb') {
        const who = describeActors(view.actors);
        if (!view.target.available) {
          return {
            title: `${who} found ${view.targetType === 'hazard' ? UNAVAILABLE_HAZARD : UNAVAILABLE_REPORT} helpful`,
            target: null,
          };
        }
        const noun = view.targetType === 'hazard' ? 'hazard' : 'report';
        return {
          title: `${who} found your ${noun}${onLake(view.body)} helpful`,
          target: contentTarget(view.targetType, view.target),
        };
      }
      if (!view.target.available) {
        return { title: `Another skater backed up ${UNAVAILABLE_REPORT}`, target: null };
      }
      const n = view.count;
      return {
        title:
          n === 1
            ? `Another skater backed up your report${onLake(view.body)}`
            : `${n} other skaters backed up your report${onLake(view.body)}`,
        detail: 'Their report agreed with yours — that counts toward your reputation.',
        target: contentTarget('report', view.target),
      };
    }
    case 'report_commented': {
      const who = describeActors(view.actors);
      const what = view.reply ? 'replied to your comment' : 'commented on your report';
      if (!view.target.available) {
        return {
          title: view.reply
            ? `${who} replied to your comment on ${UNAVAILABLE_REPORT}`
            : `${who} commented on ${UNAVAILABLE_REPORT}`,
          target: null,
        };
      }
      const n = view.count;
      return {
        title: `${who} ${what}${onLake(view.body)}`,
        ...(n > 1 ? { detail: `${n} new ${plural(n, 'comment', 'comments')}` } : {}),
        target: contentTarget('report', view.target),
      };
    }
    case 'hazard_confirmation': {
      if (!view.target.available) {
        return { title: `An update on ${UNAVAILABLE_HAZARD}`, target: null };
      }
      const where = onLake(view.body);
      if (view.crossing) {
        return {
          title: crossingPhaseTitle(view.phase, where),
          target: contentTarget('hazard', view.target),
        };
      }
      const title = {
        provisional: `Your hazard${where} is back to a single sighting`,
        confirmed: `Another skater confirmed your hazard${where} is still there`,
        healing_unsafe: `Skaters say your hazard${where} is healing but not safe yet`,
        disputed: `A skater says the ridge has closed at the crossing you marked${where}`,
        archived: `Skaters say your hazard${where} has healed — it’s off the map`,
      }[view.phase];
      return { title, target: contentTarget('hazard', view.target) };
    }
    case 'content_flag_resolved':
      if (view.stillOff === true) {
        return {
          title: 'We looked at the camera you said was back, and it’s still off',
          target: null,
        };
      }
      // Deliberately verdict-only (A08 §2.3): not what was done, not to whom, not by which moderator.
      return view.resolution === 'actioned'
        ? { title: 'A moderator reviewed something you flagged and took action', target: null }
        : { title: 'A moderator reviewed something you flagged and left it up', target: null };
    case 'bounty_request':
      if (!view.target.available) {
        return { title: `Someone asked for a report on ${UNAVAILABLE_BOUNTY}`, target: null };
      }
      return {
        title: view.body
          ? `Someone’s looking for a report on ${view.body.name}`
          : 'Someone’s looking for a report on a lake you know',
        detail: bountyReasonLine(view.near),
        target: contentTarget('bounty', view.target),
      };
    case 'bounty_answered': {
      const n = view.count;
      if (!view.target.available) {
        return {
          title: `${n === 1 ? 'A report' : `${n} reports`} came in on ${UNAVAILABLE_BOUNTY}`,
          target: null,
        };
      }
      return {
        title: `${n === 1 ? 'A report' : `${n} reports`} came in on ${view.body ? view.body.name : 'a lake you asked about'}`,
        detail: 'Mark it helpful if it answers your question.',
        target: contentTarget('bounty', view.target),
      };
    }
    case 'favorite_report':
    case 'great_report_nearby':
    case 'thin_ice_report': {
      const n = view.count;
      const lake = view.body ? view.body.name : 'a lake';
      // A single report in a named bay says the bay, with the lake in parentheses (A09) — the label
      // carries specificity, and a bay fan asked about the bay.
      const place =
        n === 1 && view.subAreaName !== undefined
          ? `in ${view.subAreaName} (${lake})`
          : `on ${lake}`;
      const thin = view.thinIce;
      // Thin throughout is never "great ice", even in a row written before an edit made it so (D502); and
      // a thin ice row whose report has since been corrected upward is a new report like any other. A thin
      // spot on thicker ice changes no title, and is marked.
      const throughout = thin?.throughout === true;
      const title =
        view.type === 'great_report_nearby' && !throughout
          ? n === 1
            ? `Great ice reported ${place}`
            : `${n} great reports on ${lake}`
          : view.type === 'thin_ice_report' && throughout
            ? n === 1
              ? `Thin ice reported ${place}: ${thinFound(thin, options.units)}`
              : `${n} thin ice reports on ${lake}`
            : n === 1
              ? `New report ${place}`
              : `${n} new reports on ${lake}`;
      // The one title that says it already needs no mark beside it.
      const marked = thin && !(view.type === 'thin_ice_report' && throughout && n === 1);
      // A body-level target rather than the report: the report may have been superseded by the time
      // the tap lands, and the lake's report list is where "N new reports" makes sense anyway.
      return {
        title,
        ...(marked ? { detail: thinIceMark(thin, options.units) } : {}),
        target: view.body
          ? { kind: 'water', id: view.body.id }
          : contentTarget('report', view.target),
      };
    }
    case 'accident_report': {
      const lake = view.body ? view.body.name : 'a lake';
      const place =
        view.subAreaName !== undefined ? `in ${view.subAreaName} (${lake})` : `on ${lake}`;
      const day = accidentDaypart(view.when, view.timeZone, options.now ?? view.createdAt);
      // Nothing of who, or how they are (D503). A report since taken down is said and not opened.
      return {
        title: `Someone went through the ice ${place}`,
        detail: view.target.available ? `${day}. ${ACCIDENT_READ}.` : `${day}.`,
        target: contentTarget('report', view.target),
      };
    }
    case 'nearby_report_digest': {
      const lakes = view.bodies.length;
      const n = view.totalCount;
      const names = view.bodies
        .map((b) => b.body?.name)
        .filter((name): name is string => name !== undefined);
      // A lake where someone went through leads (D503), then the ones with thin ice (D502), each marked, so
      // the line's three never drop one quietly.
      const mark = (b: (typeof view.bodies)[number]) =>
        b.wentThrough
          ? ' (someone went through)'
          : b.thinIce
            ? ` (${THIN_ICE_MARK.toLowerCase()})`
            : '';
      const rank = (b: (typeof view.bodies)[number]) => (b.wentThrough ? 2 : b.thinIce ? 1 : 0);
      const listed = [...view.bodies]
        .sort((a, b) => rank(b) - rank(a))
        .flatMap((b) => (b.body ? [`${b.body.name}${mark(b)}`] : []));
      const title =
        lakes === 1
          ? `${n} new ${plural(n, 'report', 'reports')} near you on ${names[0] ?? 'a lake'}`
          : `${n} new ${plural(n, 'report', 'reports')} near you across ${lakes} lakes`;
      const first = view.bodies[0];
      return {
        title,
        ...(lakes > 1
          ? listed.length > 0
            ? { detail: listed.slice(0, 3).join(' · ') }
            : {}
          : first?.wentThrough
            ? { detail: `${ACCIDENT_MARK}. ${ACCIDENT_READ}.` }
            : first?.thinIce
              ? { detail: thinIceMark(first.thinIce, options.units) }
              : {}),
        target: first?.body ? { kind: 'water', id: first.body.id } : null,
      };
    }
    case 'activity_detected':
      return describeSkateInvitation(view, options);
    case 'moderator_decision':
      return describeModeratorDecision(view);
    case 'support_email_received':
      // The plan's draft words (D432): relaxed, and nothing of the email itself. No target — a tap
      // opens nothing, since a skater has no view of an emailed ticket.
      return {
        title: 'We got your email',
        detail: 'It reached Gli support. We’ll answer by email.',
        target: null,
      };
    case 'unknown':
      return { title: 'An older notification that can no longer be shown', target: null };
  }
}

type SkateView = Extract<NotificationView, { type: 'activity_detected' }>;

/**
 * **The invitation to report on a skate, and its evening reminder** (A08 §2.4; B09 §5.1, §5.3).
 *
 * The skate's own time is the detail line — it's the one thing that tells two nudges apart, and it's
 * why the payload carries `startTime` at all. Formatted in `options.timeZone` when the caller has
 * one, else the runtime's — the device's zone, which is where the skater is reading it, when this
 * runs on a device. A watch skate's line is *Today · 9:30–11:30 AM | Garmin fēnix 8* in the bell and
 * *Today, 9:30–11:30 AM · Garmin fēnix 8* in a push.
 *
 * A skate kept without its track can't say *You skated on*: the person may have run along the lake
 * road, so it says they were out at the lake. The reminder says it's a second ask.
 */
function describeSkateInvitation(
  view: SkateView,
  options: DescribeNotificationOptions,
): NotificationDescription {
  const zone = options.timeZone ?? runtimeTimeZone();
  const lake = view.body?.name;
  const day =
    options.now !== undefined ? ` ${skateDayWords(view.startTime, options.now, zone)}` : '';
  const title = view.reminder
    ? lake
      ? `Still want to add a report on ${lake}?`
      : 'Still want to add a report on your skate?'
    : view.nearOnly
      ? lake
        ? `You were out at ${lake}${day}. Add a report?`
        : `You were out near a lake${day}. Add a report?`
      : lake
        ? `You skated on ${lake}. Add a report?`
        : 'You recorded a skate. Add a report?';
  if (view.credit === undefined) {
    return {
      title,
      detail: formatSkateTime(view.startTime, options.timeZone),
      target: { kind: 'unreported_skates' },
    };
  }
  const push = options.surface === 'push';
  const when =
    options.now !== undefined
      ? [
          skateDayLabel(view.startTime, options.now, zone),
          skateTimeRange(view.startTime, view.endTime, zone),
        ].join(push ? ', ' : ' · ')
      : formatSkateTime(view.startTime, options.timeZone);
  return {
    title,
    detail: `${when} ${push ? '·' : '|'} ${view.credit}`,
    target: { kind: 'unreported_skates', activityId: view.activityId },
  };
}

type ModeratorDecisionView = Extract<NotificationView, { type: 'moderator_decision' }>;

/**
 * What a decided ask says it was about, with its lake or the words that stand in for one — "to name a
 * bay on Lake Morey", "to add a lake". The decline sentence's middle (D285).
 */
const ASKED_TO: Record<RequestKind, (lake: string | null) => string> = {
  admit: (lake) => `to add ${lake ?? 'a lake'}`,
  activate: (lake) => `to add ${lake ?? 'a lake'} to the map`,
  restore: (lake) => `to restore ${lake ?? 'a lake'}`,
  contest_access: (lake) => `about public access to ${lake ?? 'a lake'}`,
  takedown: (lake) => `to take ${lake ?? 'a lake'} off the map`,
  name_bay: (lake) => (lake ? `to name a bay on ${lake}` : 'to name a bay'),
  name_landmark: (lake) => (lake ? `to name a place on ${lake}` : 'to name a place'),
  suggest_camera: (lake) => (lake ? `to add a camera on ${lake}` : 'to add a camera'),
};

/** What an approved ask did, as the asker hears it. */
const APPROVED: Record<RequestKind, (lake: string | null) => string> = {
  admit: (lake) => `Gli added ${lake ?? 'the lake you asked for'} to the map`,
  activate: (lake) => `Gli added ${lake ?? 'the lake you asked for'} to the map`,
  restore: (lake) => `Gli put ${lake ?? 'the lake you asked about'} back on the map`,
  contest_access: (lake) =>
    `Gli marked ${lake ?? 'the lake you asked about'} as having public access`,
  takedown: (lake) => `Gli took ${lake ?? 'the lake you asked about'} off the map, as you asked`,
  name_bay: (lake) =>
    lake ? `Gli added the bay you named on ${lake}` : 'Gli added the bay you named',
  name_landmark: (lake) =>
    lake ? `Gli added the place you named on ${lake}` : 'Gli added the place you named',
  suggest_camera: (lake) =>
    lake ? `Gli added the camera you found on ${lake}` : 'Gli added the camera you found',
};

/** Said when a view pairs an `about` with an outcome no writer gives it — a sentence, never a throw. */
const SOME_DECISION = 'A moderator made a decision on something you sent';

/** Who can see a report or comment a moderator hid: on its author's page for it, and in the notice. */
export const HIDDEN_BY_MODERATOR = 'Only you and the moderators can see it.';
/** The same of one they removed, which its author can't see either. */
export const REMOVED_BY_MODERATOR = 'Only the moderators can see it now.';

/**
 * Over their own words in that copy, when the post holds several reports: what they typed for the whole of
 * it, which may be about another of its lakes, and what they wrote about this one.
 */
export const OWN_POST_WORDS = 'What you wrote for the whole post';
export const OWN_REPORT_WORDS = 'What you wrote for this one';

/** A person's own report or comment, hidden, removed or brought back: what happened, and never why (D689). */
function describeTakedown(
  view: ModeratorDecisionView,
  lake: string | null,
): NotificationDescription | null {
  const many = (view.count ?? 1) > 1;
  const on = lake ? ` on ${lake}` : '';
  const yours =
    view.about === 'comment'
      ? `your comment on a report${on}`
      : many
        ? `${view.count} of your reports${lake ? `, ${lake} among them` : ''}`
        : `your report${on}`;
  const target: NotificationTarget | null =
    view.reportId !== undefined ? { kind: 'report', id: view.reportId } : null;
  switch (view.outcome) {
    case 'hidden':
      return {
        title: `A moderator hid ${yours}`,
        detail: many ? 'Only you and the moderators can see them.' : HIDDEN_BY_MODERATOR,
        target,
      };
    case 'removed':
      return {
        title: `A moderator removed ${yours}`,
        detail: many ? 'Only the moderators can see them now.' : REMOVED_BY_MODERATOR,
        target,
      };
    case 'restored':
      return {
        title: `A moderator brought back ${yours}`,
        detail: many ? 'Other skaters can see them again.' : 'Other skaters can see it again.',
        target,
      };
    default:
      return null;
  }
}

/**
 * The words for a moderator's decision (D285; invented, for the copy pass). Each says what was
 * decided — added, declined, taken down — and never a word about the ice (D3). A request's note is
 * the moderator's words to the asker (D179), carried as the quieter line; a retraction carries no
 * reason (the governor's ruling, 2026-11-21) and a drawing's rejection none either — both reasons are
 * audit-facing. The tap goes to the lake, unless the decision took it off the map.
 */
function describeModeratorDecision(view: ModeratorDecisionView): NotificationDescription {
  const lake = view.body?.name ?? null;
  const water: NotificationTarget | null = view.body ? { kind: 'water', id: view.body.id } : null;
  const note = view.note?.trim();
  const withNote = note ? { detail: note } : {};
  const fallback: NotificationDescription = { title: SOME_DECISION, target: water };
  switch (view.about) {
    case 'accessAlert': {
      if (view.outcome !== 'retracted') return fallback;
      const where =
        view.place && lake
          ? ` at ${view.place}, ${lake}`
          : view.place
            ? ` at ${view.place}`
            : lake
              ? ` on ${lake}`
              : '';
      return { title: `A moderator took down your access alert${where}`, target: water };
    }
    case 'report':
    case 'comment':
      return describeTakedown(view, lake) ?? fallback;
    case 'drawn':
      switch (view.outcome) {
        case 'approved':
          return {
            title: lake
              ? `Gli added ${lake}, the lake you drew, to the map`
              : 'Gli added the lake you drew to the map',
            target: water,
          };
        case 'rejected':
          // Off the map: nowhere to send the tap.
          return {
            title: lake
              ? `Gli didn’t add ${lake}, the lake you drew, to the map`
              : 'Gli didn’t add the lake you drew to the map',
            target: null,
          };
        case 'merged':
          return {
            title: lake
              ? `Your drawing was merged into ${lake} — anything you reported there moved with it`
              : 'Your drawing was merged into a lake already on the map',
            target: water,
          };
        default:
          return fallback;
      }
    default: {
      // Looked up, not trusted: a kind this build has no words for (one a later server sends, or a
      // row cached by a later build) reads as the plain sentence rather than throwing in the list.
      const approved = Object.hasOwn(APPROVED, view.about) ? APPROVED[view.about] : undefined;
      const asked = Object.hasOwn(ASKED_TO, view.about) ? ASKED_TO[view.about] : undefined;
      if (view.outcome === 'approved' && approved) {
        return {
          title: approved(lake),
          ...withNote,
          // A takedown took the lake off the map: nowhere to send the tap.
          target: view.about === 'takedown' ? null : water,
        };
      }
      if (view.outcome === 'declined' && asked) {
        return { title: `Your request ${asked(lake)} was declined`, ...withNote, target: water };
      }
      return fallback;
    }
  }
}

// ── Timezone sync (A08 §3) ─────────────────────────────────────────────────────────────────────────

/**
 * The device's IANA zone, or `null` where the runtime can't say (an old WebView, a test). Both
 * clients call this on app open and write the answer to `profiles.timezone` when it differs; the
 * 8pm digest is the one thing that reads it.
 */
export function deviceTimeZone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.length > 0 ? zone : null;
  } catch {
    return null;
  }
}

/**
 * The zone to write, or `null` when the stored one is already right (or the device can't say) — the
 * only reason an ordinary app open writes anything. Returns the zone rather than a `device is string`
 * predicate: a predicate's `false` branch would narrow `device` to `null`, which is wrong when the
 * device zone simply equals the stored one.
 */
export function timezoneToSync(stored: string | undefined, device: string | null): string | null {
  return device !== null && device !== stored ? device : null;
}

/**
 * **Why a skater heard about a bounty they didn't ask for** (D445): absent, they reported on the lake
 * lately; present, it is within their own digest drive time — `band` minutes from `from`, their home or
 * (while one is in force) their travel base.
 */
export type BountyNear = { band: 30 | 60 | 90; from: 'home' | 'travel' };

/** The bounty ask's second line: why this skater was told. */
export function bountyReasonLine(near: BountyNear | undefined): string {
  if (near === undefined) return 'You reported there recently — want to take another look?';
  return near.from === 'travel'
    ? 'You’re staying nearby — can you scout it out?'
    : 'You live nearby — can you scout it out?';
}
