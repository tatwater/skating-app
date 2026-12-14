/**
 * **Every writer of `profiles.email` writes `profiles.emailKey` with it** (B06, D430). The key is the
 * address in `emailKeyOf` form, which an emailed ticket's sender is matched against regardless of
 * case; a writer that set the address and forgot the key would leave an account unmatchable (or, on
 * a scrub, matchable by an address it no longer holds). So the writers are inventoried here by
 * `file:function`, and each must write the pair — through `lib/profileEmail.profileEmailFields`, or,
 * for a scrub, `emailKey: undefined` beside `email: undefined`.
 *
 * **How a writer is found:** a top-level declaration in the convex sources that calls a database
 * write (`ctx.db.patch(`, `insert(`, `replace(`) and names an `email` property (`email:`, a shorthand
 * `{ email }`, or `.email =`) — or that calls `profileEmailFields(`. Most such declarations write
 * some other table's `email` (a consent record's identity, the channel switch `channelPrefs.email`),
 * and are listed below with what they write instead, so a new one is a decision, not a pass.
 *
 * **The deletion's copy of the key** (`profiles.deletionEmailKey`, B06): the request scrubs the
 * address and keeps its key for the account erase alone, through `deletionRequestEmailFields`. Every
 * declaration that names it is listed here too, so a new reader (a match, a notice, a hint) is a
 * decision, not a pass.
 *
 * **What it can't see:** a write whose object arrives built elsewhere under another name (the
 * Phase 03 canonicalizing `replace` in `profiles.backfillNotificationPrefs` copies every schema
 * field it finds, the key with its address). `convex/profileEmailKey.test.ts` runs every writer
 * listed here, and the property that the two fields never disagree.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const CONVEX = resolve(__dirname, '../../convex/convex');

/** The writers of `profiles.email`, and what each does with it. */
const PROFILE_EMAIL_WRITERS: Record<string, string> = {
  'consent.ts:acceptTerms':
    'onboarding mirrors the token’s address (insert, or a re-introduced row)',
  'profiles.ts:applyClerkMirrorsTo':
    'the Clerk mirror, for `syncFromClerk` (the token) and `applyClerkMirrors` (the webhook)',
  'notificationDelivery.ts:cacheEmail': 'caches an address looked up from Clerk, once',
  'accountDeletion.ts:requestDeletion':
    'scrubs the address at the deletion request, keeping its key for the erase (`deletionRequestEmailFields`)',
  'accountDeletion.ts:writeTombstone': 'scrubs it again on the tombstone',
};

/** Declarations that write some other `email`, and which. */
const OTHER_EMAIL: Record<string, string> = {
  'consent.ts:completeKnowBeforeYouGo': 'a consent record’s attested identity',
  'consent.ts:setCopyOutcome': 'a consent record’s attested identity',
  'consent.ts:setRecordEmail': 'a consent record’s attested identity',
  'imageryIngest.ts:recordSeasonOpen':
    'a season-watch email queued (its `email` is the message kind)',
  'lib/supportInbound.ts:openTicket': 'an emailed ticket and its opening message (`fromEmail`)',
  'lib/supportInbound.ts:joinTicket':
    'an answer joining its ticket (`fromEmail`); its `email` is the fetched email, passed on',
  'lib/supportInbound.ts:settle':
    'the ledger row’s outcome and message id; its `email` is the fetched email, read',
  'profiles.ts:setChannelPrefs': 'the email channel switch, `channelPrefs.email`',
  'profiles.ts:unsubscribeEmailBySecret': 'the email channel switch, `channelPrefs.email`',
  'support.ts:claimReply': 'a staff reply’s send state and where it may go (`recipientEmail`)',
};

/**
 * Every declaration that names `profiles.deletionEmailKey`, and why: written by the request, cleared by
 * a cancel and the tombstone, **read by the account erase alone**, and left out of what is served.
 */
const DELETION_KEY: Record<string, string> = {
  'lib/profileEmail.ts:deletionRequestEmailFields': 'derives it, beside the scrub of the pair',
  'accountDeletion.ts:requestDeletion': 'writes it, in the request’s own patch',
  'accountDeletion.ts:cancelDeletion': 'clears it',
  'accountDeletion.ts:writeTombstone': 'clears it',
  'accountDeletion.ts:accountAddresses': 'reads it: the erase’s addresses, its one reader',
  'dataExport.ts:collect': 'leaves it out of the bundle',
  'profiles.ts:current': 'leaves it out of the profile a client is served',
};
const CLEARS_IT = ['accountDeletion.ts:cancelDeletion', 'accountDeletion.ts:writeTombstone'];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '_generated' ? [] : sources(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

/** The source with comments and string contents blanked, offsets kept. */
function code(source: string): string {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g,
    (m, quote: string | undefined) =>
      quote ? `${quote}${' '.repeat(m.length - 2)}${quote}` : m.replace(/[^\n]/g, ' '),
  );
}

