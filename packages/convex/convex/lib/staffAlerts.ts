/**
 * **The words of every operator alert** (B08, D443), each from its facts — pure, so each is tested
 * here and the mutation that knows the facts composes it before scheduling `operatorAlerts`. The
 * shapes are the Paper mocks' (*Gli · Emails*, Staff page). A stranger's words (a ticket, a flag's
 * note) go in a quote block or a fact value, shown exactly as typed.
 */

import {
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_SUBJECT_PREFIX,
  type AccidentOutcome,
  type AccidentWho,
  accidentLead,
  EXCERPT_EMPTY,
  isGraveOutcome,
  roleMeets,
  type UserRole,
} from '@skating/core';
import {
  type HudBlock,
  hudClock,
  hudWhen,
  SAFETY_TICKET_FOOTER,
  STAFF_TIME_ZONE,
  type StaffContent,
  SUPPORT_LANE_FOOTER,
} from '@skating/email';
import { AUTH_EMAIL_SETTINGS } from './authEmail';

const ET = STAFF_TIME_ZONE;

// ── Safety flags ────────────────────────────────────────────────────────────────────────────────

/** What a flagged report says, as the alert's rows: where and when, and its two calls. */
export interface FlaggedReportFacts {
  lake: string;
  subArea?: string;
  /** When it was skated (or posted). */
  at: number;
  /** "Good · Not for beginners": the report's own calls, when it made any. */
  says?: string;
  author: string;
}

/** A dangerously-false flag (`unsafe_false_report`), at once to the operator (D38). */
export function safetyFlagAlert(input: {
  flagId: string;
  /** What was flagged: a report's facts, or a sentence for anything else ("A hazard on Lake Morey"). */
  target: FlaggedReportFacts | { what: string; author?: string };
  flagger: string;
  flaggedAt: number;
  note?: string;
}): StaffContent {
  const t = input.target;
  const report = 'lake' in t;
  const rows = report
    ? [
        {
          label: 'Report',
          value: [t.lake, t.subArea, hudWhen(t.at, ET)].filter(Boolean).join(' · '),
        },
        ...(t.says ? [{ label: 'It says', value: t.says }] : []),
      ]
    : [{ label: 'Flagged', value: t.what }];
  const author = report ? t.author : t.author;
  return {
    subject: 'Safety flag: unsafe false report',
    channel: 'SAFETY FLAG',
    tone: 'safety',
    meta: ['LANE: PRIORITY'],
    title: report
      ? 'Someone flagged a report as dangerously false'
      : 'Someone flagged something as dangerously false',
    blocks: [
      { kind: 'lede', text: "It's waiting at the top of the priority lane." },
      {
        kind: 'facts',
        rows: [
          ...rows,
          { label: 'Flagged as', value: 'Dangerously false', tone: 'safety' },
          ...(author ? [{ label: 'Posted by', value: author }] : []),
          { label: 'Flagged by', value: `${input.flagger} · ${hudClock(input.flaggedAt, ET)}` },
          ...(input.note?.trim() ? [{ label: 'Their note', value: `“${input.note.trim()}”` }] : []),
        ],
      },
    ],
    button: { label: 'Review the flag', path: `/admin/inbox?item=flag:${input.flagId}` },
  };
}

/**
 * A flag's alert, with the reference its record keeps, by whom the flag is about (D688). It goes to one
 * address, and nothing here can tell whose: when the flag is about somebody on staff, or something they
 * wrote, that may be theirs. So then the email says that one waits and nothing more (not who sent it,
 * why, or what it's on) and opens the Inbox rather than the flag, which everybody it isn't about can
 * read there. The record keeps the reference either way: it's what leaves the record out of what that
 * person is shown (`machineryNotifications`).
 */
