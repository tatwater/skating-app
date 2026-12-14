/**
 * Operator alerts (D38) — email staff when something needs eyes: the Support lane (at most one email
 * an hour to every staff member, a safety ticket at once — `lib/supportDigest`, the founder's answer of
 * 2026-12-14) and every safety-priority flag (`unsafe_false_report`). Alerts deep-link into the
 * `/admin` queue so an inbox is a real work trigger, not just a notice.
 *
 * Transport is **Resend** (D38/D35 free tier), via `lib/resend` — shared with the A03 data-export email
 * since that became the second caller. The send is a Convex **action** (fetch to the Resend REST API —
 * the default runtime supports fetch; no Node bundle needed) scheduled fire-and-forget from the
 * mutations that create the rows. **All Resend env vars ship unset**: the send **no-ops (logs) when
 * `RESEND_API_KEY` / `RESEND_FROM_EMAIL` are absent**, so it never blocks the build — the founder drops
 * real keys + verifies the domain at the end (see the Resend checklist in the phase plan).
 *
 * The HTML is a small hand-built template. D38 names React Email as the authoring tool; that can be
 * swapped in later (a `"use node"` action rendering `@react-email/components`) without changing this
 * mutation-facing contract — kept as plain HTML here to avoid a Node/JSX bundle for a founder-only email.
 */

import { STAFF_EMAIL_KINDS, type StaffEmailKind } from '@skating/core';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
} from './_generated/server';
import { clerkEmailForSubject } from './lib/clerkEmail';
import { emailBlock, renderBlocksHtml, renderBlocksText } from './lib/emailBlocks';
import { escapeHtml, sendEmail } from './lib/resend';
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

/** Logged, once, when a send names no kind: the email went, its record didn't. */
export const STAFF_MAIL_UNRECORDED_LOG = 'Staff mail not recorded: the send named no kind';

/**
 * The staff email's record, once Resend has answered (`staffEmails.record`): kind, time, how many
 * staff, how many accepted, the reference. Wrapped: a record that fails is logged and the alert stands
 * — it has already gone, and this action is never retried, so nothing is sent twice. Logs carry the
 * kind only (N2).
 */
async function recordStaffMail(
  ctx: ActionCtx,
  kind: StaffEmailKind | undefined,
  facts: { recipients: number; accepted: number; ref?: string | undefined },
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
      ...(facts.ref !== undefined ? { ref: facts.ref } : {}),
    });
  } catch (err) {
    console.warn(`Staff mail record failed (${kind}); the email itself was sent`, err);
  }
}

/**
 * Send one operator alert. `deepLinkPath` is appended to `WEB_APP_URL` to make the "Open in /admin"
 * link. Best-effort: a missing key or a failed send is logged, never thrown (it's scheduled off a
 * mutation that already committed the row).
 */
