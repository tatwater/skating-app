import { seasonOf } from '@skating/core';
import { describe, expect, it } from 'vitest';

import {
  at,
  ITEM_ALERT,
  ITEM_DELETED,
  ITEM_ERASED,
  ITEM_FLAGGED,
  ITEM_FLAGS_HOLD,
  ITEM_HAZARD,
  ITEM_HAZARD_UP,
  ITEM_HIDDEN,
  ITEM_MERGED,
  ITEM_PHOTO,
  ITEM_POST,
  ITEM_RESTORED,
  ITEM_UNDO_GONE,
  ITEM_WITHDRAWN,
  NOW,
} from './recordFixtures';
import { appHref, consoleHref, type OpensCan, type OpensRow, opensOf } from './recordLinks';
import type { ItemRead } from './recordModel';

/**
 * Where an item on the record opens (8.10): its lake first, then where the item itself opens, then
 * its open flags — console pages in place only where the viewer may open them, the skater app's
 * pages only for what it shows.
 */

const ALL: OpensCan = { body: true, people: true, inbox: true };
const NONE: OpensCan = { body: false, people: false, inbox: false };
// The fixtures' instants are built in the machine's zone (`recordFixtures.at`), so their days are
// read in it too: CI runs this suite in several zones, and a fixed one would move them a day.
const TZ = undefined;

const rows = (item: ItemRead, can: OpensCan = ALL) => opensOf(item, can, NOW, TZ);
const row = (item: ItemRead, key: string, can: OpensCan = ALL) =>
  rows(item, can).find((r) => r.key === key) as OpensRow;
const keys = (item: ItemRead) => rows(item).map((r) => r.key);
const bodyOf = (name: string) => `body-${name}`;

describe('consoleHref', () => {
  it('a body, its tab and lit pin, and its way back', () => {
    expect(consoleHref({ kind: 'body', bodyId: 'b1' })).toBe('/admin/body/b1');
    expect(consoleHref({ kind: 'body', bodyId: 'b1', tab: 'hazards', lit: 'hazard:h1' })).toBe(
      '/admin/body/b1?tab=hazards&lit=hazard%3Ah1',
    );
    expect(consoleHref({ kind: 'body', bodyId: 'b1' }, '/admin/people/u1?record=x')).toBe(
      '/admin/body/b1?from=%2Fadmin%2Fpeople%2Fu1%3Frecord%3Dx',
    );
  });

  it('a person never carries a way back: theirs is the People list', () => {
    expect(consoleHref({ kind: 'person', userId: 'u 2' }, '/admin/people/u1')).toBe(
      '/admin/people/u%202',
    );
  });

  it('the Inbox opens the item gathering a flag', () => {
    expect(consoleHref({ kind: 'inbox', flagId: 'f1' })).toBe('/admin/inbox?item=flag%3Af1');
    expect(consoleHref({ kind: 'inbox', flagId: 'f1' }, '/admin/people/u1')).toBe(
      '/admin/inbox?item=flag%3Af1&from=%2Fadmin%2Fpeople%2Fu1',
    );
  });

  it('the skater app’s pages', () => {
    expect(appHref('report', 'r1')).toBe('/report/r1');
    expect(appHref('hazard', 'h/1')).toBe('/hazard/h%2F1');
  });
});

