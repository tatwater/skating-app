/**
 * Operator alerts (D38) — email staff when something needs eyes: the Support lane (at most one email
 * an hour to every staff member, a safety ticket at once — `lib/supportDigest`, the founder's answer of
 * 2026-12-14) and every safety-priority flag (`unsafe_false_report`). Alerts deep-link into the
 * `/admin` queue so an inbox is a real work trigger, not just a notice.
 *
 * **What an alert says** (B08, D443) is a `StaffContent` (`@skating/email`, validated by
 * `lib/emailSpec`): the mutation that knows the facts composes it and schedules one of these actions,
 * which stamps the time in New York, mints the REF, renders the HUD email once (`lib/hudMail`, where
 * the dev step lives) and sends it. The old `subject` / `heading` / `lines` / `blocks` arguments are
 * still read, so a send scheduled before the deploy still goes out, in the new frame.
 *
 * Transport is **Resend** via `lib/resend`. The send is a Convex **action** scheduled fire-and-forget
 * from the mutations that create the rows. **All Resend env vars ship unset**: the send **no-ops
 * (logs) when `RESEND_API_KEY` / `RESEND_FROM_EMAIL` are absent**, so it never blocks the build.
 */

import {
  isSupportRecipient,
  mintRefCode,
  STAFF_EMAIL_KINDS,
  type StaffEmailKind,
  type StaffEmailSentTo,
} from '@skating/core';
import {
  hudStamp,
  type RenderedHud,
  STAFF_TIME_ZONE,
  type StaffContent,
  staffEmail,
} from '@skating/email';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { clerkEmailForSubject } from './lib/clerkEmail';
import { type EmailBlock, emailBlock, legacyBlockToHud } from './lib/emailBlocks';
import { staffContent } from './lib/emailSpec';
import { renderForSend, sendRendered } from './lib/hudMail';
import { isSeedProfile } from './lib/seedPeople';
import { closeSupportWindowImpl } from './lib/supportDigest';
import { literals } from './lib/validators';

const STAFF_ROLES = ['moderator', 'admin'] as const;

/**
 * What every staff-mail sender takes besides its content (B01-8g-2, N6 (b), D390): the
 * `kind` its record is filed under, and a reference — an Inbox item key, a season email's kind, an
 * imagery alert's throttle key; never a name, handle, address, Clerk subject or storage id. `kind` is
 * optional in the validator only so a send scheduled before the deploy still runs (it records
 * nothing, and says so); every call site passes it (`packages/guards`' `staffMailKinds.test.ts`).
 */
const staffMailArgs = {
  kind: v.optional(literals(STAFF_EMAIL_KINDS)),
  ref: v.optional(v.string()),
};

/** Logged when a staff fan-out found no one to mail and sent to the operator address instead. */
export const BROADCAST_TO_OPERATOR_LOG =
  'Operator broadcast: no staff member has an address; sent to the operator address instead';

/** "Operator broadcast: no address for 2 staff (1 admin, 1 moderator)": roles and counts, never a name. */
export function unaddressedLog(byRole: ReadonlyMap<string, number>): string {
  const total = [...byRole.values()].reduce((a, b) => a + b, 0);
  const parts = [...byRole.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([role, n]) => `${n} ${role}`);
  return `Operator broadcast: no address for ${total} staff (${parts.join(', ')})`;
}

/**
 * Logged when a staff or operator address is the support address (B06): that recipient is skipped,
 * since an alert mailed there would come back in as a support ticket. The class, never the address.
 */
export const SUPPORT_ADDRESS_SKIPPED_LOG =
  'Staff mail: skipped a recipient at the support address (it would loop into a ticket)';

/**
 * Whether `to` is the support address in any form (`SUPPORT_INBOUND_EMAIL`, its token-tagged forms,
 * the bare `support@` at our own domain — core's `isSupportRecipient`). `false` with email in off:
 * nothing is received, so nothing can loop.
 */
export function atSupportAddress(to: string): boolean {
  const support = process.env.SUPPORT_INBOUND_EMAIL?.trim() ?? '';
  return support !== '' && isSupportRecipient(to, support);
}

