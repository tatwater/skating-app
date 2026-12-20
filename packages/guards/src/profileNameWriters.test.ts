/**
 * **A profile's name is written only through `lib/profileName`'s helpers** (D476). A living profile
 * holds its name three ways (the given name, the family name, and `displayName`, the two joined), and
 * the schema can't promise they agree or that a new profile has both parts: the two fields stay
 * optional for good, since a tombstone holds neither and a one-word legacy name holds only a given
 * name. The promise comes from the writers, so the writers are inventoried here by `file:function`,
 * and each writes the name through one helper: `profileNameFields` (a name core's `storedName`
 * made), `deletedNameFields` (a deletion's "Deleted skater", with neither part), or
 * `legacyNameParts` (the backfill's parts for a name from before the two fields).
 *
 * **How a writer is found:** a top-level declaration in the convex sources that calls a database
 * write (`ctx.db.patch(`, `insert(`, `replace(`) and names `displayName`, `givenName` or
 * `familyName` as a property (`displayName:` in any spelling of the key but a validator, a
 * shorthand `{ displayName }`, or `.displayName =`), or that calls one of the three helpers. A part
 * named inside core's `storedName({ … })` is the name being made, not written, and doesn't count.
 * The declarations that name one of them for something else (a view's `displayName`, a seed's list)
 * are listed apart with what they write instead, so a new one is a decision, not a pass.
 *
 * A write through a `db` held apart from `ctx` counts as one, and so does a function that takes one of
 * the three as an argument (`givenName: v.string()`) and writes anything, since it may pass the
 * argument on through a spread.
 *
 * **What it can't see:** a write whose object arrives built elsewhere under another name (a
 * `replace` that copies every field it finds, a helper in another declaration that builds the patch,
 * an argument validator declared apart from the function that takes it), a key computed from a
 * constant (`[NAME_KEY]: x`), or a writer outside `convex/`. The convex suites run
 * every writer listed here (`consent`, `accountDeletion`, `profileNameBackfill`, `inboxSeed`).
 */

import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';

import { CONVEX, DECLARATION, sources, uncommented } from './sourceScan';

/** The writers of a profile's name, and what each writes. */
const PROFILE_NAME_WRITERS: Record<string, string> = {
  'consent.ts:acceptTerms':
    'the acceptance: a new profile’s name, or a re-introduced row’s (`profileNameFields`)',
  'accountDeletion.ts:requestDeletion':
    'the deletion request scrubs it to "Deleted skater" (`deletedNameFields`)',
  'accountDeletion.ts:writeTombstone': 'the tombstone scrubs it again (`deletedNameFields`)',
  'profileNameBackfill.ts:backfill':
    'a legacy profile’s parts, cut from its display name (`legacyNameParts`)',
  'profileNameChange.ts:applyNameChange':
    'staff changing a name on the person’s request to support (`profileNameFields`)',
  'inboxSeed.ts:ensurePeople': 'the dev seed’s people (`profileNameFields`)',
  'limits.testing.ts:profileFor': 'a test profile (`profileNameFields`)',
};

/** Declarations that name one of the three for something other than a profile's name, and which. */
const OTHER_NAME: Record<string, string> = {
  'hazards.ts:refileToFootprintBody':
    'a pin’s person as the fold reads it (`{ userId, displayName }`), never written to a row',
  'inboxSeed.ts:ensureActivity': 'the seed’s list of people it made, returned, never written',
  'lib/groupShares.ts:cancelShare':
    'a share’s cancel stamp; the `displayName` it spans is the claim type declared after it',
  'lib/groupShares.ts:claimShare':
    'a share’s claim stamp; its answer carries the author’s name for the send, never written',
  'profileNameBackfill.ts:rowState':
    'the check after the backfill: asks `legacyNameParts` what a row would get, to count it, never writes',
};

/** The helpers, whose own file is where the three are spelled out. */
const HELPERS = ['profileNameFields', 'deletedNameFields', 'legacyNameParts'];
const HELPER_CALL = new RegExp(`\\b(?:${HELPERS.join('|')})\\(`);

/** A database write, on `ctx.db` or on a `db` passed or destructured on its own. */
const DB_WRITE = /\bdb\.(?:patch|insert|replace)\(/;
const FIELD = '(?:displayName|givenName|familyName)';
const QUOTED = `(?:'${FIELD}'|"${FIELD}"|\`${FIELD}\`)`;
/**
 * One of the three taken as an argument (`givenName: v.string()`, `v.optional(v.string())`): a
 * function that takes a name and writes may write it through a spread the key matcher can't see.
 */
const NAME_VALIDATOR = new RegExp(
  `(?<![\\w$.'"\`])${FIELD}\\s*:\\s*v\\.(?:string\\(\\)|optional\\(\\s*v\\.string\\(\\)\\s*\\))`,
);
/**
 * One of the three written: as a key in any spelling (bare, quoted, computed) but a validator, as a
 * shorthand `{ givenName }`, or assigned (`.givenName =`, `['givenName'] =`).
 */
const NAME_WRITE = new RegExp(
  [
    `(?:(?<![\\w$.'"\`])${FIELD}|(?<=[{,]\\s*)${QUOTED}|\\[\\s*${QUOTED}\\s*\\])\\s*:(?!\\s*v\\.)`,
    `[{,]\\s*${FIELD}\\s*[,}]`,
    `(?:\\.${FIELD}|\\[\\s*${QUOTED}\\s*\\])\\s*=(?!=)`,
  ].join('|'),
);
/** Core's `storedName({ … })`: the parts named there are the name being made. */
const STORED_NAME_ARGS = /\bstoredName\(\{[^}]*\}\)/g;