describe('a Report', () => {
  it('opens on its lake in Body, and in the app only while it is up', () => {
    expect(row(ITEM_RESTORED, 'lake')).toEqual({
      key: 'lake',
      label: 'Lake',
      title: 'Mascoma Lake',
      sub: null,
      off: false,
      go: {
        kind: 'console',
        to: { kind: 'body', bodyId: bodyOf('Mascoma Lake') },
        label: 'Open in Body',
      },
    });
    const self = row(ITEM_RESTORED, 'self');
    expect(self.title).toMatch(/^Sun 4 Oct · Drilled off the town beach/);
    expect(self.sub).toBeNull();
    expect(self.go).toEqual({ kind: 'app', href: '/report/r4oct', label: 'Open the report' });
  });

  it('a hidden one says why the app doesn’t show it, and draws no app link', () => {
    const self = row(ITEM_HIDDEN, 'self');
    expect(self.sub).toBe('Hidden, so the app doesn’t show it');
    expect(self.go).toBeNull();
  });

  it('one its author deleted says so', () => {
    const deleted = {
      ...ITEM_HIDDEN,
      published: { ...(ITEM_HIDDEN.published as object), moderationStatus: 'removed' },
      authorDeletedAt: at(10, 12),
    } as unknown as ItemRead;
    expect(row(deleted, 'self').sub).toBe('Deleted, so the app doesn’t show it');
  });

  it('one without words keeps only its day', () => {
    const bare = {
      ...ITEM_RESTORED,
      content: { ...(ITEM_RESTORED.content as object), text: '  ' },
    } as unknown as ItemRead;
    expect(row(bare, 'self').title).toBe('Sun 4 Oct');
  });

  it('erased: the lake still opens; its own row is dimmed, with nothing to open', () => {
    expect(row(ITEM_ERASED, 'lake')).toMatchObject({ title: 'Crystal Lake', off: false });
    expect(row(ITEM_ERASED, 'self')).toEqual({
      key: 'self',
      label: 'Report',
      title: 'Erased · nothing left to open',
      sub: null,
      off: true,
      go: null,
    });
  });
});

describe('a Post', () => {
  it('opens on its lake and through each of its Reports — no page of its own', () => {
    expect(keys(ITEM_POST)).toEqual(['lake', 'report:m1', 'report:m2', 'report:m3']);
    expect(row(ITEM_POST, 'report:m1')).toMatchObject({
      label: 'Report',
      title: 'Sat 26 Sep · Mascoma Lake',
      sub: 'Hidden, so the app doesn’t show it',
      go: null,
    });
    expect(row(ITEM_POST, 'report:m2').sub).toBe('Removed, so the app doesn’t show it');
  });

  it('a Report the pane didn’t read keeps its link; one erased is dimmed; one without a day is named', () => {
    const post = {
      ...ITEM_POST,
      opens: {
        ...ITEM_POST.opens,
        reports: [
          { id: 'm1', at: null, status: null, waterBodyName: null },
          { id: 'm2', at: null, status: 'gone', waterBodyName: null },
        ],
      },
    } as unknown as ItemRead;
    expect(row(post, 'report:m1')).toMatchObject({
      title: 'A report',
      sub: null,
      go: { kind: 'app', href: '/report/m1', label: 'Open the report' },
    });
    expect(row(post, 'report:m2')).toMatchObject({
      title: 'Erased · nothing left to open',
      off: true,
      go: null,
    });
  });

  it('erased with its Reports gone: its own row says so', () => {
    const erased = {
      ...ITEM_POST,
      content: null,
      published: null,
      opens: { ...ITEM_POST.opens, reports: [] },
    } as unknown as ItemRead;
    expect(row(erased, 'self')).toMatchObject({
      label: 'Post',
      title: 'Erased · nothing left to open',
      off: true,
    });
  });
});

describe('a photo', () => {
  it('opens through the Report it was on', () => {
    expect(keys(ITEM_PHOTO)).toEqual(['lake', 'report:rphoto']);
    expect(row(ITEM_PHOTO, 'report:rphoto').go).toEqual({
      kind: 'app',
      href: '/report/rphoto',
      label: 'Open the report',
    });
  });
});

