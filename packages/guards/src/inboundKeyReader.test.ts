/**
 * **One module reads the inbound key** (B06). `RESEND_INBOUND_API_KEY`, set on the Convex
 * deployment, is a Resend key with All Access — Resend offers no narrower key that can read received
 * mail — so it can also send, delete domains and make more keys. The sending key stays sending-only,
 * and this key is fenced to the one module that fetches a received email:
 * `packages/convex/convex/lib/resendInbound.ts`. This test fails when:
 *
 * 1. **any other tracked file mentions the name** — code, JSON, YAML, `eas.json`, `vercel.json`,
 *    the workflows, an `.env*` example: every tracked file under `packages/`, `apps/`, `scripts/`,
 *    `exports/` (the design-export scripts kept in git) and `.github/`, and every file at the repo
 *    root. Out of scope: `plans/` and `docs/`, Markdown
 *    anywhere (prose names a variable without reading it), generated output (`_generated/`), binary
 *    assets and this file. One allowance: the module's own test,
 *    `packages/convex/convex/lib/resendInbound.test.ts`, may name it (to stub it), never read it;
 * 2. **the module reads it any way but `process.env.RESEND_INBOUND_API_KEY`**, once it exists: every
 *    mention of the name is that member read, the module touches `process.env` only as
 *    `process.env.NAME` (no bracket access, no destructuring, no spread, no passing the object on),
 *    and no `export` line carries the read (the value is never re-exported);
 * 3. **any file reads it through a computed name this scan can see**, allowed module included:
 *    `process.env['…']` (any quote), or a *piece* of the name — any run of capitals, digits and
 *    underscores, quoted or not, inside a string, a template literal or code, that holds `INBOUND`
 *    and is either a proper part of the name (`'RESEND_INBOUND' + '_API_KEY'`, `` `${p}INBOUND_` ``)
 *    or holds `INBOUND_API_KEY` without being exactly the name (`'RESEND_' + 'INBOUND_API_KEY'`,
 *    `` `${'RESEND'}_INBOUND_API_KEY` ``).
 *
 * It is a lint, not a proof, in the spirit of `turboCache.test.ts`. It cannot see a name split so
 * that no piece holds `INBOUND` whole (`'RESEND_INB' + 'OUND_API_KEY'`), or built any other way (from
 * a variable, a `join`, a character code, lowercase pieces upper-cased), a value read through
 * `Object.entries(process.env)` in some other module that never names it, the allowed module
 * assigning the value to a local and then exporting, returning, logging or storing that local, or a
 * file nobody has `git add`ed yet in a checkout other than this one (it reads `git ls-files`, with
 * untracked files that are not ignored). It is here to catch the honest mistake — a second module
 * reaching for the key because it was there — not a determined one. A floor on the files scanned
 * keeps it from passing having looked at nothing.
 *
 * In `@skating/guards`: it reads every package's files, which no cached task could hash (D236).
 */

import { execSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const REPO = resolve(__dirname, '../../..');
const NAME = 'RESEND_INBOUND_API_KEY';
/** The one module that may read the key. */
const READER = 'packages/convex/convex/lib/resendInbound.ts';
/** Its own test, which may name the key (to stub it), not read it. */
const READER_TEST = 'packages/convex/convex/lib/resendInbound.test.ts';
const SELF = 'packages/guards/src/inboundKeyReader.test.ts';

/** Where a reader could hide: the packages, the apps, the pipelines, CI, and the root's config. */
const IN_SCOPE = /^(?:packages|apps|scripts|exports|\.github)\/|^[^/]+$/;
/** Prose, generated output and binary assets: nothing in them reads a variable. */
const OUT_OF_SCOPE =
  /\.(?:md|mdx|png|jpe?g|gif|webp|ico|svg|pmtiles|ttf|otf|woff2?|pdf|zip|gz|snap)$|(?:^|\/)_generated\//i;

/** Every file in scope: tracked, or new and not ignored; on disk. */
function files(): string[] {
  return execSync('git ls-files --cached --others --exclude-standard', {
    cwd: REPO,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)
    .filter((f) => IN_SCOPE.test(f) && !OUT_OF_SCOPE.test(f) && f !== SELF)
    .filter((f) => existsSync(resolve(REPO, f)) && statSync(resolve(REPO, f)).isFile());
}

const read = (f: string) => readFileSync(resolve(REPO, f), 'utf8');

/** A computed read: `process.env['NAME']`, any quote, any spacing. */
const BRACKET = new RegExp(String.raw`process\.env\s*\[\s*['"\x60]${NAME}['"\x60]\s*\]`);
/** A run of capitals, digits and underscores holding `INBOUND`: where a piece of the name would sit. */
const TOKEN = /[A-Z0-9_]*INBOUND[A-Z0-9_]*/g;

/**
 * The pieces of the name a name built by concatenation or a template would carry: a proper part of
 * it that holds `INBOUND`, or anything else holding `INBOUND_API_KEY`. The name itself is not one.
 */
function fragments(text: string): string[] {
  return [...text.matchAll(TOKEN)]
    .map((m) => m[0])
    .filter(
      (piece) => piece !== NAME && (NAME.includes(piece) || piece.includes('INBOUND_API_KEY')),
    );
}

describe('the inbound key has one reader', () => {
  const scanned = files();

  test('the scan looked at the repo', () => {
    expect(scanned.length, '`git ls-files` returned nothing usable').toBeGreaterThan(1_000);
    for (const f of [
      'apps/mobile/eas.json',
      'apps/web/vercel.json',
      '.github/workflows/ci.yml',
      'apps/web/.env.example',
      'package.json',
      'packages/convex/convex/support.ts',
      'exports/weather-timeline/fetch-archive.ts',
    ]) {
      expect(scanned, `${f} is not scanned`).toContain(f);
    }
  });

  test('no file but the reader mentions the name', () => {
    const mentions = scanned.filter(
      (f) => f !== READER && f !== READER_TEST && read(f).includes(NAME),
    );
    expect(
      mentions,
      `only ${READER} may read ${NAME} (an All Access Resend key). Call that module instead`,
    ).toEqual([]);
  });

  test('the reader’s own test names it, never reads it', () => {
    if (!existsSync(resolve(REPO, READER_TEST))) return;
    expect(read(READER_TEST)).not.toMatch(new RegExp(String.raw`process\.env\.${NAME}\b`));
  });

  test('no file reads it through a computed name', () => {
    const computed = scanned.filter((f) => {
      const text = read(f);
      return BRACKET.test(text) || fragments(text).length > 0;
    });
    expect(computed, `${NAME} is read as process.env.${NAME}, by ${READER} alone`).toEqual([]);
  });

  test('the reader reads it as process.env.NAME and nothing else', () => {
    if (!existsSync(resolve(REPO, READER))) return;
    const text = read(READER);
    // Every mention of the name is the member read.
    const mentions = text.split(NAME).length - 1;
    const memberReads = text.split(`process.env.${NAME}`).length - 1;
    expect(memberReads, `${READER} must mention ${NAME} only as process.env.${NAME}`).toBe(
      mentions,
    );
    // `process.env` is only ever followed by `.NAME`: no `[`, no destructuring, no spread, no
    // passing the whole object on.
    const otherUses = [...text.matchAll(/process\.env(?!\.[A-Z_][A-Z0-9_]*\b)/g)].length;
    expect(otherUses, `${READER} must touch process.env only as process.env.NAME`).toBe(0);
    // The value is never re-exported on the line that reads it.
    const exported = text
      .split('\n')
      .filter((line) => /^\s*export\b/.test(line) && line.includes(`process.env.${NAME}`));
    expect(exported, `${READER} must not export ${NAME}'s value`).toEqual([]);
  });
});

describe('the checks bite', () => {
  test('a computed read and a quoted fragment are seen; the member read and other names are not', () => {
    expect(BRACKET.test(`process.env['${NAME}']`)).toBe(true);
    expect(BRACKET.test(`process.env[ "${NAME}" ]`)).toBe(true);
    expect(BRACKET.test(`process.env.${NAME}`)).toBe(false);
    expect(fragments(`process.env['RESEND_INBOUND' + '_API_KEY']`)).toEqual(['RESEND_INBOUND']);
    expect(fragments(`const k = "RESEND_INBOUND_API_";`)).toEqual(['RESEND_INBOUND_API_']);
    // A split after the prefix, a template's tail, a piece in the middle, a longer name.
    expect(fragments(`process.env['RESEND_' + 'INBOUND_API_KEY']`)).toEqual(['INBOUND_API_KEY']);
    expect(fragments(`process.env[\`\${'RESEND'}_INBOUND_API_KEY\`]`)).toEqual([
      '_INBOUND_API_KEY',
    ]);
    expect(fragments(`['RESEND', 'INBOUND', 'API', 'KEY'].join('_')`)).toEqual(['INBOUND']);
    expect(fragments(`'X_RESEND_INBOUND_API_KEY'`)).toEqual(['X_RESEND_INBOUND_API_KEY']);
    // Other names, and the name itself, are not pieces.
    expect(fragments(`'RESEND_INBOUND_WEBHOOK'`)).toEqual([]);
    expect(fragments(`'${NAME}'`)).toEqual([]);
    expect(fragments(`process.env.${NAME}`)).toEqual([]);
    // What it cannot see, as the header says.
    expect(fragments(`'RESEND_INB' + 'OUND_API_KEY'`)).toEqual([]);
  });

  test('scope: Markdown, plans, generated output and binaries are out; config and code are in', () => {
    const scoped = (f: string) => IN_SCOPE.test(f) && !OUT_OF_SCOPE.test(f);
    expect(scoped('plans/05-accounts-and-credentials.md')).toBe(false);
    expect(scoped('docs/anything.ts')).toBe(false);
    expect(scoped('packages/convex/README.md')).toBe(false);
    expect(scoped('packages/convex/convex/_generated/api.d.ts')).toBe(false);
    expect(scoped('apps/mobile/assets/icon.png')).toBe(false);
    expect(scoped('apps/mobile/eas.json')).toBe(true);
    expect(scoped('scripts/etl/.env.example')).toBe(true);
    expect(scoped('exports/weather-timeline/fetch-archive.ts')).toBe(true);
    expect(scoped('exports/mascoma/build_imagery.py')).toBe(true);
    expect(scoped('.github/workflows/ci.yml')).toBe(true);
    expect(scoped('turbo.json')).toBe(true);
  });
});
