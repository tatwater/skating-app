import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { CAM_NOW, staffCam } from '../../../cams/camFixtures';
import {
  asKind,
  blockerOf,
  type CamDraft,
  channelIdIn,
  dayAt,
  draftOf,
  editsOf,
  emptyDraft,
  fieldsOf,
  kindOf,
  needsChannel,
} from './camDraft';
import { BEACH, LINK, LIVE, MASCOMA_CAMS } from './camsFixtures';

const ID = 'UC0000000000000000000000';
const draft = (over: Partial<CamDraft> = {}): CamDraft => ({
  ...emptyDraft(CAM_NOW),
  address: 'example.com/cam.jpg',
  name: 'Beach',
  basis: 'none_found_against',
  ...over,
});

describe('what an address is', () => {
  it.each([
    ['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'youtube'],
    ['youtube.com/@lake', 'youtube'],
    ['example.com/cam.jpg?x=1', 'still'],
    ['https://example.com/webcam', 'link'],
    ['not an address', 'link'],
  ])('%s is a %s', (address, kind) => {
    expect(kindOf({ address, picked: null })).toBe(kind);
  });

  it('is whatever somebody says it is', () => {
    expect(kindOf({ address: 'example.com/latest', picked: 'still' })).toBe('still');
  });

  it('finds a channel in its address or its id, and nowhere else', () => {
    expect(channelIdIn(` ${ID} `)).toBe(ID);
    expect(channelIdIn(`https://www.youtube.com/channel/${ID}/live`)).toBe(ID);
    expect(channelIdIn('https://youtu.be/aaaaaaaaaaa')).toBeNull();
    expect(needsChannel(draft({ address: 'youtube.com/@lake' }))).toBe(true);
    expect(needsChannel(draft({ address: `youtube.com/channel/${ID}` }))).toBe(false);
    expect(needsChannel(draft())).toBe(false);
  });
});

describe('what’s still missing', () => {
  const stream = { address: 'youtube.com/@lake', channel: ID, matchWords: ['lake'] };
  it.each([
    [{}, null],
    [{ address: ' ' }, 'Paste its address'],
    [{ address: 'nope' }, 'That isn’t a web address'],
    [{ ...stream, channel: 'youtube.com/@lake' }, 'We need the channel it streams on'],
    [{ ...stream, matchWords: [] }, /only stream/],
    [{ ...stream, matchWords: [], onlyStream: true }, null],
    [stream, null],
    [{ name: ' ' }, 'It needs a name'],
    [{ page: 'nope' }, 'The owner’s page isn’t a web address'],
    [{ basis: null }, 'Say why we may show it'],
    [{ lookedOn: '' }, 'Say when you looked'],
  ] as [Partial<CamDraft>, string | RegExp | null][])('%#', (over, says) => {
    const blocker = blockerOf(draft(over));
    if (says instanceof RegExp) expect(blocker).toMatch(says);
    else expect(blocker).toBe(says);
  });

  it('doesn’t hold up an edit for what the camera already lacked', () => {
    expect(blockerOf(draft({ ...stream, matchWords: [] }), true)).toBeNull();
    expect(blockerOf(draft({ picked: 'link', address: '' }), true)).toBeNull();
    expect(blockerOf(draft({ picked: 'feed', address: '' }), true)).toBeNull();
    expect(blockerOf(draft({ basis: null }), true)).toBeNull();
  });
});

describe('turning into another kind', () => {
  const PICTURE = 'https://example.com/cam.jpg';
  const PAGE = 'https://example.com/webcam';

  it('keeps the owner’s page as a link’s, never the picture’s address, and turns back', () => {
    const still = draft({ address: PICTURE, page: PAGE });
    for (const editing of [true, false]) {
      const link = asKind(still, 'link', editing);
      expect(fieldsOf(link, CAM_NOW)).toMatchObject({ source: { kind: 'link' }, pageUrl: PAGE });
      expect(asKind(link, 'still', editing)).toEqual({ ...still, picked: 'still' });
    }
  });

  it('keeps a link’s page when it gets a picture', () => {
    const was = draftOf(LINK.camera, CAM_NOW);
    const now = asKind(was, 'still', true);
    expect(now.page).toBe(was.address);
    expect(blockerOf(now, true)).toBe('Paste its address');
  });

  it('leaves a pasted address where it is when there’s no page beside it', () => {
    expect(asKind(draft({ address: PAGE }), 'still', false).address).toBe(PAGE);
    expect(asKind(draft({ address: PICTURE, page: PAGE }), 'youtube', true).page).toBe(PAGE);
  });
});

describe('the fields it makes', () => {
  it('sends a stream by its channel, a picture by its address, and a link by its page', () => {
    expect(
      fieldsOf(draft({ address: 'youtube.com/@x', channel: ID, matchWords: ['a'] }), CAM_NOW)
        .source,
    ).toEqual({ kind: 'youtube', channelId: ID, matchWords: ['a'] });
    expect(fieldsOf(draft({ robotsSayNo: true }), CAM_NOW).source).toEqual({
      kind: 'still',
      from: 'address',
      url: 'https://example.com/cam.jpg',
      robotsDisallowed: true,
    });
    const link = fieldsOf(
      draft({ address: 'example.com/cam', page: 'example.com/other' }),
      CAM_NOW,
    );
    expect(link).toMatchObject({ source: { kind: 'link' }, pageUrl: 'https://example.com/cam' });
  });

  it('leaves out what was left empty', () => {
    expect(Object.keys(fieldsOf(draft(), CAM_NOW)).sort()).toEqual([
      'name',
      'permission',
      'source',
    ]);
  });

  it('takes today as now and another day as its noon', () => {
    expect(dayAt(emptyDraft(CAM_NOW).lookedOn, CAM_NOW)).toBe(CAM_NOW);
    expect(dayAt('2026-12-30', CAM_NOW)).toBe(new Date(2026, 11, 30, 12).getTime());
  });
});

describe('an edit', () => {
  it('sends nothing when nothing changed, whatever the camera', () => {
    const feed = staffCam({
      source: { kind: 'still', from: 'vermont_roads', netId: 'vt', id: '4' },
    });
    for (const { camera } of [...MASCOMA_CAMS, LINK, feed]) {
      expect(editsOf(camera, draftOf(camera, CAM_NOW), CAM_NOW)).toEqual({});
    }
  });

  it('sends only what changed, and clears with null', () => {
    const opened = draftOf(BEACH.camera, CAM_NOW);
    expect(editsOf(BEACH.camera, { ...opened, ownerName: '', place: 'The dock' }, CAM_NOW)).toEqual(
      {
        ownerName: null,
        place: 'The dock',
      },
    );
    expect(
      editsOf(LIVE.camera, { ...draftOf(LIVE.camera, CAM_NOW), onlyStream: true }, CAM_NOW),
    ).toEqual({
      source: { kind: 'youtube', channelId: ID, matchWords: ['lake'], onlyStream: true },
    });
  });

  it('keeps the moment somebody looked unless the day moves', () => {
    const opened = draftOf(BEACH.camera, CAM_NOW);
    const { permission } = BEACH.camera;
    expect(
      editsOf(BEACH.camera, { ...opened, evidence: 'Terms, 4.2' }, CAM_NOW).permission,
    ).toEqual({
      ...permission,
      evidence: 'Terms, 4.2',
    });
    expect(
      editsOf(BEACH.camera, { ...opened, lookedOn: emptyDraft(CAM_NOW).lookedOn }, CAM_NOW)
        .permission,
    ).toEqual({ ...permission, lookedAt: CAM_NOW });
  });

  it('never sends a field nobody touched', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), fc.boolean(), fc.boolean(), (...changed) => {
        const [notes, weakView, newestOnly] = changed;
        const edits = editsOf(
          BEACH.camera,
          { ...draftOf(BEACH.camera, CAM_NOW), notes, weakView, newestOnly },
          CAM_NOW,
        );
        const may = ['notes', 'weakView', 'newestOnly'];
        expect(Object.keys(edits).every((k) => may.includes(k))).toBe(true);
      }),
    );
  });
});
