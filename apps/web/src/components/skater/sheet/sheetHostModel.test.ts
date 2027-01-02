import { SKATE_DOOR_PARAM, sheetReducer } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { mint, openSheet } from '@/lib/sheetStore.fixtures';
import {
  closedSearch,
  doorKey,
  draftIsElsewhere,
  entryRecorded,
  isOverPage,
  lakelessSearch,
  leaveAsks,
  overPageState,
  parseAbandonMarker,
  postRedirectSearch,
  reportPinsOut,
  reportSheetLinkState,
  settleAbandonMarker,
  sheetDoorOf,
  sheetHasWork,
  sheetOpenEntry,
  sheetPinsOut,
  webDoorParams,
} from './sheetHostModel';

describe('sheetDoorOf', () => {
  it('reads the root params as a door', () => {
    expect(sheetDoorOf({})).toEqual({ kind: 'none' });
    expect(sheetDoorOf({ postBody: 'b1' })).toEqual({ kind: 'none' });
    expect(sheetDoorOf({ post: 'new' })).toEqual({ kind: 'new' });
    expect(sheetDoorOf({ post: 'new', postBody: 'b1' })).toEqual({
      kind: 'new',
      waterBodyId: 'b1',
    });
    expect(sheetDoorOf({ post: 'r9', postBody: 'b1' })).toEqual({ kind: 'edit', reportId: 'r9' });
  });

  it('takes an old accident link for an ordinary new report (D503)', () => {
    const stale = { post: 'new', postBody: 'b1', postAccident: true };
    expect(sheetDoorOf(stale)).toEqual({ kind: 'new', waterBodyId: 'b1' });
  });

  it('keys each door, and maps it onto the old console params', () => {
    expect(doorKey({ kind: 'none' })).toBe('');
    expect(doorKey({ kind: 'new' })).toBe('new:');
    expect(doorKey({ kind: 'new', waterBodyId: 'b' })).toBe('new:b');
    expect(doorKey({ kind: 'edit', reportId: 'r' })).toBe('edit:r');
    expect(webDoorParams({ kind: 'none' })).toEqual({});
    expect(webDoorParams({ kind: 'new' })).toEqual({});
    expect(webDoorParams({ kind: 'new', waterBodyId: 'b' })).toEqual({ body: 'b' });
    expect(webDoorParams({ kind: 'edit', reportId: 'r' })).toEqual({ edit: 'r' });
  });

  it('opens a held skate from ?postSkate= alone, and a sheet’s own ?post= wins over it', () => {
    expect(sheetDoorOf({ postSkate: 'a1' })).toEqual({ kind: 'skate', activityId: 'a1' });
    expect(sheetDoorOf({ post: 'new', postSkate: 'a1' })).toEqual({ kind: 'new' });
    expect(sheetDoorOf({ post: 'r9', postSkate: 'a1' })).toEqual({ kind: 'edit', reportId: 'r9' });
    expect(doorKey({ kind: 'skate', activityId: 'a1' })).toBe('skate:a1');
    expect(webDoorParams({ kind: 'skate', activityId: 'a1' })).toEqual({ skate: 'a1' });
  });
});

describe('a draft about another lake', () => {
  const on = (waterBodyId?: string, dirty = true) => {
    const post = openSheet();
    return {
      ...post,
      dirty,
      reports: post.reports.map((r) => ({
        ...r,
        sheet: waterBodyId === undefined ? r.sheet : { ...r.sheet, waterBodyId },
      })),
    };
  };
  const b2 = { kind: 'new', waterBodyId: 'b2' } as const;

  it('is one someone has begun, with nothing on the lake that was asked for', () => {
    expect(draftIsElsewhere(b2, on('b1'), false)).toBe(true);
    expect(draftIsElsewhere(b2, on(), false)).toBe(true);
    expect(draftIsElsewhere(b2, on('b2'), false)).toBe(false);
    expect(draftIsElsewhere(b2, on('b1', false), false)).toBe(false);
  });

  it('is never a post on its way out, an edit, or a door that names no lake', () => {
    expect(draftIsElsewhere(b2, on('b1'), true)).toBe(false);
    const edit = { ...on('b1'), mode: { kind: 'edit', reportId: 'r1' } as const };
    expect(draftIsElsewhere(b2, edit, false)).toBe(false);
    for (const door of [
      { kind: 'none' },
      { kind: 'new' },
      { kind: 'edit', reportId: 'r1' },
      { kind: 'skate', activityId: 'a1' },
    ] as const) {
      expect(draftIsElsewhere(door, on('b1'), false)).toBe(false);
    }
  });

  it('leaves the address naming no lake, and the rest of it alone', () => {
    expect(lakelessSearch({ post: 'new', postBody: 'b2', tab: 'ice' })).toEqual({
      post: 'new',
      tab: 'ice',
    });
  });
});

