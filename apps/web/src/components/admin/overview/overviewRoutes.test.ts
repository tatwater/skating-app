import {
  type Capability,
  HEALTH_FAMILY_OF,
  HEALTH_FAMILY_PAGE,
  listingOf,
  RETENTION_JOBS,
  RUN_LISTING,
} from '@skating/core';
import { describe, expect, it } from 'vitest';
import { routerTarget } from '@/lib/routerTarget';
import { taskLaneById } from '../corpus/taskLanes';
import { analyticsSearchValidator } from '../machinery/analytics/analyticsSearch';
import { CAMS_PATH, validateCamsSearch } from '../machinery/camsSearch';
import { familySearchValidator } from '../machinery/family/familySearch';
import { validateHealthSearch } from '../machinery/healthSearch';
import { validateImagerySearch } from '../machinery/imagerySearch';
import { notificationsSearchValidator } from '../machinery/notifications/notificationsSearch';
import { rolloversSearchValidator } from '../machinery/rollovers/rolloversSearch';
import { validateWeatherSearch } from '../machinery/weatherSearch';
import { modeAt, usesOldShell } from '../shell/consoleNav';
import { type ActionRow, CORPUS_TASKS, type CorpusTask, INBOX_LANES } from './overviewData';
import { cronPath, IMAGERY_TAB_OF, type OverviewTarget, overviewHref } from './overviewLinks';

import { consolePathFor, feedTargetPath } from './overviewRoutes';

/** Every target type the audit trail writes — the compile fails if the server adds one. */
const TARGET_TYPES = [
  'report',
  'post',
  'comment',
  'photo',
  'user',
  'waterbody',
  'contentFlag',
  'hazard',
  'bodyFeature',
  'waterBodySubArea',
  'hazardRecurrence',
  'putIn',
  'parkingArea',
  'accessAlert',
  'waterBodyRequest',
  'bodyLandmark',
  'corpusPlaceName',
  'supportTicket',
  'importRun',
  'imagerySeason',
  'cronJob',
  'corpusTask',
  'ledgerInvoice',
  'ledgerRate',
  'skatingGroup',
  'lakeCam',
] as const satisfies readonly ActionRow['targetType'][];
const allListed: Exclude<ActionRow['targetType'], (typeof TARGET_TYPES)[number]> extends never
  ? true
  : false = true;

/** The audit targets only Machinery opens. */
const MACHINERY: ReadonlySet<string> = new Set([
  'importRun',
  'imagerySeason',
  'cronJob',
  'ledgerInvoice',
  'ledgerRate',
  'skatingGroup',
]);

/** The audit targets hung on a body: each opens its body's console once the read names it. */
const ON_BODY: ReadonlySet<string> = new Set([
  'waterBodySubArea',
  'putIn',
  'parkingArea',
  'accessAlert',
  'bodyLandmark',
  'lakeCam',
]);

/** The audit targets the Inbox opens: an ask, a ticket, a flag's item, a decision on content. */
const INBOX_TARGETS = new Set([
  'waterBodyRequest',
  'supportTicket',
  'contentFlag',
  'report',
  'post',
  'comment',
  'photo',
  'hazard',
]);

const PEOPLE_LISTS = ['staff', 'new', 'suspended', 'banned', 'leaving'] as const;