export function flagAlertFor(
  subject: { role: UserRole } | null,
  flagId: string,
  alert: StaffContent,
): { hud: StaffContent; ref: string } {
  const ref = `flag:${flagId}`;
  if (subject === null || !roleMeets(subject.role, 'moderator')) return { hud: alert, ref };
  return {
    ref,
    hud: {
      subject: 'A flag about somebody on staff is waiting',
      channel: 'FLAG',
      title: 'A flag about somebody on staff is waiting',
      blocks: [
        {
          kind: 'lede',
          text: "It's for a moderator it isn't about. They'll find it in the inbox, and the sooner the better.",
        },
      ],
      button: { label: 'Open the inbox', path: '/admin/inbox' },
    },
  };
}

// ── Accident reports ────────────────────────────────────────────────────────────────────────────

/**
 * Someone went through the ice (D503): every such report, as it is posted, to every staff member. Its
 * facts and nothing the author wrote. How everyone is may be said here and nowhere a skater reads.
 */
export function accidentReportAlert(input: {
  reportId: string;
  lake: string;
  subArea?: string;
  /** About when it happened, or when they came off the ice. */
  at: number;
  /** They weren't sure of the time, so only the day is said. */
  roughTime: boolean;
  who: readonly AccidentWho[];
  outcome?: AccidentOutcome;
  author: string;
  firstName: string;
  /** Added to a report already up, rather than posted with it. */
  added: boolean;
}): StaffContent {
  const place = [input.lake, input.subArea].filter(Boolean).join(' · ');
  const grave = isGraveOutcome(input.outcome);
  return {
    subject:
      input.outcome === 'died'
        ? `Accident report, someone died: ${input.lake}`
        : grave
          ? `Accident report, someone badly hurt: ${input.lake}`
          : `${ACCIDENT_SUBJECT_PREFIX}${input.lake}`,
    channel: 'ACCIDENT REPORT',
    tone: 'safety',
    meta: ['SENT AT ONCE'],
    title: accidentLead(input.who, input.firstName),
    blocks: [
      {
        kind: 'lede',
        text: `${input.added ? 'This was added or changed on a report that’s already up.' : 'The report is up.'} You can hide it, clear the words about who helped, or take it out of the strip above Latest.`,
      },
      {
        kind: 'facts',
        rows: [
          { label: 'Where', value: place },
          {
            label: 'When',
            value: input.roughTime
              ? `${hudDay(input.at)}, time not given`
              : `About ${hudWhen(input.at, ET)}`,
          },
          {
            label: 'How everyone is',
            value:
              input.outcome === undefined
                ? 'They didn’t say'
                : ACCIDENT_OUTCOME_LABELS[input.outcome],
            ...(grave ? { tone: 'safety' as const } : {}),
          },
          { label: 'Posted by', value: input.author },
        ],
      },
      {
        kind: 'paragraph',
        text: 'Only moderators and the author can see how everyone is. Please keep it that way.',
      },
    ],
    button: { label: 'Read the report', path: `/report/${input.reportId}` },
  };
}