/** Logged, once, when a send names no kind: the email went, its record didn't. */
export const STAFF_MAIL_UNRECORDED_LOG = 'Staff mail not recorded: the send named no kind';

/**
 * The staff email's record, once Resend has answered (`staffEmails.record`): kind, time, how many
 * staff, how many accepted, the reference, and how it was addressed — so the *To staff* tab can say
 * "the operator address" of a fan-out that fell back to it, rather than guess from the kind. Wrapped: a record that fails is logged and the alert stands
 * — it has already gone, and this action is never retried, so nothing is sent twice. Logs carry the
 * kind only (N2).
 */
async function recordStaffMail(
  ctx: ActionCtx,
  kind: StaffEmailKind | undefined,
  facts: {
    recipients: number;
    accepted: number;
    ref?: string | undefined;
    sentTo: StaffEmailSentTo;
    refCode: string;
  },
): Promise<void> {
  if (kind === undefined) {
    console.warn(STAFF_MAIL_UNRECORDED_LOG);
    return;
  }
  try {
    await ctx.runMutation(internal.staffEmails.record, {
      kind,
      sentAt: Date.now(),
      recipients: facts.recipients,
      accepted: facts.accepted,
      sentTo: facts.sentTo,
      refCode: facts.refCode,
      ...(facts.ref !== undefined ? { ref: facts.ref } : {}),
    });
  } catch (err) {
    console.warn(`Staff mail record failed (${kind}); the email itself was sent`, err);
  }
}

/**
 * Mail the one configured operator address (`OPERATOR_ALERT_EMAIL`), already rendered: `send`'s whole
 * delivery, and `broadcastToStaff`'s when no staff member has an address. How many were targeted
 * (0 when the address is unset, logged) and how many Resend accepted.
 */
async function mailOperator(
  ctx: ActionCtx,
  mail: RenderedHud,
  opts: { context: string; refCode: string; kind: string },
): Promise<{ recipients: number; accepted: number }> {
  const to = process.env.OPERATOR_ALERT_EMAIL;
  if (!to) {
    console.warn(
      `Operator alert skipped (${opts.context}): OPERATOR_ALERT_EMAIL is unset. (RESEND_API_KEY / RESEND_FROM_EMAIL are checked in lib/resend.)`,
    );
    return { recipients: 0, accepted: 0 };
  }
  if (atSupportAddress(to)) {
    console.warn(SUPPORT_ADDRESS_SKIPPED_LOG);
    return { recipients: 0, accepted: 0 };
  }
  const sent = await sendRendered(mail, { to, ...opts, meter: ctx });
  return { recipients: 1, accepted: sent.kind === 'accepted' ? 1 : 0 };
}

/** The arguments a send scheduled before B08 carried: read into the new frame, never dropped. */
type LegacyStaffArgs = {
  subject?: string | undefined;
  heading?: string | undefined;
  lines?: string[] | undefined;
  blocks?: EmailBlock[] | undefined;
  deepLinkPath?: string | undefined;
};

/** An alert's content: its `hud`, or the old arguments in the new frame. */
export function staffContentOf(
  args: LegacyStaffArgs & { hud?: StaffContent | undefined },
): StaffContent {
  if (args.hud !== undefined) return args.hud;
  const title = args.heading ?? args.subject ?? 'An alert from the console';
  return {
    subject: args.subject ?? title,
    channel: 'ALERT',
    title,
    blocks: [
      // A legacy line goes verbatim, as it always did: a safety ticket's excerpt is a skater's.
      ...(args.lines ?? []).map((text) => ({ kind: 'paragraph' as const, text })),
      ...(args.blocks ?? []).map(legacyBlockToHud),
    ],
    button: { label: 'Open in the console', path: args.deepLinkPath ?? '/admin' },
  };
}

/** The alert stamped (its time in New York, its button under the web app) and rendered once. */
async function renderStaff(content: StaffContent, refCode: string): Promise<RenderedHud> {
  const spec = staffEmail(content, {
    stamp: hudStamp(Date.now(), STAFF_TIME_ZONE),
    webAppUrl: process.env.WEB_APP_URL ?? '',
  });
  return await renderForSend(spec, refCode);
}

