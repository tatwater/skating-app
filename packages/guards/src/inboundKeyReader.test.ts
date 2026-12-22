/**
 * **One module reads the inbound key** (B06). `RESEND_INBOUND_API_KEY`, set on the Convex
 * deployment, is a Resend key with All Access — Resend offers no narrower key that can read received
 * mail — so it can also send, delete domains and make more keys. The sending key stays sending-only,
 * and this key is fenced to the one module that fetches a received email:
 * `packages/convex/convex/lib/resendInbound.ts`. Its callers import its fetches and never name the
 * key: support's inbound ingest (`supportInbound.ts`, `lib/supportInbound.ts`), the group
 * archive's ingest (`groupMail.ts`, B08-3a, which calls `fetchReceivedEmail` like support's) and,
 * since the lane-neutral pass, the image keep run in Convex's Node.js runtime (`emailImagesKeep.ts`,
 * a `"use node"` file) — all in the scan below, so a Node file that reads the variable itself fails
 * here like any other. This test fails when:
 *
 * 1. **any other tracked file mentions the name** — code, JSON, YAML, `eas.json`, `vercel.json`,
 *    the workflows, an `.env*` example: every tracked file under `packages/`, `apps/`, `scripts/`,
 *    `exports/` (the design-export scripts kept in git) and `.github/`, and every file at the repo
 *    root. Out of scope: `plans/` and `docs/`, Markdown
 *    anywhere (prose names a variable without reading it), generated output (`_generated/`), binary
 *    assets and this file. Two allowances, each of which may name it and never read it: the module's
 *    own test, `packages/convex/convex/lib/resendInbound.test.ts` (to stub it), and the preflight's
 *    list of deployment variables, `scripts/deployment-data/src/variables.ts` (B07-1: it checks the
 *    name is set on a deployment, by name, and never touches `process.env`);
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
 * 4. **the reader grows a door** (B06-6): it exports exactly the functions and types listed below —
 *    fetching a received email, how that email's headers are shaped (names and types, never a value),
 *    and one of its attachments, by ids, and nothing that sends, lists or takes a URL or a path; its code names one API URL (the receiving base) and one download host;
 *    `Authorization` is written once, in the try that talks to the API; and it calls `fetch` twice —
 *    that try, and the attachment's download, which sends no header at all.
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
/** The preflight's list of variable names (B07-1), which names it and reads no variable at all. */
const NAME_LIST = 'scripts/deployment-data/src/variables.ts';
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
      // The Node.js runtime's one file, which fetches attachments through the reader.
      'packages/convex/convex/emailImagesKeep.ts',
      'exports/weather-timeline/fetch-archive.ts',
    ]) {
      expect(scanned, `${f} is not scanned`).toContain(f);
    }
  });

  test('no file but the reader mentions the name', () => {
    const mentions = scanned.filter(
      (f) => f !== READER && f !== READER_TEST && f !== NAME_LIST && read(f).includes(NAME),
    );
    expect(
      mentions,
      `only ${READER} may read ${NAME} (an All Access Resend key). Call that module instead`,
    ).toEqual([]);
  });

  test('the preflight’s name list names it and reads no variable, nor does any file that imports it', () => {
    if (!existsSync(resolve(REPO, NAME_LIST))) return;
    expect(read(NAME_LIST)).not.toContain('process.env');
    expect(read(NAME_LIST)).not.toMatch(/\benv\s*[.[]/);
    // The list's names are data: a file that imports them could read any of them by a computed name.
    const importers = scanned.filter((f) =>
      /from\s+['"](?:@skating\/deployment-data\/variables|\.\/variables)['"]/.test(read(f)),
    );
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.filter((f) => /process\.env\s*\[|\benv\s*\[/.test(read(f)))).toEqual([]);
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

/** What the reader may export: functions by ids, and their types. Anything new is a reviewed choice. */
const READER_EXPORTS = [
  'function dmarcOf',
  'function parseReceivedEmail',
  'async function fetchReceivedEmail',
  'async function fetchHeaderShapes',
  'async function fetchImageAttachment',
  'type DmarcResult',
  'type ReceivedEmail',
  'type ReceivedFetchError',
  'type ReceivedFetch',
  'type HeaderShape',
  'type HeaderShapesFetch',
  'type Sleep',
  'type AttachmentFetchError',
  'type AttachmentFetch',
];

/** A source with its block comments and whole-line `//` comments gone: the code and its strings. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/**
 * A top-level function in `text`, from its name to the brace that closes its body. The body opens on
 * the first line ending in `{` once the parameters' parentheses have closed (a return type may hold
 * braces of its own).
 */
function functionBody(text: string, name: string): string {
  const start = text.search(new RegExp(String.raw`\bfunction ${name}\b`));
  if (start < 0) return '';
  let parens = 0;
  let open = -1;
  for (let i = start; i < text.length && open < 0; i++) {
    const c = text[i];
    if (c === '(') parens++;
    else if (c === ')') parens--;
    else if (c === '{' && parens === 0 && text[i + 1] === '\n') open = i;
  }
  let depth = 0;
  for (let i = open; open >= 0 && i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  return '';
}

describe('the reader has no other door', () => {
  const text = existsSync(resolve(REPO, READER)) ? code(read(READER)) : '';

  test('it exports exactly the fetches by id and their types', () => {
    const exported = [...text.matchAll(/^export\s+((?:async\s+)?function\s+\w+|type\s+\w+)/gm)].map(
      (m) => (m[1] ?? '').replace(/\s+/g, ' '),
    );
    expect(exported.sort()).toEqual([...READER_EXPORTS].sort());
    // Nothing else leaves: no `export {`, no `export const`, no default.
    expect(text).not.toMatch(/^export\s+(?:\{|const|let|default|\*)/m);
  });

  test('no exported fetch takes a URL or a path', () => {
    for (const name of ['fetchReceivedEmail', 'fetchHeaderShapes', 'fetchImageAttachment']) {
      const head = functionBody(text, name).split('{')[0] ?? '';
      expect(head, name).not.toBe('');
      expect(head, name).not.toMatch(/\b(?:url|path|href|host|endpoint)\b/i);
    }
  });

  test('its code names one API base and one download host', () => {
    const urls = [...text.matchAll(/[a-z]+:\/\/[^'"`\s]*/g)].map((m) => m[0]);
    expect(urls).toEqual(['https://api.resend.com/emails/receiving/']);
    const hosts = [...text.matchAll(/'([a-z0-9-]+(?:\.[a-z0-9-]+)+)'/g)].map((m) => m[1]);
    expect(hosts).toEqual(['cdn.resend.app']);
  });

  test('nothing a deployment sets can move the pin: one variable read, and the pin is constant', () => {
    // The key is the only thing read from the environment, so no variable (a test's or a
    // deployment's) can point the fetch or the download anywhere else; the base and the host are
    // module constants, never reassigned and never exported (above).
    const reads = [...text.matchAll(/process\.env\.([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1]);
    expect(reads).toEqual([NAME]);
    expect(text).not.toMatch(/\b(?:globalThis|process\.argv|Deno\.env|import\.meta\.env)\b/);
    expect(text).toMatch(/^const RECEIVING = 'https:\/\/api\.resend\.com\/emails\/receiving\/';$/m);
    expect(text).toMatch(/^const DOWNLOAD_HOST = 'cdn\.resend\.app';$/m);
    // Assigned once each, at their declarations.
    expect([...text.matchAll(/\b(?:RECEIVING|DOWNLOAD_HOST)\s*=(?!=)/g)]).toHaveLength(2);
  });

  test('the key goes out once, in the API’s try, and the download sends nothing of ours', () => {
    expect(text.split('Authorization').length - 1).toBe(1);
    expect(functionBody(text, 'tryFetch')).toContain('Authorization');
    expect([...text.matchAll(/\bfetch\(/g)]).toHaveLength(2);
    const download = functionBody(text, 'download');
    expect(download).toMatch(/\bfetch\(url,/);
    expect(download).not.toMatch(/headers|Authorization|key|cookie/i);
    expect(download).toContain(`redirect: 'error'`);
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

  test('the door checks read code, not comments, and find a body past a typed return', () => {
    const sample = [
      '/** https://example.test/doc */',
      '// fetch(elsewhere)',
      'async function f(a: string): Promise<{ ok: true } | { ok: false }> {',
      '  if (a) {',
      "    return fetch('https://x.test/', { headers: {} });",
      '  }',
      '}',
      'function g() {}',
    ].join('\n');
    const stripped = code(sample);
    expect(stripped).not.toContain('example.test');
    expect(stripped).not.toContain('elsewhere');
    expect(functionBody(stripped, 'f')).toMatch(
      /^function f[\s\S]*headers: \{\} \}\);\n {2}\}\n\}$/,
    );
    expect(functionBody(stripped, 'missing')).toBe('');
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
