import { DEFAULT_VIEW_WIDTH_DEG } from '@skating/core';
import { describe, expect, it } from 'vitest';

import { kindOf } from '../../body/tabs/cams/camDraft';
import { camId, LAKE_ID } from '../../cams/camFixtures';
import {
  LIVE,
  SUGGEST_NOW as NOW,
  PAGE,
  REQUEST_ID,
  SUGGESTED_ITEM,
  SUGGESTED_TWICE,
} from './suggestionFixtures';
import {
  approvingRows,
  checkedRows,
  placedByWords,
  placementAsked,
  placementToSend,
  playable,
  type Suggestion,
  suggestedDraft,
  suggestionTitle,
  tellsWords,
  unsettled,
} from './suggestionModel';

type Ask = (typeof SUGGESTED_TWICE)['asks'][number];
const LAKE = 'Mascoma Lake';
const CHANNEL = 'https://www.youtube.com/channel/UCabcdefghijklmnopqrstuv';
const youTube = (over: Partial<NonNullable<Suggestion['youTube']>>): Suggestion => ({
  ...LIVE,
  youTube: { ...(LIVE.youTube as NonNullable<Suggestion['youTube']>), ...over },
});
const checked = (s: Suggestion, now = NOW) =>
  Object.fromEntries(
    checkedRows(s, { name: LAKE, size: '1,158 ac' }, now).map((r) => [r.label, r.value]),
  );

describe('the camera Approve would add', () => {
  it('a live stream that names its lake is ready: its channel, and a word of ours to match', () => {
    const draft = suggestedDraft(LIVE, LAKE, NOW);
    expect(draft).toMatchObject({
      address: CHANNEL,
      page: CHANNEL,
      name: 'Mascoma Lake camera',
      matchWords: ['mascoma lake'],
    });
    expect(kindOf(draft)).toBe('youtube');
    expect(unsettled(draft)).toBeNull();
    // Nothing of YouTube's own words is kept.
    expect(JSON.stringify(draft)).not.toMatch(/Enfield Village|live/i);
  });

  it('one whose title doesn’t name the lake needs its word first', () => {
    const draft = suggestedDraft(youTube({ title: 'Cam 2' }), LAKE, NOW);
    expect(draft.matchWords).toEqual([]);
    expect(unsettled(draft)).not.toBeNull();
    expect(suggestedDraft(youTube({ title: undefined }), LAKE, NOW).matchWords).toEqual([]);
  });

  it('one that may not play elsewhere goes up as a link to its channel', () => {
    const draft = suggestedDraft(youTube({ embeddable: false }), LAKE, NOW);
    expect(draft).toMatchObject({ picked: 'link', address: CHANNEL });
    expect(kindOf(draft)).toBe('link');
    expect(unsettled(draft)).toBeNull();
  });

  it('a page keeps what they called it, and a picture is always looked at in the form', () => {
    const page = suggestedDraft(PAGE, LAKE, NOW);
    expect(page).toMatchObject({ address: PAGE.address, name: 'Town beach' });
    const still = suggestedDraft({ ...PAGE, address: 'https://a.example/beach.jpg' }, LAKE, NOW);
    expect(kindOf(still)).toBe('still');
    expect(unsettled(still)).not.toBeNull();
  });
});

describe('what it plays and what it’s called', () => {
  it('plays only a live stream its owner lets play here', () => {
    expect(playable(LIVE, NOW)).toBe('abcdefghijk');
    expect(playable(youTube({ live: false }), NOW)).toBeNull();
    expect(playable(youTube({ embeddable: false }), NOW)).toBeNull();
    expect(playable(PAGE, NOW)).toBeNull();
  });

  it('forgets what YouTube said once it’s too old to repeat', () => {
    const late = NOW + 31 * 24 * 3_600_000;
    expect(suggestionTitle(LIVE, NOW)).toBe('Enfield Village Cams');
    expect(suggestionTitle(LIVE, late)).toBe('youtube.com');
    expect(playable(LIVE, late)).toBeNull();
    expect(checked(LIVE, late).Link).toBe('YouTube · no answer about it yet');
  });
});