/** "Sat, Jan 9": a day alone, for a time nobody was sure of. */
function hudDay(ms: number): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: ET,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(ms);
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${n}${suffix}`;
}

/** "Jan 2026": when someone joined, as the contradiction alert says it. */
function monthYear(ms: number): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', year: 'numeric' }).format(
    ms,
  );
}

/** The contradiction pattern's alert (D57): first, then at widening intervals. */
export function contradictionAlert(input: {
  flagId: string;
  who: string;
  joinedAt: number;
  occurrences: number;
}): StaffContent {
  return {
    subject: 'Safety flag: contradiction pattern',
    channel: 'SAFETY FLAG',
    tone: 'safety',
    meta: ['LANE: PRIORITY'],
    title: 'A contributor crossed the contradiction line',
    blocks: [
      {
        kind: 'lede',
        text: "Their reports keep disagreeing with others at the same place and time, weather doesn't explain it, and nobody has backed them up.",
      },
      {
        kind: 'facts',
        rows: [
          { label: 'Who', value: `${input.who} · on Gli since ${monthYear(input.joinedAt)}` },
          { label: 'Occurrence', value: `${ordinal(input.occurrences)} · on the same open flag` },
          {
            label: 'Before acting',
            value:
              'Look at their good-vs-bad trend over their whole time on Gli, not just this week.',
          },
        ],
      },
    ],
    button: { label: 'Review the flag', path: `/admin/inbox?item=flag:${input.flagId}` },
  };
}

// ── Clerk ───────────────────────────────────────────────────────────────────────────────────────

const CLERK_TITLES: Record<string, { title: string; lede: string }> = {
  ban: {
    title: "A ban didn't reach Clerk",
    lede: 'Gli banned this skater, but Clerk still lets them sign in.',
  },
  unban: {
    title: "An unban didn't reach Clerk",
    lede: 'Gli lifted this skater’s ban, but Clerk still blocks their sign-in.',
  },
  delete: {
    title: "A deletion didn't reach Clerk",
    lede: 'Gli deleted this account, but its Clerk user is still there.',
  },
  reconcile: {
    title: "The daily ban-lock check didn't finish",
    lede: 'Gli couldn’t read Clerk’s sign-in locks, so some bans may not match Clerk until it runs again.',
  },
};

/** A Clerk write that ran out of retries (or failed for good): the operator fixes it by hand. */
export function clerkFailedAlert(input: {
  what: string;
  /** The person's name, when Gli has a profile for the Clerk user. */
  who: string | null;
  /** The Clerk user (`user_…`), or the job's name for a run about no one person. */
  clerkUserId: string;
  failure: string;
  attempts: number;
  fix: string;
}): StaffContent {
  const words = CLERK_TITLES[input.what] ?? {
    title: `A Clerk ${input.what} failed`,
    lede: `Gli asked Clerk to ${input.what}, and Clerk kept refusing.`,
  };
  const tries = `${input.attempts} ${input.attempts === 1 ? 'TRY' : 'TRIES'}`;
  return {
    subject: `Clerk ${input.what} failed — manual fix needed`,
    channel: 'CLERK',
    meta: [tries],
    title: words.title,
    blocks: [
      { kind: 'lede', text: words.lede },
      {
        kind: 'facts',
        rows: [
          // A Clerk user is a person; anything else (the daily check) is the job that failed.
          !input.clerkUserId.startsWith('user_')
            ? { label: 'Job', value: input.clerkUserId }
            : input.who
              ? { label: 'Who', value: input.who, sub: input.clerkUserId }
              : { label: 'Who', value: input.clerkUserId, mono: true },
          {
            label: 'Last error',
            value: `${input.failure} · after ${tries.toLowerCase()}`,
            mono: true,
          },
          { label: 'To fix', value: input.fix },
        ],
      },
    ],
    button: { label: 'Open people', path: '/admin/people' },
  };
}

/** The daily lock check's summary: counts only (the run keeps no names). */
export function clerkLocksAlert(input: {
  unlocked: number;
  locked: number;
  bannedChecked: number;
  lockedChecked: number;
  overCap: number;
  maxRepairs: number;
  capped: boolean;
  maxReads: number;
}): StaffContent {
  const repaired = input.unlocked + input.locked;
  const outOfStep = repaired > 0 || input.overCap > 0;
  return {
    // A run that only hit its read limit found no one out of step: it says so, not that it did.
    subject: outOfStep
      ? `Clerk sign-in locks: ${repaired} repaired`
      : 'Clerk sign-in locks: the daily check stopped at its limit',
    channel: 'DAILY CHECK',
    meta: ['CLERK'],
    title: outOfStep ? `Sign-in locks: ${repaired} repaired` : 'The lock check stopped early',
    blocks: [
      {
        kind: 'lede',
        text: outOfStep
          ? 'The daily check found Clerk out of step with Gli and put it right. Nothing to do unless this keeps happening.'
          : 'The daily check of Clerk sign-in locks stopped before it had checked everyone.',
      },
      {
        kind: 'facts',
        rows: [
          ...(input.unlocked > 0
            ? [
                {
                  label: `Unlocked ${input.unlocked}`,
                  value: 'Not banned in Gli, but Clerk was blocking their sign-in',
                },
              ]
            : []),
          ...(input.locked > 0
            ? [
                {
                  label: `Locked ${input.locked}`,
                  value: 'Banned in Gli, but Clerk still let them sign in',
                },
              ]
            : []),
          {
            label: 'Checked',
            value: `${input.bannedChecked} banned in Gli · ${input.lockedChecked} locked in Clerk`,
            mono: true,
          },
          ...(input.overCap > 0
            ? [
                {
                  label: 'Still out of step',
                  value: `${input.overCap} more, past this run's limit of ${input.maxRepairs} repairs. Tomorrow's run takes them; that many suggests the sync itself is failing, so check the logs for Clerk errors.`,
                },
              ]
            : []),
          ...(input.capped
            ? [
                {
                  label: 'Stopped at',
                  value: `Its limit of ${input.maxReads} Clerk reads, before it had checked everyone`,
                },
              ]
            : []),
        ],
      },
      ...(repaired > 0
        ? [
            {
              kind: 'caution' as const,
              text: 'A repair means a sync was lost or was still retrying when the check ran. Each repair runs through the usual sync, which retries and emails you if Clerk refuses.',
            },
          ]
        : []),
    ],
    button: { label: 'Open people', path: '/admin/people' },
  };
}

// ── A stuck export bundle ──────────────────────────────────────────────────────────────────────

export function exportStuckAlert(input: {
  storageId: string;
  exportId: string;
  attempts: number;
}): StaffContent {
  return {
    subject: 'Data-export bundle could not be deleted',
    channel: 'DATA EXPORT',
    meta: [`${input.attempts} TRIES`],
    title: "An export file won't delete",
    blocks: [
      {
        kind: 'lede',
        text: `It's a full copy of one account's data, so it shouldn't sit around. ${input.attempts} tries to delete it have failed, and anyone holding an old link can still fetch it.`,
      },
      {
        kind: 'facts',
        rows: [
          { label: 'Storage ID', value: input.storageId, mono: true },
          { label: 'Export row', value: input.exportId, mono: true },
          {
            label: 'To fix',
            value:
              "Delete the file from the Convex dashboard's File Storage by its storage ID. The row goes on its own once the file is gone.",
          },
        ],
      },
    ],
    button: { label: 'Open the console', path: '/admin' },
  };
}