describe('a comment', () => {
  it('opens on its lake, the Report it was on, and that Report’s author in People', () => {
    expect(keys(ITEM_DELETED)).toEqual(['lake', 'report:rluc', 'author']);
    expect(row(ITEM_DELETED, 'report:rluc')).toMatchObject({
      label: 'On',
      title: 'Luc Pelletier’s report · Sun 20 Sep',
      go: { kind: 'app', href: '/report/rluc' },
    });
    expect(row(ITEM_DELETED, 'author')).toEqual({
      key: 'author',
      label: 'Author',
      title: 'Luc Pelletier',
      person: { name: 'Luc Pelletier', src: null },
      sub: null,
      off: false,
      go: {
        kind: 'console',
        to: { kind: 'person', userId: ITEM_DELETED.reportAuthor?.userId },
        label: 'Open in People',
      },
    });
  });

  it('a Report since erased is dimmed; an author with no name is their username', () => {
    expect(row(ITEM_UNDO_GONE, 'report:rguess')).toMatchObject({
      label: 'On',
      title: 'Erased · nothing left to open',
      off: true,
    });
    const nameless = {
      ...ITEM_DELETED,
      reportAuthor: {
        ...ITEM_DELETED.reportAuthor,
        displayName: null,
        username: null,
      },
    } as unknown as ItemRead;
    expect(row(nameless, 'author').title).toBe('Not recorded yet');
    expect(row(nameless, 'report:rluc').title).toBe('Sun 20 Sep · Lake Morey');
  });

  it('no Report and no author read: only its lake', () => {
    const lone = {
      ...ITEM_DELETED,
      reportAuthor: null,
      opens: { ...ITEM_DELETED.opens, reports: [] },
    } as unknown as ItemRead;
    expect(keys(lone)).toEqual(['lake']);
  });
});

describe('a hazard', () => {
  it('opens on its lake’s Hazards tab with its pin lit; hidden, not in the app', () => {
    expect(row(ITEM_HAZARD, 'lake')).toMatchObject({
      sub: 'Its Hazards tab, this pin selected',
      go: {
        to: {
          kind: 'body',
          bodyId: bodyOf('Mascoma Lake'),
          tab: 'hazards',
          lit: 'hazard:hz_pressure',
        },
      },
    });
    expect(row(ITEM_HAZARD, 'self')).toMatchObject({
      label: 'Hazard',
      title: 'Pressure ridge · North Bay',
      sub: 'Hidden, so the app doesn’t show it',
      go: null,
    });
  });

  it('up, it opens in the app', () => {
    expect(row(ITEM_HAZARD_UP, 'self').go).toEqual({
      kind: 'app',
      href: '/hazard/hz_pressure',
      label: 'Open the hazard',
    });
  });

  it('a past winter’s pin is named by its winter; one with no type or bay is a hazard', () => {
    const old = at(2, 1, 12, 0, 2025);
    const past = {
      ...ITEM_HAZARD,
      published: { ...(ITEM_HAZARD.published as object), subAreaName: ' ', type: undefined },
      content: { at: old, title: null, text: null },
    } as unknown as ItemRead;
    expect(seasonOf(old)).not.toBe(seasonOf(NOW));
    const go = row(past, 'lake').go;
    expect(go?.kind === 'console' && go.to.kind === 'body' && go.to.lit).toBe(
      `hazard:${seasonOf(old)}.hz_pressure`,
    );
    expect(row(past, 'self').title).toBe('Hazard');
  });

  it('erased: the lake opens without a pin; its own row is dimmed', () => {
    const erased = { ...ITEM_HAZARD, content: null, published: null } as unknown as ItemRead;
    expect(row(erased, 'lake')).toMatchObject({
      sub: null,
      go: { to: { kind: 'body', bodyId: bodyOf('Mascoma Lake') } },
    });
    expect(row(erased, 'self')).toMatchObject({ label: 'Hazard', off: true });
  });
});

describe('an access alert', () => {
  it('opens on its lake’s Access tab at its put-in — and nowhere else', () => {
    expect(keys(ITEM_ALERT)).toEqual(['lake']);
    expect(row(ITEM_ALERT, 'lake')).toMatchObject({
      sub: 'Its Access tab · Town beach',
      go: { to: { kind: 'body', tab: 'access', lit: 'putIn:pi_town' } },
    });
  });

  it('on a body since merged: the survivor, with what it was on; an unnamed lot', () => {
    expect(row(ITEM_MERGED, 'lake')).toMatchObject({
      title: 'Mascoma Lake',
      sub: 'Was on Mascoma Lake (east basin), since merged into it · Its Access tab, at its lot',
      go: { to: { kind: 'body', tab: 'access', lit: 'lot:lot_route4' } },
    });
  });

  it('with no put-in or lot recorded: the Access tab alone', () => {
    const nowhere = {
      ...ITEM_ALERT,
      opens: { ...ITEM_ALERT.opens, alertAt: null },
    } as unknown as ItemRead;
    expect(row(nowhere, 'lake')).toMatchObject({
      sub: 'Its Access tab',
      go: { to: { kind: 'body', bodyId: bodyOf('Mascoma Lake'), tab: 'access' } },
    });
    const unnamedPutIn = {
      ...ITEM_ALERT,
      opens: { ...ITEM_ALERT.opens, alertAt: { kind: 'putIn', id: 'p', name: null } },
    } as unknown as ItemRead;
    expect(row(unnamedPutIn, 'lake').sub).toBe('Its Access tab, at its put-in');
  });
});

