import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  pageMeta,
  SHARE_IMAGE,
  SHARE_IMAGE_ALT,
  type SiteFacts,
  siteFacts,
  siteIcons,
  siteMeta,
  tabTitle,
} from './pageHead';
import { signedInFor } from './publicPage';

const PROD: SiteFacts = { tier: 'production', origin: 'https://skate.report' };
const DEV: SiteFacts = { tier: 'dev', origin: 'https://dev.skate.report' };
const WORDS = { title: 'Support', description: 'How to reach a person.' };

describe('siteFacts', () => {
  it('reads the root loader’s answer off the first match', () => {
    expect(siteFacts([{ loaderData: PROD }, { loaderData: undefined }])).toEqual(PROD);
  });

  it('fails toward dev with nothing to read', () => {
    expect(siteFacts([])).toEqual({ tier: 'unknown', origin: '' });
    expect(siteFacts([{ loaderData: { tier: 'live', origin: 7 } }])).toEqual({
      tier: 'unknown',
      origin: '',
    });
  });
});

describe('the dev marking', () => {
  it('marks every tab title but production’s', () => {
    expect(tabTitle('Gli', 'production')).toBe('Gli');
    expect(tabTitle('Gli', 'dev')).toBe('[Dev] Gli');
    expect(tabTitle('Gli', 'unknown')).toBe('[Dev] Gli');
  });

  it('keeps search engines out of anything but production', () => {
    const robots = (facts: SiteFacts) =>
      siteMeta(facts).find((m) => 'name' in m && m.name === 'robots');
    expect(robots(PROD)).toBeUndefined();
    expect(robots(DEV)).toEqual({ name: 'robots', content: 'noindex, nofollow' });
    expect(robots({ ...DEV, tier: 'unknown' })).toEqual({
      name: 'robots',
      content: 'noindex, nofollow',
    });
  });

  it('gives dev its own icon', () => {
    expect(siteIcons('production').map((i) => i.href)).toEqual([
      '/favicon.svg',
      '/favicon.ico',
      '/apple-touch-icon.png',
    ]);
    expect(siteIcons('unknown').map((i) => i.href)).toEqual([
      '/favicon-dev.svg',
      '/favicon-dev.ico',
      '/apple-touch-icon.png',
    ]);
  });
});

describe('pageMeta', () => {
  it('titles the tab, describes the page and draws its share card from this site', () => {
    expect(pageMeta(WORDS, DEV)).toEqual([
      { title: '[Dev] Support' },
      { name: 'description', content: WORDS.description },
      { property: 'og:title', content: 'Support' },
      { property: 'og:description', content: WORDS.description },
      { property: 'og:image', content: `https://dev.skate.report${SHARE_IMAGE}` },
      { name: 'twitter:title', content: 'Support' },
      { name: 'twitter:description', content: WORDS.description },
    ]);
  });
});

describe('the share card', () => {
  const read = (key: string) => siteMeta(PROD).find((tag) => Object.values(tag).includes(key));

  it('is the picture in public/, its tags saying its real type and size', () => {
    const file = readFileSync(
      fileURLToPath(new URL(`../../public${SHARE_IMAGE}`, import.meta.url)),
    );
    expect(read('og:image:type')).toMatchObject({ content: 'image/jpeg' });
    expect(file.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    // The frame header (SOF) holds the height, then the width.
    let at = 2;
    while (at < file.length && !(file[at] === 0xff && [0xc0, 0xc2].includes(file[at + 1] ?? 0)))
      at += 2 + file.readUInt16BE(at + 2);
    expect(read('og:image:height')).toMatchObject({ content: String(file.readUInt16BE(at + 5)) });
    expect(read('og:image:width')).toMatchObject({ content: String(file.readUInt16BE(at + 7)) });
  });

  it('is described for someone who can’t see it, wherever it’s shown', () => {
    expect(read('og:image:alt')).toMatchObject({ content: SHARE_IMAGE_ALT });
    expect(read('twitter:image:alt')).toMatchObject({ content: SHARE_IMAGE_ALT });
    expect(read('twitter:image')).toMatchObject({
      content: `https://skate.report${SHARE_IMAGE}`,
    });
  });
});

describe('signedInFor', () => {
  it('offers nothing while loading, the way in signed out, the map otherwise', () => {
    expect(signedInFor('loading')).toBeUndefined();
    expect(signedInFor('auth')).toBe(false);
    for (const route of [
      'app',
      'account',
      'terms',
      'questions',
      'welcome',
      'receipt',
      'signInFailed',
    ] as const) {
      expect(signedInFor(route)).toBe(true);
    }
  });
});