describe('Home’s links, until the new modes land', () => {
  const targets: OverviewTarget[] = [
    { kind: 'inbox' },
    ...INBOX_LANES.map((lane) => ({ kind: 'inbox', lane }) as const),
    { kind: 'machinery' },
    { kind: 'body', id: 'k1/7' },
  ];

  it.each(targets)(
    'sends %o to an old page still standing, or a mode that has landed',
    (target) => {
      const path = consolePathFor(target) as string;
      expect(path).not.toBeNull();
      if (target.kind === 'body') expect(modeAt(path)?.id).toBe('corpus');
      // Machinery has landed (B01-8a): its card's foot opens the mode, never the old Imports page.
      else if (target.kind === 'machinery') expect(modeAt(path)?.id).toBe('machinery');
      // Every Inbox lane is the Inbox's now (B01-5e and B01-5f retired the last old pages).
      else if (target.kind === 'inbox') expect(modeAt(routerTarget(path).to)?.id).toBe('inbox');
      else expect(usesOldShell(path)).toBe(true);
    },
  );

  /**
   * Each Corpus row, task by task: a lane built opens in the Corpus mode (`?lane=`), every other
   * still opens the old page that does its work — never the library's default lane (D293). The
   * table pins the whole list, so a lane that lands (7b–7d) moves its row here, and the last PR
   * drops the old-page half.
   */
  const CORPUS_PATHS: Record<CorpusTask | 'none', string | null> = {
    none: '/admin/corpus?lane=duplicates',
    duplicates: '/admin/corpus?lane=duplicates',
    nameConflicts: '/admin/corpus?lane=name-conflicts',
    classConflicts: '/admin/corpus?lane=class-conflicts',
    orphanBays: '/admin/corpus?lane=orphan-bays',
    chordRefits: '/admin/corpus?lane=chord-refits',
    placeNames: '/admin/corpus?lane=place-names',
    // The Pre-Season Pass's row (B01-7d): its first lane, unless the row names another.
    preIcePass: '/admin/corpus?lane=recurrence',
    enrichment: '/admin/corpus?curation=enrichment',
  };
  it.each(Object.entries(CORPUS_PATHS))('opens the Corpus row %s at %s', (task, path) => {
    const target: OverviewTarget =
      task === 'none' ? { kind: 'corpus' } : { kind: 'corpus', task: task as CorpusTask };
    expect(consolePathFor(target)).toBe(path);
    // No page yet (chord re-fits, enrichment): drawn as text.
    if (path === null) return;
    const { to } = routerTarget(path);
    if (path.startsWith('/admin/corpus')) {
      expect(modeAt(to)?.id).toBe('corpus');
      const search = routerTarget(path).search;
      if (task === 'enrichment') {
        // The library with *Awaiting enrichment* applied (its facet), not a task lane.
        expect(search).toEqual({ curation: 'enrichment' });
      } else {
        // …at a lane the route keeps (built), never the library's default.
        expect(taskLaneById(search?.lane as string)).not.toBeNull();
      }
    } else {
      expect(usesOldShell(path)).toBe(true);
    }
  });

  it('lists every Corpus task in its table', () => {
    expect(Object.keys(CORPUS_PATHS).sort()).toEqual([...CORPUS_TASKS, 'none'].sort());
  });

  it.each([
    { kind: 'people' },
    ...PEOPLE_LISTS.map((list) => ({ kind: 'people', list }) as const),
  ] as const)('sends %o to People, which has landed', (target) => {
    const { to } = routerTarget(consolePathFor(target) as string);
    expect(modeAt(to)?.id).toBe('people');
  });

  it('opens each People list as its lane, the default as no param', () => {
    expect(consolePathFor({ kind: 'people' })).toBe('/admin/people');
    expect(consolePathFor({ kind: 'people', list: 'new' })).toBe('/admin/people?lane=newest');
    expect(consolePathFor({ kind: 'people', list: 'staff' })).toBe('/admin/people?lane=staff');
  });

  it('hands the router a path and its query apart', () => {
    expect(routerTarget('/admin/flags')).toEqual({ to: '/admin/flags' });
    expect(routerTarget('/admin/people?lane=banned')).toEqual({
      to: '/admin/people',
      search: { lane: 'banned' },
    });
  });

  it('sends the lanes to the pages that work them', () => {
    expect(consolePathFor({ kind: 'inbox' })).toBe('/admin/inbox');
    expect(consolePathFor({ kind: 'inbox', lane: 'safety' })).toBe('/admin/inbox?lane=safety');
    expect(consolePathFor({ kind: 'inbox', lane: 'contentFlags' })).toBe(
      '/admin/inbox?lane=contentFlags',
    );
    expect(consolePathFor({ kind: 'inbox', lane: 'accessReports' })).toBe(
      '/admin/inbox?lane=accessReports',
    );
    expect(consolePathFor({ kind: 'inbox', lane: 'support' })).toBe('/admin/inbox?lane=support');
    expect(consolePathFor({ kind: 'inbox', lane: 'placesAsked' })).toBe(
      '/admin/inbox?lane=placesAsked',
    );
    expect(consolePathFor({ kind: 'inbox', lane: 'requests' })).toBe('/admin/inbox?lane=requests');
    expect(consolePathFor({ kind: 'inbox', lane: 'drawnBodies' })).toBe(
      '/admin/inbox?lane=drawnBodies',
    );
    expect(consolePathFor({ kind: 'corpus', task: 'placeNames' })).toBe(
      '/admin/corpus?lane=place-names',
    );
    expect(consolePathFor({ kind: 'corpus', task: 'duplicates' })).toBe(
      '/admin/corpus?lane=duplicates',
    );
    expect(consolePathFor({ kind: 'corpus' })).toBe('/admin/corpus?lane=duplicates');
  });

  it('opens a most-reported body in its Body console, the id escaped', () => {
    expect(consolePathFor({ kind: 'body', id: 'k1/7' })).toBe('/admin/body/k1%2F7');
  });

  it('opens Machinery, and an import row its run, where the stories’ fallback map does', () => {
    expect(consolePathFor({ kind: 'machinery' })).toBe('/admin/machinery/health');
    expect(consolePathFor({ kind: 'machinery', run: 'k1/7' })).toBe(
      '/admin/machinery/corpus?run=k1%2F7',
    );
    const run = routerTarget(consolePathFor({ kind: 'machinery', run: 'k1/7' }) as string);
    expect(run).toEqual({ to: '/admin/machinery/corpus', search: { run: 'k1/7' } });
    expect(modeAt(run.to)?.id).toBe('machinery');
    // The two link maps agree: the app's and the one a page without a router falls back to.
    for (const to of [
      { kind: 'machinery' },
      { kind: 'machinery', run: 'k1/7' },
      { kind: 'machinery', run: 'k1/7', listedIn: 'enrichment' },
      { kind: 'machinery', run: 'k1/7', listedIn: null },
    ] as const) {
      expect(consolePathFor(to)).toBe(overviewHref(to));
    }
  });

  it('opens a run on the Machinery page it lists on: Enrichment’s, or Corpus’s for a pass', () => {
    const enrichment = consolePathFor({ kind: 'machinery', run: 'k1/7', listedIn: 'enrichment' });
    expect(enrichment).toBe('/admin/machinery/enrichment?run=k1%2F7');
    expect(routerTarget(enrichment as string)).toEqual({
      to: '/admin/machinery/enrichment',
      search: { run: 'k1/7' },
    });
    expect(consolePathFor({ kind: 'machinery', run: 'k1', listedIn: 'corpus' })).toBe(
      '/admin/machinery/corpus?run=k1',
    );
    expect(consolePathFor({ kind: 'machinery', run: 'k1', listedIn: null })).toBe(
      '/admin/machinery/corpus?run=k1',
    );
  });

  it('opens the Cost ledger', () => {
    expect(consolePathFor({ kind: 'ledger' })).toBe('/admin/machinery/ledger');
  });
});