/** A declaration's text with core's `storedName({ … })` arguments blanked. */
function written(body: string): string {
  return body.replace(STORED_NAME_ARGS, (m) => ' '.repeat(m.length));
}

/** Every top-level declaration of the convex sources (but the schema), by `file:function`. */
function declarations(): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of sources(CONVEX)) {
    const file = relative(CONVEX, path);
    if (file === 'schema.ts') continue;
    const text = uncommented(readFileSync(path, 'utf8'));
    const starts = [...text.matchAll(DECLARATION)].map((m) => ({ at: m.index ?? 0, name: m[1] }));
    starts.forEach((s, i) => {
      out.set(`${file}:${s.name}`, text.slice(s.at, starts[i + 1]?.at ?? text.length));
    });
  }
  return out;
}

/** Every declaration outside the helpers' file that may write a name, with its text. */
function nameWriters(): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, body] of declarations()) {
    if (key.startsWith('lib/profileName.ts:')) continue;
    const named = NAME_WRITE.test(written(body)) || NAME_VALIDATOR.test(body);
    if (HELPER_CALL.test(body) || (DB_WRITE.test(body) && named)) {
      out.set(key, body);
    }
  }
  return out;
}

test('every declaration that may write a name is listed, as a profile name writer or not', () => {
  const found = nameWriters();
  const unlisted = [...found.keys()].filter(
    (key) => !(key in PROFILE_NAME_WRITERS) && !(key in OTHER_NAME),
  );
  expect(
    unlisted,
    'a new writer of a name: if it is a profile’s, write it through `lib/profileName` and list it; else say what it writes',
  ).toEqual([]);
  // And none listed is stale.
  expect([...found.keys()].sort()).toEqual(
    [...Object.keys(PROFILE_NAME_WRITERS), ...Object.keys(OTHER_NAME)].sort(),
  );
});

test('every writer of a profile’s name writes it through a helper, and spells out none of the three', () => {
  const found = nameWriters();
  const holes: string[] = [];
  for (const key of Object.keys(PROFILE_NAME_WRITERS)) {
    const body = found.get(key) ?? '';
    if (!HELPER_CALL.test(body)) holes.push(`${key}: no helper`);
    const bare = written(body).match(NAME_WRITE);
    if (bare) holes.push(`${key}: ${bare[0].trim()}`);
  }
  expect(holes, 'a profile’s name written by hand, beside or instead of `lib/profileName`').toEqual(
    [],
  );
});

test('the helpers write the three from a name core made, and a deletion clears both parts', () => {
  const helper = readFileSync(join(CONVEX, 'lib/profileName.ts'), 'utf8');
  expect(helper).toMatch(
    /return \{ displayName: name\.displayName, givenName: name\.givenName, familyName: name\.familyName \};/,
  );
  expect(helper).toMatch(
    /return \{ displayName: DELETED_DISPLAY_NAME, givenName: undefined, familyName: undefined \};/,
  );
  // The two parts stay optional for good (D476): no narrow is owed.
  const schema = readFileSync(join(CONVEX, 'schema.ts'), 'utf8');
  expect(schema).toMatch(/\bgivenName: v\.optional\(v\.string\(\)\)/);
  expect(schema).toMatch(/\bfamilyName: v\.optional\(v\.string\(\)\)/);
});

test('the matchers see a name however it is spelled, and nothing that only looks like one', () => {
  const writes = (src: string) => NAME_WRITE.test(written(uncommented(src)));
  for (const src of [
    '{ displayName: x }',
    "{ 'givenName': x }",
    '{ "familyName": x }',
    "{ a: 1, 'displayName' : x }",
    "{ ['givenName']: x }",
    '{ [`familyName`]: x }',
    '{ givenName }',
    '{ a, familyName, b }',
    'p.displayName = x',
    "p['givenName'] = x",
  ]) {
    expect(writes(src), src).toBe(true);
  }
  for (const src of [
    '{ displayName: v.string() }',
    "{ 'givenName': v.optional(v.string()) }",
    '// displayName: x',
    '/* givenName: x */',
    '{ staffDisplayName: x }',
    'p.displayName === x',
    'storedName({ givenName: subject, familyName: x })',
  ]) {
    expect(writes(src), src).toBe(false);
  }
  const db = (src: string) => DB_WRITE.test(uncommented(src));
  expect(db('await ctx.db.patch(id, p)')).toBe(true);
  expect(db('const { db } = ctx; await db.insert("profiles", p)')).toBe(true);
  expect(db('await ctx.db.get(id)')).toBe(false);
  const takes = (src: string) => NAME_VALIDATOR.test(uncommented(src));
  expect(takes('args: { givenName: v.string() }')).toBe(true);
  expect(takes('args: { displayName: v.optional(v.string()) }')).toBe(true);
  expect(takes('args: { familyName : v.optional( v.string() ) }')).toBe(true);
  expect(takes('args: { staffDisplayName: v.string() }')).toBe(false);
  expect(takes('args: { givenName: v.number() }')).toBe(false);
  expect(HELPER_CALL.test('...profileNameFields(name)')).toBe(true);
  expect(HELPER_CALL.test('profileNameFieldsOf(name)')).toBe(false);
});