// ── A deleted account's analytics PostHog didn't take (B07-4) ─────────────────────────────────

/**
 * PostHog refused a deleted account's person-and-events delete for good, or the retries ran out. The
 * account is already gone from Gli; what's left is its usage record at PostHog, under the id it was
 * known by there (the Clerk user id), which is all this names.
 */
export function analyticsEraseFailedAlert(input: {
  distinctId: string;
  failure: string;
  attempts: number;
}): StaffContent {
  const tries = `${input.attempts} ${input.attempts === 1 ? 'TRY' : 'TRIES'}`;
  return {
    subject: 'Analytics deletion failed — manual fix needed',
    channel: 'POSTHOG',
    meta: [tries],
    title: "A deletion didn't reach PostHog",
    blocks: [
      {
        kind: 'lede',
        text: 'Gli deleted this account, but PostHog still holds its usage events.',
      },
      {
        kind: 'facts',
        rows: [
          { label: 'PostHog ID', value: input.distinctId, mono: true },
          {
            label: 'Last error',
            value: `${input.failure} · after ${tries.toLowerCase()}`,
            mono: true,
          },
          {
            label: 'To fix',
            value:
              'In this deployment’s PostHog project, find the person by this ID and delete them with their events. Or fix the key or the project id and run analyticsErasure:sendOwed from the Convex dashboard, which tries again.',
          },
        ],
      },
    ],
    button: { label: 'Open the console', path: '/admin' },
  };
}

/**
 * **Deletions owed to PostHog** (B07-4): an account's deletion finished, but this deployment has no
 * PostHog key or project id to ask with, so the PostHog step waits. Sent once when the first such
 * deletion is recorded, never one per deletion: every later one joins the same wait.
 */