describe('the audit feed’s rows', () => {
  it('lists every target type the trail writes', () => {
    expect(allListed).toBe(true);
  });

  it.each(TARGET_TYPES)(
    'opens a %s on an old page still standing, or a mode that has landed',
    (type) => {
      // A thing hung on a body opens with its body named (`bodyId`, B01-7b).
      const path = feedTargetPath({
        type,
        id: 'k1/7',
        label: 'x',
        ...(ON_BODY.has(type) ? { bodyId: 'k1body' } : {}),
      }) as string;
      expect(path).not.toBeNull();
      if (
        type === 'waterbody' ||
        type === 'corpusPlaceName' ||
        type === 'corpusTask' ||
        type === 'bodyFeature' ||
        type === 'hazardRecurrence' ||
        ON_BODY.has(type)
      )
        expect(modeAt(routerTarget(path).to)?.id).toBe('corpus');
      else if (type === 'user') expect(modeAt(path)?.id).toBe('people');
      else if (MACHINERY.has(type)) {
        expect(modeAt(routerTarget(path).to)?.id).toBe('machinery');
      } else if (INBOX_TARGETS.has(type)) expect(modeAt(routerTarget(path).to)?.id).toBe('inbox');
      else expect(usesOldShell(path)).toBe(true);
    },
  );

  it('opens a body or a person on its own page, the id escaped', () => {
    expect(feedTargetPath({ type: 'waterbody', id: 'k1/7', label: 'Lake' })).toBe(
      '/admin/body/k1%2F7',
    );
    expect(feedTargetPath({ type: 'user', id: 'k1/7', label: 'Rob' })).toBe('/admin/people/k1%2F7');
  });

  it('opens a bay, landmark, put-in, lot or access alert in its body’s console, never the retired list', () => {
    const at = (type: string) => feedTargetPath({ type, id: 'k1/7', label: 'x', bodyId: 'k1body' });
    expect(at('waterBodySubArea')).toBe('/admin/body/k1body?lit=bay%3Ak1%2F7');
    expect(at('bodyLandmark')).toBe('/admin/body/k1body?tab=places&lit=landmark%3Ak1%2F7');
    for (const type of ['putIn', 'parkingArea', 'accessAlert'])
      expect(at(type)).toBe('/admin/body/k1body?tab=access');
    // The read names no body: no link, never the old water list (retired, B01-7b).
    for (const type of ON_BODY) expect(feedTargetPath({ type, id: 'k1/7', label: 'x' })).toBeNull();
  });

  it('opens a pattern on its own item in the Recurrence lane (B01-7d, GR48)', () => {
    const path = feedTargetPath({ type: 'hazardRecurrence', id: 'k1hr7', label: 'x' }) as string;
    expect(path).toBe('/admin/corpus?lane=recurrence&item=pattern%3Ak1hr7');
    expect(routerTarget(path).search).toEqual({ lane: 'recurrence', item: 'pattern:k1hr7' });
    expect(taskLaneById(routerTarget(path).search?.lane as string)).not.toBeNull();
  });

  it('opens the pass’s row at the lane and tab it names, in both link maps (B01-7d)', () => {
    const to: OverviewTarget = { kind: 'corpus', task: 'preIcePass', lane: 'promotion' };
    expect(consolePathFor(to)).toBe('/admin/corpus?lane=promotion');
    expect(overviewHref(to)).toBe('/admin/corpus?lane=promotion');
    const done: OverviewTarget = {
      kind: 'corpus',
      task: 'preIcePass',
      lane: 'recurrence',
      tab: 'promoted',
    };
    expect(consolePathFor(done)).toBe('/admin/corpus?lane=recurrence&tab=promoted');
    expect(overviewHref(done)).toBe('/admin/corpus?lane=recurrence&tab=promoted');
    expect(routerTarget(consolePathFor(done) as string).search).toEqual({
      lane: 'recurrence',
      tab: 'promoted',
    });
  });

  it('opens a place name on its own item in the Place names lane (B01-7c)', () => {
    const path = feedTargetPath({ type: 'corpusPlaceName', id: 'k1pn7', label: 'x' }) as string;
    expect(path).toBe('/admin/corpus?lane=place-names&item=placeName%3Ak1pn7');
    expect(routerTarget(path).search).toEqual({ lane: 'place-names', item: 'placeName:k1pn7' });
    expect(taskLaneById(routerTarget(path).search?.lane as string)).not.toBeNull();
  });

  it('opens a known feature on its own item in the Known features lane (B01-7d, GR48)', () => {
    const path = feedTargetPath({ type: 'bodyFeature', id: 'k1bf7', label: 'x' }) as string;
    expect(path).toBe('/admin/corpus?lane=known-features&item=feature%3Ak1bf7');
    expect(routerTarget(path).search).toEqual({ lane: 'known-features', item: 'feature:k1bf7' });
  });

  it('opens a flag on its own Inbox item, and a decision on content in the Decided lane', () => {
    expect(feedTargetPath({ type: 'contentFlag', id: 'jd7flag1', label: 'x' })).toBe(
      '/admin/inbox?item=flag%3Ajd7flag1',
    );
    for (const type of ['report', 'post', 'comment', 'photo', 'hazard'] as const)
      expect(feedTargetPath({ type, id: 'jd7c1', label: 'x' })).toBe('/admin/inbox?lane=decided');
  });

  it('opens a run on its own page in Machinery › Corpus when the row doesn’t say, the id escaped', () => {
    expect(feedTargetPath({ type: 'importRun', id: 'k1/7', label: 'x' })).toBe(
      '/admin/machinery/corpus?run=k1%2F7',
    );
  });

  it.each(Object.keys(RUN_LISTING))(
    'opens a finished %s run on the page core lists it on, and its pass on Corpus',
    (kind) => {
      const path = feedTargetPath({
        type: 'importRun',
        id: 'k1',
        label: 'x',
        listedIn: listingOf(kind, false),
      });
      expect(path).toBe(`/admin/machinery/${RUN_LISTING[kind]}?run=k1`);
      expect(modeAt(routerTarget(path as string).to)?.id).toBe('machinery');
      expect(
        feedTargetPath({
          type: 'importRun',
          id: 'k1',
          label: 'x',
          listedIn: listingOf(kind, true),
        }),
      ).toBe('/admin/machinery/corpus?run=k1');
    },
  );

  it('opens a season’s imagery on Machinery › Imagery', () => {
    expect(feedTargetPath({ type: 'imagerySeason', id: '2026-27', label: 'x' })).toBe(
      '/admin/machinery/imagery',
    );
  });

  it('opens a cron run now where it is looked after: its family’s page, else Health’s drawer on it', () => {
    expect(
      feedTargetPath({ type: 'cronJob', id: 'append daily weather archive', label: 'x' }),
    ).toBe('/admin/machinery/weather?job=append+daily+weather+archive');
    expect(feedTargetPath({ type: 'cronJob', id: 'retry parked notifications', label: 'x' })).toBe(
      '/admin/machinery/notifications?job=retry+parked+notifications',
    );
    expect(
      feedTargetPath({ type: 'cronJob', id: 'demote inactive bodies at the rollover', label: 'x' }),
    ).toBe('/admin/machinery/rollovers?job=demote+inactive+bodies+at+the+rollover');
    expect(feedTargetPath({ type: 'cronJob', id: 'sweep body summaries', label: 'x' })).toBe(
      '/admin/machinery/analytics?job=sweep+body+summaries',
    );
    expect(feedTargetPath({ type: 'cronJob', id: 'prune cron records', label: 'x' })).toBe(
      '/admin/machinery/health?job=prune+cron+records',
    );
  });

  it('never opens Machinery for a viewer who can’t read it; every other target still opens', () => {
    const moderator = (capability: Capability) => capability !== 'machinery.read';
    expect(feedTargetPath({ type: 'importRun', id: 'r1', label: 'x' }, moderator)).toBeNull();
    expect(
      feedTargetPath({ type: 'imagerySeason', id: '2026-27', label: 'x' }, moderator),
    ).toBeNull();
    expect(
      feedTargetPath({ type: 'cronJob', id: 'refresh nws alerts', label: 'x' }, moderator),
    ).toBeNull();
    expect(feedTargetPath({ type: 'ledgerInvoice', id: 'i1', label: 'x' }, moderator)).toBeNull();
    expect(feedTargetPath({ type: 'ledgerRate', id: 'r1', label: 'x' }, moderator)).toBeNull();
    // An admin opens an invoice in the ledger's pane, and a rate on the Rates sheet.
    expect(feedTargetPath({ type: 'ledgerInvoice', id: 'i1', label: 'x' })).toBe(
      '/admin/machinery/ledger?invoice=i1',
    );
    expect(feedTargetPath({ type: 'ledgerRate', id: 'r1', label: 'x' })).toBe(
      '/admin/machinery/ledger?rates=1',
    );
    expect(feedTargetPath({ type: 'user', id: 'k1', label: 'Rob' }, moderator)).toBe(
      '/admin/people/k1',
    );
  });

  it('opens an ask on its own Inbox item', () => {
    expect(
      feedTargetPath({ type: 'waterBodyRequest', id: 'jd7abc123', label: '“Shaker cove”' }),
    ).toBe('/admin/inbox?item=request%3Ajd7abc123');
    expect(routerTarget('/admin/inbox?item=request%3Ajd7abc123')).toEqual({
      to: '/admin/inbox',
      search: { item: 'request:jd7abc123' },
    });
  });

  it('opens nothing for a type the trail doesn’t write', () => {
    expect(feedTargetPath({ type: 'invoice', id: 'i1', label: 'Invoice' })).toBeNull();
  });
});