describe('the lake', () => {
  it('none recorded: dimmed, nothing to open', () => {
    expect(row(ITEM_UNDO_GONE, 'lake')).toEqual({
      key: 'lake',
      label: 'Lake',
      title: 'Not recorded yet',
      sub: null,
      off: true,
      go: null,
    });
  });

  it('a body with no name is not recorded, and still opens', () => {
    const nameless = {
      ...ITEM_RESTORED,
      opens: { ...ITEM_RESTORED.opens, body: { id: 'b9', name: null, mergedFrom: null } },
    } as unknown as ItemRead;
    expect(row(nameless, 'lake')).toMatchObject({
      title: 'Not recorded yet',
      go: { to: { kind: 'body', bodyId: 'b9' } },
    });
  });
});

describe('open flags', () => {
  it('one Inbox link for all of them, with their count', () => {
    expect(row(ITEM_FLAGGED, 'flags')).toEqual({
      key: 'flags',
      label: 'Flags',
      title: '3 open on this report',
      sub: null,
      off: false,
      go: {
        kind: 'console',
        to: { kind: 'inbox', flagId: 'flag-open-1' },
        label: 'Open in Inbox',
      },
    });
  });

  it('on something its author deleted, they hold its erasure', () => {
    expect(row(ITEM_FLAGS_HOLD, 'flags')).toMatchObject({
      title: '2 open on this comment',
      sub: 'They hold its erasure until they’re decided',
    });
  });

  it('past the read’s cap they are a floor', () => {
    const many = {
      ...ITEM_FLAGGED,
      opens: { ...ITEM_FLAGGED.opens, flags: { count: 50, capped: true, flagId: 'f' } },
    } as unknown as ItemRead;
    expect(row(many, 'flags').title).toBe('50+ open on this report');
  });

  it('none open: no row', () => {
    expect(keys(ITEM_RESTORED)).not.toContain('flags');
    expect(keys(ITEM_WITHDRAWN)).not.toContain('flags');
  });
});

describe('what the viewer may open', () => {
  it('a console page the viewer can’t open keeps its words and draws no link', () => {
    for (const r of [
      row(ITEM_DELETED, 'lake', NONE),
      row(ITEM_DELETED, 'author', NONE),
      row(ITEM_FLAGGED, 'flags', NONE),
    ]) {
      expect(r.title).not.toBe('');
      expect(r.go).toBeNull();
    }
    // The flags' count still stands.
    expect(row(ITEM_FLAGGED, 'flags', NONE).title).toBe('3 open on this report');
  });

  it('the skater app’s pages need no console read', () => {
    expect(row(ITEM_RESTORED, 'self', NONE).go?.kind).toBe('app');
  });

  it('what the server left out is never linked, whatever the viewer’s rights say', () => {
    // The server's answer to a viewer without Body or the Inbox: the lake by name, no id or flag.
    const item: ItemRead = {
      ...ITEM_FLAGGED,
      opens: {
        ...ITEM_FLAGGED.opens,
        body: { id: null, name: 'Mascoma Lake', mergedFrom: null },
        flags: { ...ITEM_FLAGGED.opens.flags, flagId: null },
      },
    };
    expect(row(item, 'lake')).toMatchObject({ title: 'Mascoma Lake', off: false, go: null });
    expect(row(item, 'flags')).toMatchObject({ title: '3 open on this report', go: null });
  });
});