describe('postRedirectSearch', () => {
  it('sends the old console links to the sheet over Explore', () => {
    expect(postRedirectSearch({})).toEqual({ post: 'new' });
    expect(postRedirectSearch({ body: 'b1' })).toEqual({ post: 'new', postBody: 'b1' });
    expect(postRedirectSearch({ edit: 'r1', body: 'b1' })).toEqual({ post: 'r1' });
  });
});

describe('closedSearch', () => {
  it('drops only the sheet params', () => {
    expect(closedSearch({ post: 'new', postBody: 'b', tab: 'weather' })).toEqual({
      tab: 'weather',
    });
    expect(closedSearch({})).toEqual({});
    expect(closedSearch({ postSkate: 'a1', tab: 'weather' })).toEqual({ tab: 'weather' });
    // Read by core's name for the door, so a rename there can't leave the door open on close.
    expect(closedSearch({ [SKATE_DOOR_PARAM]: 'a1', tab: 'weather' })).toEqual({ tab: 'weather' });
    expect(sheetDoorOf({ [SKATE_DOOR_PARAM]: 'a1' })).toEqual({ kind: 'skate', activityId: 'a1' });
  });
});

describe('navigation state', () => {
  it('marks an entry a door already recorded', () => {
    expect(entryRecorded(reportSheetLinkState())).toBe(true);
    expect(entryRecorded(undefined)).toBe(false);
    expect(entryRecorded(null)).toBe(false);
    expect(entryRecorded({ reportSheetEntryRecorded: 'yes' })).toBe(false);
  });
});

it('a sheet over its page says so beside what the page’s own state has, and nothing else does', () => {
  const page = { panelSource: 'latest' };
  expect(overPageState(page)).toMatchObject(page);
  expect(isOverPage(overPageState(page))).toBe(true);
  for (const state of [page, {}, null, undefined, { reportSheetOverPage: 'yes' }])
    expect(isOverPage(state)).toBe(false);
});

describe('sheetOpenEntry', () => {
  it('counts a skate door as a recorded skate, landed or not, unless it counted itself', () => {
    const door = { kind: 'skate', activityId: 'a1' } as const;
    expect(sheetOpenEntry({ door, landed: true, recorded: false })).toBe('recorded_skate');
    expect(sheetOpenEntry({ door, landed: false, recorded: false })).toBe('recorded_skate');
    expect(sheetOpenEntry({ door, landed: false, recorded: true })).toBeNull();
  });

  it('never double-counts a door that recorded itself', () => {
    expect(
      sheetOpenEntry({ door: { kind: 'edit', reportId: 'r' }, landed: true, recorded: true }),
    ).toBeNull();
    expect(sheetOpenEntry({ door: { kind: 'none' }, landed: true, recorded: false })).toBeNull();
  });

  it('counts an edit wherever it came from', () => {
    for (const landed of [true, false]) {
      expect(
        sheetOpenEntry({ door: { kind: 'edit', reportId: 'r' }, landed, recorded: false }),
      ).toBe('edit');
    }
  });

  it('leaves an in-app new sheet to its door, and attributes a landed one', () => {
    expect(sheetOpenEntry({ door: { kind: 'new' }, landed: false, recorded: false })).toBeNull();
    expect(
      sheetOpenEntry({ door: { kind: 'new', waterBodyId: 'b' }, landed: false, recorded: false }),
    ).toBeNull();
    expect(
      sheetOpenEntry({ door: { kind: 'new', waterBodyId: 'b' }, landed: true, recorded: false }),
    ).toBe('water_body');
    expect(sheetOpenEntry({ door: { kind: 'new' }, landed: true, recorded: false })).toBe(
      'deep_link',
    );
  });
});