export const send = internalAction({
  args: {
    subject: v.string(),
    heading: v.string(),
    lines: v.array(v.string()),
    deepLinkPath: v.string(),
    ...staffMailArgs,
  },
  handler: async (ctx, { subject, heading, lines, deepLinkPath, kind, ref }) => {
    const to = process.env.OPERATOR_ALERT_EMAIL;
    if (!to) {
      console.warn(
        `Operator alert skipped: OPERATOR_ALERT_EMAIL is unset — ${subject}. (RESEND_API_KEY / RESEND_FROM_EMAIL are checked in lib/resend.)`,
      );
      // Recorded all the same: *was the alert sent?* is the question the record answers (N6).
      await recordStaffMail(ctx, kind, { recipients: 0, accepted: 0, ref });
      return;
    }

    const base = process.env.WEB_APP_URL ?? '';
    const link = `${base}${deepLinkPath}`;
    const bodyLines = lines.map((l) => `<p style="margin:0 0 8px">${escapeHtml(l)}</p>`).join('');
    const html = `<div style="font-family:system-ui,sans-serif;max-width:520px">
      <h2 style="margin:0 0 12px">${escapeHtml(heading)}</h2>
      ${bodyLines}
      <p style="margin:16px 0 0"><a href="${escapeHtml(link)}" style="color:#0b69ff">Open in /admin →</a></p>
    </div>`;
    const text = `${heading}\n\n${lines.join('\n')}\n\nOpen: ${link}`;

    const sent = await sendEmail({
      to,
      subject,
      html,
      text,
      context: 'operator alert',
      meter: ctx,
    });
    await recordStaffMail(ctx, kind, { recipients: 1, accepted: sent ? 1 : 0, ref });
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
    const out: { subject: string; displayName: string; role: string }[] = [];
    for (const role of roles ?? STAFF_ROLES) {
      const rows = await ctx.db
        .query('profiles')
        .withIndex('by_role', (q) => q.eq('role', role))
        .collect();
      for (const p of rows) {
        if (p.status !== 'active') continue;
        // A fake person from the dev seed is never mailed (D287), nor counted as someone to mail.
        if (isSeedProfile(p)) continue;
        out.push({ subject: p.clerkUserId, displayName: p.displayName, role });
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
 * ## Blocks, and who
 *
 * `blocks` (A06i) carries headings, lists and tables, rendered once to HTML and once to aligned
 * plain text (`lib/emailBlocks`); `lines` stays for a caller with only paragraphs. `roles` narrows
 * the list — the live imagery job's alerts go to admins only (founder, 2026-10-06), since only an
 * admin can act on a Fly or R2 credential.
 *
 * ⚠ **Best-effort per recipient, never all-or-nothing.** One person's Clerk lookup failing must not
 * stop the rest of the list being told; the loop logs and continues, and the return value reports
 * what actually went out so a caller (or a log reader) can tell "nobody is configured" from "nobody
 * was told".
 */
export const broadcastToStaff = internalAction({
  args: {
    subject: v.string(),
    heading: v.string(),
    lines: v.optional(v.array(v.string())),
    blocks: v.optional(v.array(emailBlock)),
    deepLinkPath: v.string(),
    roles: v.optional(v.array(literals(STAFF_ROLES))),
    ...staffMailArgs,
  },
  handler: async (
    ctx,
    { subject, heading, lines, blocks, deepLinkPath, roles, kind, ref },
  ): Promise<{ recipients: number; sent: number }> => {
    const staff = await ctx.runQuery(internal.operatorAlerts.staffSubjects, roles ? { roles } : {});
    if (staff.length === 0) {
      console.warn(`Operator broadcast skipped: no active staff — ${subject}`);
      await recordStaffMail(ctx, kind, { recipients: 0, accepted: 0, ref });
      return { recipients: 0, sent: 0 };
    }

    const base = process.env.WEB_APP_URL ?? '';
    const link = `${base}${deepLinkPath}`;
    const content = [
      ...(lines ?? []).map((text) => ({ kind: 'paragraph' as const, text })),
      ...(blocks ?? []),
    ];
    const html = `<div style="font-family:system-ui,sans-serif;max-width:560px">
      <h2 style="margin:0 0 12px">${escapeHtml(heading)}</h2>
      ${renderBlocksHtml(content)}
      <p style="margin:16px 0 0"><a href="${escapeHtml(link)}" style="color:#0b69ff">Open in /admin →</a></p>
    </div>`;
    const text = `${heading}\n\n${renderBlocksText(content)}\n\nOpen: ${link}`;

    let sent = 0;
    for (const person of staff) {
      const to = await clerkEmailForSubject(person.subject);
      if (!to) {
        console.warn(`Operator broadcast: no address for ${person.role} ${person.displayName}`);
        continue;
      }
      const mail = { to, subject, html, text, context: 'operator broadcast', meter: ctx };
      if (await sendEmail(mail)) sent += 1;
    }
    await recordStaffMail(ctx, kind, { recipients: staff.length, accepted: sent, ref });
    return { recipients: staff.length, sent };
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
