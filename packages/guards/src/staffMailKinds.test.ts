/**
 * **Every staff email names its kind** (B01-8g-2, N6 (b), provisional D394). `operatorAlerts.send`
 * and `broadcastToStaff` record each email they send under the `kind` their caller passes; the
 * validator leaves it optional only so a send scheduled before the deploy still runs, which means a
 * new call site that forgets it compiles, sends, and is missing from the *To staff* tab. This reads
 * every server source for a call to either and holds its argument object to a `kind`.
 *
 * In `@skating/guards`: it reads the Convex package's sources, which no Turbo input glob of that
 * package's own test task would hash for this check (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { STAFF_EMAIL_KINDS } from '@skating/core';
import { expect, test } from 'vitest';

const CONVEX = resolve(__dirname, '../../convex/convex');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === '_generated' ? [] : sources(p);
    return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

const CALL = /internal\.operatorAlerts\.(send|broadcastToStaff)\s*,/g;

/** The `{ … }` argument object that follows a call's reference, braces balanced. */
function argumentObject(text: string, from: number): string | null {
  const open = text.indexOf('{', from);
  if (open === -1) return null;
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1);
  }
  return null;
}

/** Every call site: its file, the sender, and the `kind` its arguments name (or `null`). */
function callSites() {
  const out: { file: string; sender: string; kind: string | null }[] = [];
  for (const p of sources(CONVEX)) {
    const text = readFileSync(p, 'utf8');
    for (const m of text.matchAll(CALL)) {
      const args = argumentObject(text, (m.index ?? 0) + m[0].length) ?? '';
      const kind = /\bkind:\s*'([A-Za-z]+)'/.exec(args)?.[1] ?? null;
      out.push({ file: relative(CONVEX, p), sender: m[1] ?? '', kind });
    }
  }
  return out;
}

test('every staff-mail call site passes a kind core knows', () => {
  const sites = callSites();
  // The eight senders (support tickets, safety flags, the contradiction pattern, Clerk's daily lock
  // check, a Clerk sync that gave up, a stuck export, the live imagery alert, the season watch).
  expect(sites.length).toBeGreaterThanOrEqual(8);
  const known: ReadonlySet<string> = new Set(STAFF_EMAIL_KINDS);
  const missing = sites.filter((s) => s.kind === null || !known.has(s.kind));
  expect(missing).toEqual([]);
});

test('every sender kind but the test send has a call site', () => {
  const used = new Set(callSites().map((s) => s.kind));
  const unused = STAFF_EMAIL_KINDS.filter((k) => k !== 'test' && !used.has(k));
  expect(unused).toEqual([]);
});