describe('leaving a sheet', () => {
  const sheet = openSheet();
  const dirty = { ...sheet, dirty: true };
  const edit = { ...sheet, mode: { kind: 'edit' as const, reportId: 'r' } };
  const sent = { id: sheet.draftId, status: 'creating' } as never;
  const report = { idempotencyKey: 'k', photos: [], sentPinIds: ['pin-1'] };
  const pinsOut = { id: sheet.draftId, status: 'error', reports: [report] } as never;
  const noPins = {
    id: sheet.draftId,
    status: 'error',
    reports: [{ ...report, sentPinIds: [] }],
  } as never;
  const spot = { key: 'k', hazardId: 'h1' };
  const spotOut = {
    ...sheet,
    reports: sheet.reports.map((r) => ({ ...r, accidentSpot: spot })),
  } as unknown as typeof sheet;

  const asks = (over: Partial<Parameters<typeof leaveAsks>[0]>) =>
    leaveAsks({
      sheet: dirty,
      attempt: null,
      persistedAt: 5,
      fileComing: false,
      sending: false,
      ...over,
    });

  it('finds work in a touched draft, a Post that went out, pins on the map (B07), and a file on its way', () => {
    expect(sheetHasWork(sheet, null, false)).toBe(false);
    expect(sheetHasWork(dirty, null, false)).toBe(true);
    expect(sheetHasWork(sheet, sent, false)).toBe(true);
    expect(sheetHasWork(sheet, pinsOut, false)).toBe(true);
    expect(sheetHasWork(sheet, noPins, false)).toBe(false);
    expect(sheetHasWork(sheet, null, true)).toBe(true);
  });

  it('asks nothing with no sheet, nor over an untouched one', () => {
    expect(asks({ sheet: null })).toBe('nothing');
    expect(asks({ sheet })).toBe('nothing');
    expect(asks({ sheet, persistedAt: null })).toBe('nothing');
    expect(asks({ sheet: edit, persistedAt: null })).toBe('nothing');
  });

  it('asks whether to keep a new report with something in it', () => {
    expect(asks({})).toBe('keep');
    expect(asks({ sheet, attempt: sent })).toBe('keep');
    expect(asks({ sheet, attempt: pinsOut })).toBe('keep');
    expect(asks({ sheet, fileComing: true })).toBe('keep');
  });

  it('asks nothing of a Post on its way out', () => {
    expect(asks({ sending: true })).toBe('nothing');
    expect(asks({ sending: true, persistedAt: null })).toBe('nothing');
  });

  it('asks whether to lose what nothing would keep', () => {
    expect(asks({ persistedAt: null })).toBe('lose');
    expect(asks({ sheet, persistedAt: null, fileComing: true })).toBe('lose');
    expect(asks({ sheet: { ...edit, dirty: true } })).toBe('lose');
  });

  it('says a spot is on the map for a new report, and leaves an edit’s to the published one', () => {
    expect(sheetPinsOut(sheet, null)).toBe(false);
    expect(sheetPinsOut(spotOut, null)).toBe(true);
    expect(sheetPinsOut({ ...spotOut, mode: edit.mode }, null)).toBe(false);
    expect(sheetPinsOut(sheet, pinsOut)).toBe(true);
  });

  it('says so of a hazard drawn in the report, and of the one report that has it', () => {
    const [report] = sheet.reports;
    if (report === undefined) throw new Error('no report');
    const drew = {
      ...report,
      sheet: sheetReducer(report.sheet, { type: 'setScalar', key: 'hazardIds', value: ['h1'] }),
    };
    expect(reportPinsOut(report, null)).toBe(false);
    expect(reportPinsOut(drew, null)).toBe(true);
    expect(sheetPinsOut({ ...sheet, reports: [report, drew] }, null)).toBe(true);
    expect(sheetHasWork({ ...sheet, reports: [drew] }, null, false)).toBe(true);
    const sentPins = { id: sheet.draftId, reports: [{ sentPinIds: ['p'], photos: [] }] };
    const attempt = (id: string) =>
      ({ ...sentPins, reports: [{ ...sentPins.reports[0], id }] }) as never;
    expect(reportPinsOut(report, attempt(report.id))).toBe(true);
    expect(reportPinsOut(report, attempt('another'))).toBe(false);
  });
});

describe('the abandonment marker', () => {
  it('parses only a marker', () => {
    expect(parseAbandonMarker(null)).toBeNull();
    expect(parseAbandonMarker('not json')).toBeNull();
    expect(parseAbandonMarker('null')).toBeNull();
    expect(parseAbandonMarker('{"draftId":1,"sectionsAnswered":2}')).toBeNull();
    expect(parseAbandonMarker('{"draftId":"d","sectionsAnswered":3}')).toEqual({
      draftId: 'd',
      sectionsAnswered: 3,
    });
  });

  it('counts an abandonment only when the draft did not come back', () => {
    const marker = { draftId: mint(), sectionsAnswered: 4 };
    expect(settleAbandonMarker(null, null)).toBeNull();
    expect(settleAbandonMarker(marker, marker.draftId)).toBeNull();
    expect(settleAbandonMarker(marker, null)).toEqual({ sectionsAnswered: 4 });
    expect(settleAbandonMarker(marker, 'another')).toEqual({ sectionsAnswered: 4 });
  });
});
