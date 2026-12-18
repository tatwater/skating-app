import { describe, expect, it } from 'vitest';
import {
  pageMeta,
  SHARE_IMAGE,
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
