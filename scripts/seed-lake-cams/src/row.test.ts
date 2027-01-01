import {
  cameraSourceKey,
  checkEveryMs,
  hasUncheckedPlacement,
  MAX_CAMERA_CREDIT_CHARS,
  MAX_CAMERA_NAME_CHARS,
  MAX_CAMERA_NOTE_CHARS,
  MAX_CAMERA_OWNER_CHARS,
  MAX_CAMERA_PLACE_CHARS,
} from '@skating/core';
import { expect, test } from 'vitest';
import { rowOf, sourceOf, staffRowOf } from './row';
import { readList } from './testList';
import type { Camera } from './types';

const list = readList();
const row = (key: string) =>
  rowOf(list.cameras.find((c) => c.key === key) as Camera, 'lake') as ReturnType<typeof rowOf> &
    Record<string, unknown>;
const NOON = Date.UTC(2027, 0, 1, 12);

test('a picture camera: its lake, its source, its terms, and every guess still a guess', () => {
  expect(row('morey-resort')).toMatchObject({
    key: 'morey-resort',
    waterBodyId: 'lake',
    source: {
      kind: 'still',
      from: 'address',
      url: 'https://www.lakemoreyresort.com/upload/webcam/image.jpg',
    },
    permission: { basis: 'none_found_against', lookedAt: NOON },
    expectedEveryMs: 300_000,
    checkEveryMs: 300_000,
    pin: { placed: { from: 'guess' } },
  });
  for (const camera of list.cameras) {
    const { pin, direction, width } = rowOf(camera, 'lake');
    const guesses = [camera.position, camera.direction, camera.width].filter(
      (v) => v?.source === 'guess',
    );
    expect(hasUncheckedPlacement({ pin, direction, width })).toBe(guesses.length > 0);
  }
});

test('the two paces we settled are the ones the checker keeps', () => {
  expect(checkEveryMs(row('morey-resort'))).toBe(5 * 60_000);
  expect(checkEveryMs(row('schoodic-lake-view-landing'))).toBe(30 * 60_000);
});

test('each other source, as its row stores it', () => {
  expect(row('island-pond').source).toMatchObject({ kind: 'youtube' });
  expect(row('champlain-us2-milton')).toMatchObject({
    source: { kind: 'still', from: 'vermont_roads', netId: 'Vermont' },
    pin: { placed: { from: 'published', publisher: 'vermontRoadFeed', checkedAt: NOON } },
  });
  expect(row('champlain-port-henry').source).toMatchObject({ from: 'usgs' });
  expect(row('rich-lake-goodnow-mountain').source).toMatchObject({ robotsDisallowed: true });
  const stream = { type: 'youtube' as const, channelId: 'UC', matchWords: [] };
  expect(sourceOf({ ...stream, onlyStreamOnChannel: false })).not.toHaveProperty('onlyStream');
  expect(sourceOf({ ...stream, onlyStreamOnChannel: true })).toHaveProperty('onlyStream', true);
});

test('an owner who forbids it is a no, with no permission beside it', () => {
  const marina = row('champlain-point-bay-marina');
  expect(marina).toMatchObject({
    source: { kind: 'link' },
    ownerNo: { how: 'terms', at: NOON, note: expect.any(String) },
  });
  expect(marina).not.toHaveProperty('permission');
  expect(marina).not.toHaveProperty('off');
});

test('only a link says it is dark, and a day is sent only where there is one', () => {
  expect(row('winnipesaukee-echo-shores')).toMatchObject({ off: true, lastSeenOn: '2020-05-05' });
  expect(row('champlain-point-bay-marina-2')).toMatchObject({ off: true });
  expect(row('champlain-point-bay-marina-2')).not.toHaveProperty('lastSeenOn');
  expect(row('schoodic-north-end')).not.toHaveProperty('off');
  expect(row('schoodic-north-end')).toHaveProperty('lastSeenOn', '2026-06-23');
});

test('a camera at a home sends no place', () => {
  const home = row('west-pond-ebeemee');
  expect(home).toMatchObject({ privateHome: true, noPin: expect.any(String) });
  expect(home).not.toHaveProperty('pin');
  expect(home).not.toHaveProperty('direction');
  expect(home).not.toHaveProperty('width');
});

test('a camera kept for staff is on no lake, hidden with its reason', () => {
  const rows = list.notGoingIn.map(staffRowOf);
  const named = (key: string) => rows.find((r) => r.key === key);
  expect(named('averill-park')).toMatchObject({
    source: { kind: 'link' },
    pageUrl: 'https://averillpark.org/webcam/index.htm',
    hidden: { reason: 'shows_a_home', at: NOON, note: expect.any(String) },
  });
  expect(named('greenville-airport')?.source).toMatchObject({
    kind: 'youtube',
    matchWords: ['greenville', 'airport'],
  });
  expect(
    staffRowOf({ ...(list.notGoingIn[0] as (typeof list.notGoingIn)[number]), channelId: 'UC' })
      .source,
  ).toEqual({ kind: 'youtube', channelId: 'UC', matchWords: [] });
  for (const r of rows) expect(r).not.toHaveProperty('waterBodyId');
});

test('nothing is longer than a row may hold', () => {
  const caps = {
    name: MAX_CAMERA_NAME_CHARS,
    place: MAX_CAMERA_PLACE_CHARS,
    ownerName: MAX_CAMERA_OWNER_CHARS,
    credit: MAX_CAMERA_CREDIT_CHARS,
    noLink: MAX_CAMERA_NOTE_CHARS,
    noPin: MAX_CAMERA_NOTE_CHARS,
    noDirection: MAX_CAMERA_NOTE_CHARS,
    toConfirm: MAX_CAMERA_NOTE_CHARS,
    notes: MAX_CAMERA_NOTE_CHARS,
  };
  for (const camera of list.cameras) {
    const sent = rowOf(camera, 'lake') as Record<string, unknown>;
    for (const [field, cap] of Object.entries(caps))
      expect(String(sent[field] ?? '').length, `${camera.key} ${field}`).toBeLessThanOrEqual(cap);
    expect(camera.permission.evidence.length).toBeLessThanOrEqual(MAX_CAMERA_NOTE_CHARS);
  }
});

test('a source that does not single a camera out has no key', () => {
  expect(cameraSourceKey(row('winnisquam-marine-1').source)).toBeNull();
  expect(cameraSourceKey(row('inlet').source)).toBeNull();
});