export function analyticsEraseOwedAlert(input: { missing: string }): StaffContent {
  return {
    subject: 'Analytics deletions are waiting — set up the PostHog key',
    channel: 'POSTHOG',
    meta: ['OWED'],
    title: 'Deletions are waiting to reach PostHog',
    blocks: [
      {
        kind: 'lede',
        text: 'An account was deleted, but Gli can’t ask PostHog to delete its usage events yet. Every deletion from now on waits with it.',
      },
      {
        kind: 'facts',
        rows: [
          { label: 'Missing', value: input.missing, mono: true },
          {
            label: 'To fix',
            value:
              'Set POSTHOG_PERSONS_KEY and POSTHOG_PROJECT_ID on this deployment, then run analyticsErasure:sendOwed from the Convex dashboard until it queues none.',
          },
        ],
      },
    ],
    button: { label: 'Open the console', path: '/admin' },
  };
}

// ── Sign-in codes ──────────────────────────────────────────────────────────────────────────────

/**
 * **Many sign-in codes in an hour** (B08, D444; B07's ask): every code Clerk asked for in the last
 * hour reached the mark, counting the two notices Clerk sends in a code's place (D479). A heads-up, never a block: each inbox and each network has its own mark that
 * does the stopping. Counts only — no address, no network.
 */
export function authCodesAlert(input: { count: number; at: number }): StaffContent {
  return {
    subject: `${input.count} sign-in codes in the last hour`,
    channel: 'AUTH',
    meta: [hudClock(input.at, ET)],
    title: 'More sign-in codes than usual',
    blocks: [
      {
        kind: 'lede',
        text: `Clerk asked Gli for ${input.count} sign-in and sign-up codes in the last hour, counting the notes sent instead of a code when an address has no account, or already has one. Nothing was blocked; this is a heads-up.`,
      },
      {
        kind: 'facts',
        rows: [
          { label: 'Codes', value: `${input.count} in the last hour` },
          {
            label: 'Already capped',
            value: `${AUTH_EMAIL_SETTINGS.inboxCodesPerHour} sign-in codes an hour to one inbox from one network. Sign-up codes and the two notes: ${AUTH_EMAIL_SETTINGS.inboxCodesPerHour} an hour to one inbox, and ${AUTH_EMAIL_SETTINGS.networkSignUpsPerHour} an hour from one network, all three together.`,
          },
          {
            label: 'If it isn’t people',
            value:
              'Turn on bot protection for sign-ups in the Clerk dashboard, then watch Resend on the Cost Ledger.',
          },
        ],
      },
    ],
    button: { label: 'Open the Cost Ledger', path: '/admin/machinery/ledger' },
  };
}

/**
 * **Resend is refusing the sign-in codes** (B08): unset, an unauthorized key, or a domain it won't
 * send from. Once Clerk's own delivery is off, no one can sign in until it's fixed — so this mails at
 * the first refusal of an hour, not at a count.
 */
export function authSendFailingAlert(input: { why: string; at: number }): StaffContent {
  return {
    subject: 'Sign-in codes aren’t sending',
    channel: 'AUTH',
    meta: [hudClock(input.at, ET)],
    title: 'Resend refused a sign-in code',
    blocks: [
      {
        kind: 'lede',
        text: 'Resend refused a sign-in or account email. With Clerk’s own delivery off, nobody gets a code until this is fixed.',
      },
      {
        kind: 'facts',
        rows: [
          { label: 'What Resend said', value: input.why },
          {
            label: 'Check',
            value:
              'RESEND_API_KEY and AUTH_FROM_EMAIL on the deployment, and that skate.report is verified in Resend.',
          },
          {
            label: 'To switch back',
            value: 'Turn “Delivered by Clerk” on for the code templates in the Clerk dashboard.',
          },
        ],
      },
    ],
    button: { label: 'Open Machinery', path: '/admin/machinery' },
  };
}

// ── Support ────────────────────────────────────────────────────────────────────────────────────

/** How a ticket came in, as a staff email may say it: never who (`lib/supportDigest.TicketOrigin`). */
const ORIGIN_WORDS = {
  member: 'from a signed-in member',
  email: 'by email',
} as const;