/** What every staff sender takes: the content, or (scheduled before B08) the old arguments. */
const contentArgs = {
  hud: v.optional(staffContent),
  subject: v.optional(v.string()),
  heading: v.optional(v.string()),
  lines: v.optional(v.array(v.string())),
  deepLinkPath: v.optional(v.string()),
};

/**
 * Send one operator alert to the one configured address. Best-effort: a missing key or a failed send
 * is logged, never thrown (it's scheduled off a mutation that already committed the row).
 */
export const send = internalAction({
  args: { ...contentArgs, ...staffMailArgs },
  handler: async (ctx, args) => {
    const refCode = mintRefCode();
    const mail = await renderStaff(staffContentOf(args), refCode);
    const out = await mailOperator(ctx, mail, {
      context: 'operator alert',
      refCode,
      kind: args.kind ?? 'unrecorded',
    });
    // Recorded even when the address is unset: *was the alert sent?* is the question the record
    // answers (N6).
    await recordStaffMail(ctx, args.kind, { ...out, ref: args.ref, sentTo: 'operator', refCode });
  },
});

/**
 * Everyone who should hear about an operator-facing event: moderators and admins, active only.
 *
 * ⚠ **Active only, and that is a real filter rather than tidiness.** A suspended or banned account
 * keeps its `role` — demotion and suspension are separate levers (D37) — so filtering on role alone
 * would keep mailing someone whose access was deliberately revoked. `deleting` and `deleted` are
 * excluded for the same reason plus D62's obvious one.
 *
 * A fake "Test-" person from the dev seed (D287) is left out too: they have no Clerk account, so the
 * address lookup would find nothing, but they would still be counted as staff who were not told.
 *
 * Returns Clerk subjects, not addresses: the address lookup is an HTTP call and belongs in the
 * action, while this stays a cheap indexed read that a mutation could also use.
 */
export const staffSubjects = internalQuery({
  args: { roles: v.optional(v.array(literals(STAFF_ROLES))) },
  handler: async (ctx, { roles }) => {
    const out: { subject: string; role: string }[] = [];
    for (const role of roles ?? STAFF_ROLES) {
      const rows = await ctx.db
        .query('profiles')
        .withIndex('by_role', (q) => q.eq('role', role))
        .collect();
      for (const p of rows) {
        if (p.status !== 'active') continue;
        // A fake person from the dev seed is never mailed (D287), nor counted as someone to mail.
        if (isSeedProfile(p)) continue;
        out.push({ subject: p.clerkUserId, role });
      }
    }
    return out;
  },
});

/**
 * Send one alert to **every** active moderator and admin, one email each.
 *
 * ## Why a fan-out rather than the single `OPERATOR_ALERT_EMAIL`
 *
 * `send` above mails one configured address, which is right for a founder-only work trigger (a
 * safety flag). Some events are *news for whoever is on duty* rather than a task for one person, and
 * the season boundary was the first of them: it changes what the app is doing — imagery ingest starts
 * or stops, the corpus-wide weather sweep starts or stops — and anyone who moderates has a reason to
 * know. The Support lane is the second: every staff member handles support (2026-12-14).
 *
 * ## One message each, not one message with many recipients
 *
 * Putting the staff list in a single `to` would leak every moderator's address to every other
 * moderator. At operator scale the extra sends cost nothing, and `lib/resend` already takes one
 * address.
 *
 * ## What, and who
 *
 * `hud` is the email (B08): rendered once for the whole fan-out, under one REF. `roles` narrows the
 * list — the live imagery job's alerts go to admins only (founder, 2026-10-06), since only an admin
 * can act on a Fly or R2 credential.
 *
 * ⚠ **Best-effort per recipient, never all-or-nothing.** One person's Clerk lookup failing must not
 * stop the rest of the list being told; the loop logs and continues, and the return value reports
 * what actually went out so a caller (or a log reader) can tell "nobody is configured" from "nobody
 * was told". The log counts the people with no address by role; it never names one.
 *
 * ## Nobody on staff with an address: the operator address instead
 *
 * A fresh deployment has no moderator or admin until roles are set, and a Clerk outage can leave
 * every lookup empty. A fan-out that found nobody to mail would then send nothing — a safety ticket
 * included — so it falls back to {@link send}'s one configured address (`OPERATOR_ALERT_EMAIL`), the
 * same email. Every caller is better for it: the Support lane, a safety ticket, the season watch and
 * the admins-only imagery alert are all things the operator would rather hear than have go nowhere.
 * Only when *no one* had an address: one staff member reachable means the operator gets no copy.
 * The answer says `operator: true` then, and the record counts the one address.
 */
