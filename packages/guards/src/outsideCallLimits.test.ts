/**
 * **Every public function that reaches an outside service, sends mail or stores a file says how it is
 * bounded** (B07-2). A public mutation, action, HTTP action or HTTP route whose walk — its own
 * helpers, and every function it schedules or runs through `internal.`/`api.` — reaches a `fetch(`,
 * a send through Resend or a stored file declares one of: the per-person limit it takes (checked:
 * the limiter is called with that action somewhere on the walk), staff-only (checked: it gates on a
 * capability), an older bound of its own (checked: the bound's token is on the walk), or a written
 * exemption. A new one with none fails here, naming the path to the sink.
 *
 * **What it can't see** (`limitReach.ts` has the detail): a call through a value it can't name (a
 * handler looked up from a table built at runtime, a reference held in a variable), a re-export or
 * `import * as`, and anything off the convex package (a script on a laptop, a client calling a
 * provider itself). It proves a path exists, not that the limit sits *before* the call on every
 * branch, nor that the bound is sufficient: those are the convex suite's tests and this file's
 * reasons. A reached sink on a branch that never runs still counts, which is why the cron registry
 * makes every Machinery "run now" reach everything: those are staff's.
 *
 * In `@skating/guards`: it reads the convex package's sources (D236).
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LIMIT_ACTIONS } from '@skating/core';
import { afterAll, describe, expect, test } from 'vitest';
import { buildGraph, type Rule, ruleProblems } from './limitReach';

const staff = { staff: 'console staff only' } satisfies Rule;

/** Keyed `file#name` (an HTTP route: `http.ts#METHOD /path`). */
const RULES: Readonly<Record<string, Rule>> = {
  // ── The per-person limits (core's `LIMITS`) ──────────────────────────────────────────────────
  'reports.ts#create': { limit: 'report' },
  'posts.ts#create': { limit: 'report' },
  'photos.ts#generateUploadUrl': { limit: 'photoUpload' },
  'contentFlags.ts#flag': { limit: 'flag' },
  'dataExport.ts#requestExport': { limit: 'dataExport' },
  'profiles.ts#setHome': { limit: 'baseChange' },
  'profiles.ts#setTravelBase': { limit: 'baseChange' },
  'geocode.ts#suggest': { limit: 'addressSuggest' },
  'weather.ts#getForecastForBody': { limit: 'weatherMiss' },
  'weather.ts#getWeatherSinceForBody': { limit: 'weatherMiss' },
  'weatherArchive.ts#getWeatherDaysForBody': { limit: 'weatherMiss' },
  'bounties.ts#create': { limit: 'weatherMiss' },
  'corpusRequests.ts#create': { limit: 'corpusRequest' },
  'googlePhotos.ts#begin': { limit: 'googlePhotosPick' },
  'googlePhotos.ts#photo': { limit: 'googlePhotosFetch' },
  'groupReply.ts#confirm': { limit: 'groupReplyConfirm' },
  'strava.ts#pushActivity': { limit: 'stravaPush' },

  // ── Bounds older than the limiter, kept ──────────────────────────────────────────────────────
  'support.ts#create': {
    bounded: 'Five new tickets an hour per person; the safety mail goes to staff, not out.',
    by: 'MAX_TICKETS_PER_WINDOW',
  },
  'groupShares.ts#share': {
    bounded: 'Three group shares a day per author, and 20 rows a day counting canceled ones.',
    by: 'GROUP_SHARE_ROWS_PER_DAY',
  },
  'consent.ts#acceptTerms': {
    bounded: 'One terms copy per account per terms version: an accepted version returns `repeat`.',
    by: 'live.termsVersion === TERMS.version',
  },
  'consent.ts#completeKnowBeforeYouGo': {
    bounded: 'Once per asking (the season), and Clerk is asked only when no address is held.',
    by: 'knowBeforeYouGoDue',
  },
  'googlePhotos.ts#status': {
    bounded:
      'Needs the caller’s live picker session (begin is limited; a session lasts an hour at most). ' +
      'Polling inside a session is the client’s pace, at Google’s per-project quota, not our bill.',
    by: 'callerSession',
  },
  'googlePhotos.ts#list': {
    bounded: 'Needs the caller’s live picker session; one listing of what was picked.',
    by: 'callerSession',
  },
  'googlePhotos.ts#complete': {
    bounded: 'Spends the caller’s own state, minted by begin (limited): one exchange per begin.',
    by: 'consumeOwnState',
  },
  'googlePhotos.ts#close': {
    bounded: 'Closes the caller’s own live picker session.',
    by: 'callerSession',
  },
  'http.ts#GET /strava/callback': {
    bounded:
      'Each token exchange spends a single-use OAuth state nonce minted for a signed-in flow.',
    by: 'consumeOAuthState',
  },

  // ── Written exemptions ───────────────────────────────────────────────────────────────────────
  'http.ts#POST /clerk-webhook': {
    exempt:
      'Signed Clerk events. Sign-in code mail (email.created) is never limited (D448), and the ' +
      'mirror sync reads Clerk only for the account the event names.',
  },
  'http.ts#POST /resend-inbound': {
    exempt:
      'Signed Resend events for mail people send us; the support inbox caps its own intake per ' +
      'sender, per ticket and per day (INBOUND_EMAILS_PER_SENDER_DAY and its siblings in lib/supportInbound.ts).',
  },
  'profiles.ts#clearTravelBase': {
    exempt: 'Clearing is never refused; it redraws drive times from the home, which was limited.',
  },
  'photos.ts#remove': {
    exempt: 'Re-encodes the person’s own photo that was limited on upload; one per photo.',
  },
  'reports.ts#update': {
    exempt: 'Withdraws the person’s own photos, each limited on upload; one rotation per photo.',
  },

  // ── Console staff (every capability is staff's, D217) ────────────────────────────────────────
  'accessPoints.ts#setPutInAccess': staff,
  'corpusRequests.ts#reresolve': staff,
  'inboxWrites.ts#restoreAndDismiss': staff,
  'inboxWrites.ts#takeDown': staff,
  'machineryHealth.ts#runNow': staff,
  'machineryImagery.ts#pollNow': staff,
  'machineryImagery.ts#retryFailed': staff,
  'machineryImagery.ts#startImagery': staff,
  'machineryImagery.ts#tryAgainNow': staff,
  'machineryNotifications.ts#sendTest': staff,
  'machineryRollovers.ts#dryRunStanding': staff,
  'machineryRollovers.ts#resumePass': staff,
  'machineryWeather.ts#repairGapsNow': staff,
  'machineryWeather.ts#runNow': staff,
  'machineryWrites.ts#markRunFailed': staff,
  'moderation.ts#banUser': staff,
  'moderation.ts#setModerationStatus': staff,
  'moderation.ts#suspendUser': staff,
  'moderation.ts#unbanUser': staff,
  'seasonWatch.ts#requestHistoryFill': staff,
  'seasonWatch.ts#saveSettings': staff,
  'support.ts#cancelReply': staff,
  'support.ts#deleteImage': staff,
  'support.ts#reply': staff,
  'supportErase.ts#erase': staff,
  'supportHold.ts#lift': staff,
  'undo.ts#run': staff,
};

