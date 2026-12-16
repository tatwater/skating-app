/**
 * **`POST /resend-inbound`** (B06-2, plan §3.1–§3.3): the webhook's handler, routed in `http.ts`.
 *
 * 1. Verified first (`lib/resendWebhook.ts`): an unset or malformed secret is a 500, a refused
 *    signature or stale timestamp a 400, and so is a request missing a signature header, refused
 *    before its body is read; nothing in the body is believed before that.
 * 2. Any other event, or a payload this can't read: 200, ignored.
 * 3. **Routing** (D431): with `SUPPORT_INBOUND_EMAIL` unset nothing is routed to support; otherwise
 *    an email is support's only when its `to`, `cc` or `received_for` holds this deployment's own
 *    address exactly, or that address carrying its token tag (core's `inboundRoute`). Dev and
 *    production share one mail account and each receives every webhook; this rule keeps each to its
 *    own mail. Anything else is answered 200 and **nothing is stored** — only a count in the log.
 * 4. Support's: one internal mutation (`supportInbound.accept`) with metadata only, then 200 — every
 *    drop and every duplicate included. The fetch runs later, in a scheduled action, so a slow
 *    provider can never time the webhook out into a retry storm.
 * 5. **The group archive** (B08 §9, D452), beside support's and independent of it: mail addressed
 *    exactly to this deployment's `GROUP_MEMBER_EMAIL` goes to `groupMail.accept`, the same way —
 *    metadata only, the fetch later. Unset, nothing is archived.
 * 6. **Both destinations always run**, each on its own: one that throws doesn't keep the other from
 *    filing. Either throwing answers 500, so Resend redelivers; both accepts are idempotent on the
 *    email id, so the one that filed answers `duplicate` the second time.
 *
 * Logs carry event types, outcomes and drop classes: never an address, a name or a subject.
 */

import { addressedTo, inboundRoute } from '@skating/core';
import { internal } from '../_generated/api';
import type { ActionCtx } from '../_generated/server';
import { groupMemberAddress } from './groupMail';
import {
  type InboundEmailEvent,
  type ResendWebhookEvent,
  SvixWebhookError,
  verifyResendWebhook,
} from './resendWebhook';

const ok = () => new Response(null, { status: 200 });

export async function receiveResendInbound(ctx: ActionCtx, request: Request): Promise<Response> {
  let event: ResendWebhookEvent;
  try {
    event = await verifyResendWebhook(request);
  } catch (err) {
    const status = err instanceof SvixWebhookError ? err.status : 400;
    const why = err instanceof SvixWebhookError ? err.message : 'unreadable request';
    console.warn(`resend-inbound rejected (${status}): ${why}`);
    return new Response(null, { status });
  }
  if (event.type === 'ignored') {
    console.log(`resend-inbound: ignored (${event.why})`);
    return ok();
  }
  const supportOk = await settled('support', () => routeToSupport(ctx, event));
  const archiveOk = await settled('archive', () => routeToArchive(ctx, event));
  return supportOk && archiveOk ? ok() : new Response(null, { status: 500 });
}

/** One destination run on its own: `false` when it threw, logged by its class only. */
async function settled(name: string, route: () => Promise<void>): Promise<boolean> {
  try {
    await route();
    return true;
  } catch (err) {
    console.error(`resend-inbound: ${name} failed (${err instanceof Error ? err.name : 'error'})`);
    return false;
  }
}

/** Support's routing (D431), exactly as it was before the archive joined the route. */
async function routeToSupport(ctx: ActionCtx, event: InboundEmailEvent): Promise<void> {
  const support = process.env.SUPPORT_INBOUND_EMAIL?.trim();
  if (!support) {
    console.log('resend-inbound: not routed (SUPPORT_INBOUND_EMAIL is unset)');
    return;
  }
  const route = inboundRoute(event.recipients, support);
  if (route.kind === 'ignore') {
    console.log('resend-inbound: ignored (not addressed to support)');
    return;
  }
  const out = await ctx.runMutation(internal.supportInbound.accept, {
    emailId: event.emailId,
    from: event.from,
    messageId: event.messageId,
    token: route.token,
    strayTag: route.strayTag,
  });
  console.log(
    `resend-inbound: ${out.outcome}${out.outcome === 'dropped' ? ` (${out.dropWhy})` : ''}`,
  );
}

/**
 * **The group archive's routing** (B08 §9, D452): mail whose `received_for` (read on its own, so a
 * hundred `to` and `cc` values can't crowd it out), `to` or `cc` holds this deployment's
 * `GROUP_MEMBER_EMAIL` exactly (core's `addressedTo`, support's exactness: no tag, no
 * other address at the domain) goes to the archive's one mutation, with metadata only. Unset (or not
 * one address), nothing is archived and the log says so; mail not addressed to it is left alone, with
 * nothing stored and no line of its own. Independent of support's routing: an email to both is
 * filed by each.
 */
async function routeToArchive(ctx: ActionCtx, event: InboundEmailEvent): Promise<void> {
  const member = groupMemberAddress();
  if (member === null) {
    console.log('resend-inbound: not archived (GROUP_MEMBER_EMAIL is unset)');
    return;
  }
  if (!addressedTo([...event.receivedFor, ...event.recipients], member)) return;
  const outcome = await ctx.runMutation(internal.groupMail.accept, {
    emailId: event.emailId,
    from: event.from,
    recipients: event.recipients,
  });
  console.log(`resend-inbound: archive ${outcome}`);
}