const DECLARATION = /^(?:export )?(?:const|async function|function) (\w+)/gm;
const DB_WRITE = /\bctx\.db\.(?:patch|insert|replace)\(/;
/** An `email` property written: `email:` (not a validator), `{ email }`, or `.email =`. */
const EMAIL_WRITE = /(?<![\w$.])email\s*:(?!\s*v\.)|[{,]\s*email\s*[,}]|\.email\s*=(?!=)/;
const HELPER = /\b(?:profileEmailFields|deletionRequestEmailFields)\(/;
/** The pair written: through a helper, or the key itself beside the address. */
const WRITES_THE_KEY = /\b(?:profileEmailFields|deletionRequestEmailFields)\(|(?<![\w$.])emailKey\s*:/;

/** Every top-level declaration of the convex sources (but the schema), by `file:function`. */
function declarations(): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    if (file === 'schema.ts') continue;
    const text = code(readFileSync(path, 'utf8'));
    const starts = [...text.matchAll(DECLARATION)].map((m) => ({ at: m.index ?? 0, name: m[1] }));
    starts.forEach((s, i) => {
      out.set(`${file}:${s.name}`, text.slice(s.at, starts[i + 1]?.at ?? text.length));
    });
  }
  return out;
}

/** Every top-level declaration that may write an `email`, by `file:function`, with its text. */
function emailWriters(): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, body] of declarations()) {
    if (key.startsWith('lib/profileEmail.ts:')) continue;
    if (HELPER.test(body) || (DB_WRITE.test(body) && EMAIL_WRITE.test(body))) out.set(key, body);
  }
  return out;
}

test('every declaration that may write an email is listed, as a profile writer or not', () => {
  const found = emailWriters();
  const unlisted = [...found.keys()].filter(
    (key) => !(key in PROFILE_EMAIL_WRITERS) && !(key in OTHER_EMAIL),
  );
  expect(
    unlisted,
    'a new writer of an `email`: if it is `profiles.email`, write it with `profileEmailFields` and list it; else say what it writes',
  ).toEqual([]);
  // And none listed is stale.
  expect([...found.keys()].sort()).toEqual(
    [...Object.keys(PROFILE_EMAIL_WRITERS), ...Object.keys(OTHER_EMAIL)].sort(),
  );
});

test('every writer of profiles.email writes its key in the same patch', () => {
  const found = emailWriters();
  const holes = Object.keys(PROFILE_EMAIL_WRITERS).filter(
    (key) => !WRITES_THE_KEY.test(found.get(key) ?? ''),
  );
  expect(holes, 'writes `profiles.email` without `emailKey`').toEqual([]);
});

test('the helper writes the pair, and only it derives a stored key', () => {
  const helper = readFileSync(join(CONVEX, 'lib/profileEmail.ts'), 'utf8');
  expect(helper).toMatch(/return \{ email, emailKey: profileEmailKeyOf\(email\) \};/);
  const holes: string[] = [];
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    if (file === 'lib/profileEmail.ts' || file === 'supportAccountBackfill.ts') continue;
    const text = code(readFileSync(path, 'utf8'));
    // A key written as a value rather than cleared — `emailKey` or the deletion's copy of it, set to
    // something other than `undefined` — or a discarded binding in a destructure (`emailKey:
    // _emailKey`, the export leaving it out), which writes nothing.
    for (const m of text.matchAll(
      /(?<![\w$.])(deletionEmailKey|emailKey)\s*:(?!\s*(?:undefined\b|v\.|_\w*\s*[,}]))\s*([^,}\n]+)/g,
    )) {
      holes.push(`${file}: ${m[1]}: ${m[2]?.trim()}`);
    }
  }
  expect(holes, 'a key derived outside `lib/profileEmail`').toEqual([]);
});

test('the deletion’s copy of the key is written by the request, cleared, and read by the erase alone', () => {
  const named = [...declarations()]
    .filter(([, body]) => /\bdeletionEmailKey\b|\bdeletionRequestEmailFields\(/.test(body))
    .map(([key]) => key);
  expect(
    named.sort(),
    'a new reader or writer of `deletionEmailKey`: it is for the account erase alone',
  ).toEqual(Object.keys(DELETION_KEY).sort());
  const found = declarations();
  for (const key of CLEARS_IT) {
    expect(found.get(key), key).toMatch(/(?<![\w$.])deletionEmailKey\s*:\s*undefined\b/);
  }
  // Never matched on: no index names it (read raw: an index's fields are strings).
  const schema = readFileSync(join(CONVEX, 'schema.ts'), 'utf8');
  expect(schema).toMatch(/\bdeletionEmailKey: v\.optional\(v\.string\(\)\)/);
  expect(schema).not.toMatch(/\.index\([^)]*deletionEmailKey/);
});