test('every public function reaching an outside service, mail or a stored file is bounded', () => {
  expect(ruleProblems(buildGraph(), RULES)).toEqual([]);
});

test('every limit a rule names is one the settings block has', () => {
  const named = Object.values(RULES).flatMap((r) => ('limit' in r ? [r.limit] : []));
  for (const limit of named) expect(LIMIT_ACTIONS as readonly string[]).toContain(limit);
});

describe('the guard on a made-up package', () => {
  const root = mkdtempSync(join(tmpdir(), 'limit-reach-'));
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write(
    'lib/outside.ts',
    `export async function callOut() {\n  return fetch('https://example.com');\n}\n`,
  );
  write(
    'things.ts',
    [
      `import { callOut } from './lib/outside';`,
      `export const leaky = mutation({`,
      `  handler: async (ctx) => {`,
      `    await ctx.scheduler.runAfter(0, internal.later.send, {});`,
      `  },`,
      `});`,
      `export const limited = action({`,
      `  handler: async (ctx) => {`,
      `    await takeLimitInAction(ctx, 'comment');`,
      `    await callOut();`,
      `  },`,
      `});`,
      `export const quiet = query({ handler: async () => callOut() });`,
      // A sibling registered function named bare (its validator reused) is not a call.
      `export const reuses = mutation({ args: leaky, handler: async () => null });`,
      `export const staffOnly = action({`,
      `  handler: async (ctx) => {`,
      `    await requireCapability(ctx, 'machinery.run');`,
      `    await callOut();`,
      `  },`,
      `});`,
    ].join('\n'),
  );
  write(
    'later.ts',
    [
      `import { callOut } from './lib/outside';`,
      `export const send = internalAction({ handler: async () => callOut() });`,
      `http.route({ path: '/hook', method: 'POST', handler: httpAction(async () => callOut()) });`,
    ].join('\n'),
  );
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const nodes = buildGraph(root);
  const declared: Record<string, Rule> = {
    'things.ts#leaky': { limit: 'flag' },
    'things.ts#limited': { limit: 'comment' },
    'things.ts#staffOnly': { staff: 'console' },
    'later.ts#POST /hook': { exempt: 'signed' },
  };

  test('passes when each reaching function declares a bound it really has', () => {
    expect(ruleProblems(nodes, { ...declared, 'things.ts#leaky': { exempt: 'made up' } })).toEqual(
      [],
    );
  });

  test('fails a scheduled path to fetch with no limit, naming the path', () => {
    const { 'things.ts#leaky': _, ...rest } = declared;
    expect(ruleProblems(nodes, rest)).toEqual([
      'things.ts#leaky reaches outside (things.ts#leaky → later.ts#send → lib/outside.ts#callOut) ' +
        'and declares no limit: take one (LIMITS in packages/core/src/rateLimits.ts) or write its ' +
        'exemption in the guard.',
    ]);
  });

  test('fails a limit the walk never takes, a staff claim with no gate, a missing bound, a stale rule', () => {
    expect(
      ruleProblems(nodes, {
        ...declared,
        'things.ts#limited': { staff: 'says so' },
        'later.ts#POST /hook': { bounded: 'a nonce', by: 'consumeNonce' },
        'things.ts#quiet': { exempt: 'a query never counts' },
      }),
    ).toEqual([
      "later.ts#POST /hook's bound is 'consumeNonce', which its walk never reaches.",
      "things.ts#leaky is declared under the 'flag' limit, but nothing on its walk takes it.",
      'things.ts#limited is declared staff-only, but neither it nor its own file’s helpers gate on a capability.',
      'things.ts#quiet has a rule but no longer reaches a sink (or no longer exists): drop it.',
    ]);
  });
});
