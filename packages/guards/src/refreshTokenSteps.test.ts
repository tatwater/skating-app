/**
 * **The Refresh page's token steps are the checklist's** (B07 §5). While dev holds no GitHub token,
 * or GitHub turned the token down on the newest press, the console's Refresh page lists how to make
 * a new one (`apps/web/.../refresh/refreshWords.ts`, `TOKEN_STEPS`) and links the deploy checklist's
 * section on that token (`@skating/core`'s `REFRESH_TOKEN_STEPS_URL`, into
 * `docs/deploy-settings.md`). This holds the link's anchor to a heading the checklist has, as GitHub
 * spells a heading's anchor, and the page's steps and that section to the same token: fine-grained,
 * this repository only, Actions read and write and nothing else, 30 days, into dev's
 * `REFRESH_DISPATCH_TOKEN`. A checklist edit that renames the heading or changes the token fails
 * here until the page says the same.
 *
 * In `@skating/guards`: it reads `docs/` off disk (D236).
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REFRESH_TOKEN_STEPS_URL } from '@skating/core';
import { describe, expect, it } from 'vitest';
import {
  TOKEN_STEPS,
  TOKEN_STEPS_LEAD,
  TOKEN_STEPS_LINK,
} from '../../../apps/web/src/components/admin/refresh/refreshWords';

const REPO = resolve(__dirname, '../../..');
const CHECKLIST = 'docs/deploy-settings.md';
const text = readFileSync(resolve(REPO, CHECKLIST), 'utf8');

/** A heading's anchor as GitHub makes it: lowercased, punctuation dropped, spaces to hyphens. */
const anchorOf = (heading: string) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** Every `#`-heading in the checklist, by its anchor, with the text under it to the next heading. */
const sections = new Map<string, string>();
{
  const lines = text.split('\n');
  let anchor: string | null = null;
  let body: string[] = [];
  const close = () => {
    if (anchor !== null) sections.set(anchor, body.join('\n'));
  };
  for (const line of lines) {
    const m = /^#{1,6}\s+(.*)$/.exec(line);
    if (m) {
      close();
      anchor = anchorOf(m[1] as string);
      body = [];
    } else {
      body.push(line);
    }
  }
  close();
}

/** Text with Markdown's emphasis dropped and every run of whitespace one space. */
const plain = (s: string) => s.replace(/\*\*|`/g, '').replace(/\s+/g, ' ');

describe('the Refresh page’s token steps', () => {
  const url = new URL(REFRESH_TOKEN_STEPS_URL);
  const anchor = decodeURIComponent(url.hash.slice(1));
  const section = plain(sections.get(anchor) ?? '');
  const steps = plain(TOKEN_STEPS.join(' '));

  it('link the checklist on GitHub, at a heading it has', () => {
    expect(url.origin).toBe('https://github.com');
    expect(url.pathname).toBe(`/tatwater/skating-app/blob/main/${CHECKLIST}`);
    expect(sections.has(anchor), `${CHECKLIST} has no heading whose anchor is #${anchor}`).toBe(
      true,
    );
  });

  it('name the same token as that section: where, which repository, which permission, how long, where it goes', () => {
    for (const [inSection, onPage] of [
      ['Fine-grained tokens', 'Fine-grained tokens'],
      ['Only select repositories', 'this repository only'],
      [
        'Actions: Read and write and nothing else',
        'set Actions to Read and write and leave everything else off',
      ],
      ['30 days', 'expire in 30 days'],
      [
        'Environment Variables → REFRESH_DISPATCH_TOKEN',
        'paste it as the value of REFRESH_DISPATCH_TOKEN',
      ],
      ['the dev deployment', 'open the dev deployment'],
    ] as const) {
      expect(section, `the checklist's section says ${inSection}`).toContain(inSection);
      expect(steps, `the page's steps say ${onPage}`).toContain(onPage);
    }
  });

  it('carry no section mark, decision number or token on screen', () => {
    for (const words of [...Object.values(TOKEN_STEPS_LEAD), ...TOKEN_STEPS, TOKEN_STEPS_LINK]) {
      expect(words).not.toMatch(/§|\bD[0-9]+\b|github_pat_|ghp_/);
    }
  });
});