/**
 * One ticket as a staff email shows it (`lib/supportDigest.glimpseOf`): its topic, how it came in,
 * and its words already cleaned and cut by core's `staffExcerpt` (D441) — never the raw words.
 */
export interface TicketGlimpseView {
  category: string;
  origin: keyof typeof ORIGIN_WORDS;
  excerpt: string;
}

const capitalized = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A ticket's glimpse as the HUD draws it: its excerpt quoted under "BUG · FROM A SIGNED-IN MEMBER"
 * (a safety ticket's on the safety rule) — or, when cleaning left nothing, `staffExcerpt`'s fixed
 * line said in our voice rather than quoted as theirs.
 */
export function glimpseBlocks(glimpse: TicketGlimpseView): HudBlock[] {
  const label = `${glimpse.category} · ${ORIGIN_WORDS[glimpse.origin]}`;
  if (glimpse.excerpt === EXCERPT_EMPTY) {
    return [{ kind: 'paragraph', text: `${capitalized(label)}. ${EXCERPT_EMPTY}` }];
  }
  return [
    {
      kind: 'quote',
      label: label.toUpperCase(),
      text: glimpse.excerpt,
      ...(glimpse.category === 'safety' ? { rule: 'safety' as const } : {}),
    },
  ];
}

/**
 * A safety ticket, at once to every staff member: who filed it (a member's ticket only — an emailed
 * one's sender is never mailed), when, and its cleaned excerpt (D441).
 */
export function safetyTicketAlert(input: {
  ticketId: string;
  /** The filer's name, for a signed-in member's ticket; absent for an emailed one. */
  fromName?: string;
  origin: TicketGlimpseView['origin'];
  createdAt: number;
  /** `staffExcerpt`'s, never the raw words. */
  excerpt: string;
}): StaffContent {
  const who =
    input.origin === 'email' ? 'By email' : `From ${input.fromName ?? 'a signed-in member'}`;
  return {
    subject: 'New safety ticket',
    channel: 'SUPPORT · SAFETY',
    tone: 'safety',
    meta: ['SENT AT ONCE'],
    title: 'New safety ticket',
    blocks: [
      {
        kind: 'lede',
        text: `${who}, ${hudWhen(input.createdAt, ET)}. Safety tickets come to you right away.`,
      },
      input.excerpt === EXCERPT_EMPTY
        ? { kind: 'paragraph', text: EXCERPT_EMPTY }
        : { kind: 'quote', label: 'THEIR MESSAGE', text: input.excerpt, rule: 'safety' },
    ],
    button: { label: 'Open the ticket', path: `/admin/inbox?item=ticket:${input.ticketId}` },
    footer: SAFETY_TICKET_FOOTER,
  };
}

/** The hourly lane email's frame around its words (`lib/supportDigest.laneEmail`). */
export function supportLaneAlert(input: {
  title: string;
  lede: string;
  topics: string | null;
  /** When the last lane email went, for "Since": absent on the window's first. */
  since?: number;
  /** The window's first few tickets, by filing time (D441). */
  tickets?: readonly TicketGlimpseView[];
  /** "And 2 more.", when the email counted tickets it did not show. */
  andMore?: string;
  path: string;
}): StaffContent {
  const rows = [
    ...(input.topics ? [{ label: 'By topic', value: input.topics }] : []),
    ...(input.since !== undefined
      ? [{ label: 'Since', value: `The last email, at ${hudClock(input.since, ET)}` }]
      : []),
  ];
  return {
    subject: input.title,
    channel: 'SUPPORT · HOURLY',
    meta: ['AT MOST HOURLY'],
    title: input.title,
    blocks: [
      { kind: 'lede', text: input.lede },
      ...(rows.length > 0 ? [{ kind: 'facts' as const, rows }] : []),
      ...(input.tickets ?? []).flatMap(glimpseBlocks),
      ...(input.andMore ? [{ kind: 'paragraph' as const, text: input.andMore }] : []),
    ],
    button: { label: 'Open support', path: input.path },
    footer: SUPPORT_LANE_FOOTER,
  };
}