describe('a Machinery card row’s cron, where it is looked after (Ma96)', () => {
  const ALL = Object.keys(HEALTH_FAMILY_OF);

  it.each(ALL)('opens %s on its family’s built page, else Health’s drawer on it', (job) => {
    const path = cronPath(job);
    const target = routerTarget(path);
    expect(modeAt(target.to)?.id).toBe('machinery');
    const family = HEALTH_FAMILY_OF[job] as keyof typeof HEALTH_FAMILY_PAGE;
    const search = target.search ?? {};
    if (HEALTH_FAMILY_PAGE[family] === 'built') {
      expect(target.to).toBe(family === 'lakeCams' ? CAMS_PATH : `/admin/machinery/${family}`);
      // The page's own search keeps what the link asked: the cron selected, or its runs open.
      if (family === 'weather') expect(validateWeatherSearch(search)).toEqual({ job });
      else if (family === 'notifications') {
        // Its page opens the runs drawer on this cron.
        expect(notificationsSearchValidator(search)).toEqual({ job });
      } else if (family === 'rollovers') {
        // Its page opens the runs drawer on this cron.
        expect(rolloversSearchValidator(search)).toEqual({ job });
      } else if (family === 'analytics') {
        // Its page keeps the cron selected.
        expect(analyticsSearchValidator(search)).toEqual({ job });
      } else if (family === 'lakeCams') {
        // Its page opens the runs on this cron.
        expect(validateCamsSearch(search)).toEqual({ job });
      } else if (family === 'retention') {
        // A family on the scaffold: its page keeps the cron selected.
        expect(familySearchValidator(RETENTION_JOBS)(search)).toEqual({ job });
      } else expect(validateImagerySearch(search)).toEqual({ runs: IMAGERY_TAB_OF[job] });
    } else {
      expect(target.to).toBe('/admin/machinery/health');
      // Health's own validator keeps it: the drawer opens on this very cron.
      expect(validateHealthSearch(search)).toEqual({ job });
    }
    // Both link maps agree.
    expect(consolePathFor({ kind: 'cron', job })).toBe(path);
    expect(overviewHref({ kind: 'cron', job })).toBe(path);
  });

  it('opens Health, drawer closed, for a name no family holds', () => {
    expect(cronPath('a cron since removed')).toBe('/admin/machinery/health');
  });
});
