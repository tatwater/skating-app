import { D3_BANNED, D3_MUST_CATCH, d3Banned } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { SUPPORT_EMAIL } from '@/lib/links';

import { DELETE_COMMENT_TITLE, DELETE_OWN_POST_WORDS } from '../skater/panels/deleteWords';
import * as WORDS from './publicWords';

/** Every sentence the public pages, the dev banner and the delete confirmations say. */
function sentences(): string[] {
  const out: string[] = [DELETE_COMMENT_TITLE, DELETE_OWN_POST_WORDS];
  const walk = (value: unknown) => {
    if (typeof value === 'string') out.push(value);
    else if (typeof value === 'function') out.push((value as (s: string) => string)('Dec 17'));
    else if (value && typeof value === 'object') for (const v of Object.values(value)) walk(v);
  };
  walk(WORDS);
  // The share card's two lines are drawn into `public/og-image.png`; they're these two.
  out.push(WORDS.HOME.title, 'Check the ice yourself, every time.');
  return [...new Set(out)];
}

/**
 * The words D3's list flags on purpose, each a reviewed sentence with the one reason it's not a
 * claim about the ice. Every other pattern on the list still applies to it, and every sentence not
 * named here must pass the whole list. The list bans *ice* outright, so a page that says what Gli is
 * has to name the ice: as what reports are about, and as what to check yourself.
 */
const REVIEWED: ReadonlyArray<{ words: RegExp; why: string; sentences: readonly string[] }> = [
  {
    words: /\bice\b/i,
    why: 'the subject of a skater’s report, or the thing to check yourself; never its state',
    sentences: [
      WORDS.SITE_DESCRIPTION,
      WORDS.HOME.title,
      'Check the ice yourself, every time.',
      WORDS.HOME.caution[0],
      WORDS.HOME.caution[1],
    ],
  },
  {
    words: /\bsafe(ly|ty)?\b/i,
    why: 'denied: nothing here can say it',
    sentences: [WORDS.HOME.caution[1]],
  },
  {
    words: /\bclear(ed|s)?\b/i,
    why: 'data being erased, as PRIVACY.md words it',
    sentences: [WORDS.DELETE_ACCOUNT.what[3]],
  },
];

describe('the public words and D3', () => {
  it('flag nothing but the reviewed sentences, and those only for their reviewed word', () => {
    for (const sentence of sentences()) {
      const allowed = REVIEWED.filter((r) => r.sentences.includes(sentence)).map((r) =>
        String(r.words),
      );
      const flagged = D3_BANNED.filter((b) => b.test(sentence)).map(String);
      expect({ sentence, unexpected: flagged.filter((f) => !allowed.includes(f)) }).toEqual({
        sentence,
        unexpected: [],
      });
    }
  });

  it('keep every review earned: a reviewed word the sentence no longer says is a stale review', () => {
    for (const { words, sentences: reviewed } of REVIEWED) {
      for (const sentence of reviewed) expect(words.test(sentence), sentence).toBe(true);
    }
  });

  it('say safe only to deny it', () => {
    for (const sentence of sentences()) {
      if (!/\bsafe\b/i.test(sentence)) continue;
      expect(sentence).toMatch(/\b(nothing|no one|never|not|can’t|cannot)\b[^.]*\bsafe\b/i);
    }
  });

  it('remind people to check the ice themselves wherever they say what Gli is', () => {
    expect(WORDS.HOME.caution.join(' ')).toMatch(/check the ice yourself/i);
    expect(WORDS.SITE_DESCRIPTION).toMatch(/check the ice yourself/i);
  });

  it('still mean something: the list catches every phrase it has to', () => {
    for (const phrase of D3_MUST_CATCH) expect(d3Banned(phrase), phrase).not.toBeNull();
  });
});

describe('the public words’ address', () => {
  it('is only ever the support address', () => {
    for (const sentence of sentences()) {
      for (const address of sentence.match(/[^\s@]+@[^\s@]+\.[a-z]+/gi) ?? []) {
        expect(address.replace(/[.,]$/, '')).toBe(SUPPORT_EMAIL);
      }
    }
    expect(SUPPORT_EMAIL).toBe('support@skate.report');
  });
});

describe('the dev banner', () => {
  it('fits a phone in its short form', () => {
    expect(WORDS.DEV_BANNER.short.length).toBeLessThanOrEqual(40);
    expect(WORDS.DEV_BANNER.refreshed('Dec 17')).toBe('Last refreshed Dec 17.');
  });
});