export const broadcastToStaff = internalAction({
  args: {
    ...contentArgs,
    blocks: v.optional(v.array(emailBlock)),
    roles: v.optional(v.array(literals(STAFF_ROLES))),
    ...staffMailArgs,
  },
  handler: async (ctx, args): Promise<{ recipients: number; sent: number; operator?: true }> => {
    const { roles, kind, ref } = args;
    const staff = await ctx.runQuery(internal.operatorAlerts.staffSubjects, roles ? { roles } : {});

    // One email, one REF, every copy: the record is one row for the fan-out.
    const refCode = mintRefCode();
    const mail = await renderStaff(staffContentOf(args), refCode);
    const tagKind = kind ?? 'unrecorded';

    let sent = 0;
    let skipped = 0;
    const unaddressed = new Map<string, number>();
    for (const person of staff) {
      const to = await clerkEmailForSubject(person.subject);
      if (!to) {
        unaddressed.set(person.role, (unaddressed.get(person.role) ?? 0) + 1);
        continue;
      }
      // A staff member whose account address is the support address: never mailed (B06), or the
      // alert would file itself as a ticket. The others still get theirs.
      if (atSupportAddress(to)) {
        skipped += 1;
        continue;
      }
      const out = await sendRendered(mail, {
        to,
        context: 'operator broadcast',
        refCode,
        kind: tagKind,
        meter: ctx,
      });
      if (out.kind === 'accepted') sent += 1;
    }
    if (unaddressed.size > 0) console.warn(unaddressedLog(unaddressed));
    if (skipped > 0) console.warn(SUPPORT_ADDRESS_SKIPPED_LOG);

    // Nobody had an address we may mail (or there is nobody): the operator address instead, the
    // same email — itself refused if it is the support address.
    const missing = [...unaddressed.values()].reduce((a, b) => a + b, 0);
    if (missing + skipped === staff.length) {
      // The mail's kind, never its subject (B06): a log carries classes, not words.
      console.warn(`${BROADCAST_TO_OPERATOR_LOG} (${kind ?? 'unrecorded'})`);
      const out = await mailOperator(ctx, mail, {
        context: 'operator broadcast',
        refCode,
        kind: tagKind,
      });
      await recordStaffMail(ctx, kind, { ...out, ref, sentTo: 'operator', refCode });
      return { recipients: out.recipients, sent: out.accepted, operator: true };
    }
    const sentTo = roles?.every((r) => r === 'admin') ? 'admins' : 'staff';
    // Meant for every staff member but those at the support address, who were never to be mailed.
    const recipients = staff.length - skipped;
    await recordStaffMail(ctx, kind, { recipients, accepted: sent, ref, sentTo, refCode });
    return { recipients, sent };
  },
});

/**
 * **The Support lane's window close** (`lib/supportDigest`): scheduled an hour after the window
 * opened, it counts the tickets the window held, mails the count to every staff member and opens the
 * next window — or, with none, ends it. A mutation, so it runs exactly once; the email it schedules is
 * the action. The name is a scheduled reference: keep it, or a window in flight at the deploy never
 * closes (it self-heals, and its held tickets go uncounted).
 */
export const closeSupportWindow = internalMutation({
  args: {
    until: v.number(),
    from: v.number(),
    announced: v.optional(v.id('supportTickets')),
  },
  handler: closeSupportWindowImpl,
});