describe('what we checked', () => {
  it('a live stream', () => {
    expect(checked(LIVE)).toEqual({
      Link: 'YouTube · live now',
      'Plays here': 'Yes, its owner allows it',
      'On file': 'Not yet',
      Lake: 'Mascoma Lake · 1,158 ac',
    });
  });
  it('the rest', () => {
    expect(checked(youTube({ embeddable: false }))['Plays here']).toBe(
      'No, its owner doesn’t allow it',
    );
    const off = checked(youTube({ live: false, fetchedAt: NOW - 3 * 3_600_000 }));
    expect(off.Link).toBe('YouTube · not live 3 hours ago');
    expect(off).not.toHaveProperty('Plays here');
    expect(checked({ ...LIVE, youTubeLink: 'handle', youTube: null }).Link).toBe(
      'YouTube · a channel, not one stream',
    );
    expect(checked(PAGE).Link).toBe('enfield.example · we haven’t opened it');
  });
  it('what’s on file says an owner’s no, or that it’s hidden', () => {
    const on = { cameraId: camId(1), waterBodyId: LAKE_ID, saidNo: false, hidden: false };
    expect(
      checked({
        ...PAGE,
        onFile: [
          { ...on, name: 'One', saidNo: true, hidden: true },
          { ...on, name: 'Two', hidden: true },
          { ...on, name: 'Three' },
        ],
      })['On file'],
    ).toBe('One, whose owner said no · Two, hidden from skaters · Three');
  });
});

describe('what each answer does', () => {
  const adds = (s: Suggestion) =>
    approvingRows(suggestedDraft(s, LAKE, NOW), LAKE, 'Kate Donovan')[0]?.value;
  it('adds', () => {
    expect(adds(LIVE)).toBe('The camera, live, on Mascoma Lake');
    expect(adds(PAGE)).toBe('A link to it, on Mascoma Lake');
    expect(adds({ ...PAGE, address: 'https://a.example/b.jpg' })).toBe(
      'The camera, and its picture, on Mascoma Lake',
    );
  });
  it('tells', () => {
    expect(tellsWords(SUGGESTED_ITEM)).toBe('Kate Donovan');
    expect(tellsWords({ ...SUGGESTED_ITEM, asks: [] })).toBe('The person who sent it in');
    expect(tellsWords(SUGGESTED_TWICE)).toBe('The 2 people who sent it in');
    expect(tellsWords({ ...SUGGESTED_TWICE, memberCount: 99, memberCountIsFloor: true })).toBe(
      'The 99+ people who sent it in',
    );
  });
});

describe('where they put it', () => {
  it('says what they did, and sends only what there is', () => {
    const pin = { point: { lat: 1, lng: 2 } };
    const placed = { ...pin, requestId: REQUEST_ID };
    const [kate, luc] = SUGGESTED_TWICE.asks as [Ask, Ask];
    expect(placedByWords(LIVE, kate)).toBe('Kate placed the pin and turned it');
    expect(placedByWords({ ...LIVE, placed }, kate)).toBe('Kate placed the pin');
    expect(placedByWords(PAGE, { ...kate, asker: null })).toBe('They left the spot to us');
    // The pin that's shown is said of whoever put it there, and of nobody else.
    expect(placedByWords(LIVE, luc)).toBeNull();
    expect(placedByWords(PAGE, luc)).toBeNull();
    const lucs = { ...LIVE, placed: { ...placed, requestId: luc.requestId } };
    expect(placedByWords(lucs, luc)).toBe('Luc placed the pin');
    expect(placedByWords(lucs, kate)).toBeNull();
    expect(placementToSend(placementAsked(PAGE))).toBeUndefined();
    expect(placementToSend(placementAsked({ placed }))).toEqual(pin);
    expect(placementToSend(placementAsked(LIVE))).toEqual({
      ...LIVE.placed,
      requestId: undefined,
    });
    expect(placementAsked({ placed: { ...placed, bearingDeg: 90 } })).toEqual({
      ...pin,
      bearingDeg: 90,
      widthDeg: DEFAULT_VIEW_WIDTH_DEG,
    });
    expect(placementToSend({ ...pin, bearingDeg: null, widthDeg: 40 })).toEqual(pin);
  });
});
