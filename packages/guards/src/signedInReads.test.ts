/**
 * **A report, its photos and a person's name are for signed-in readers** (B07-2, D467: the
 * founder's ruling). Every public query whose walk (`limitReach`'s graph) reads report content, a post
 * or a comment, a photo's address or a person's name either answers a signed-out call empty
 * (`gated`, checked: its handler branches on `signedOut(ctx)`) or carries a written reason to stay
 * open. A new one with neither fails here. A hazard read stays open but answers a signed-out caller
 * without who (`unnamed`, checked the same way: never an empty hazard, D3); one that serves only the
 * caller's own rows says so (`own`, checked: it calls `getCurrentProfile(ctx)`); and an `open` one's
 * walk may not reach a name or avatar at all. A rule whose query no longer serves a private read
 * fails too. Queries that already throw for a signed-out caller (a staff gate,
 * `requireProfile`) pass on their own.
 *
 * The clients side: every subscription to a gated query on the web and the phone waits for Convex
 * to say the caller is signed in (`useSignedInArgs` / `useSignedInQueries`), so the empty answer a
 * loading token gets never draws as "no reports yet".
 *
 * Unknown is never "none": a client default that turns a gated `useQuery` result's `undefined` into
 * an empty list, a zero, a null or an empty object (`?? []`, `?? 0`, `?? null`, `?? {}`) is listed
 * here with why it says nothing.
 *
 * **What it can't see**: `limitReach`'s blind spots; a private read under a name the pattern misses
 * (a new table, a field renamed, a person read by `username` or a bio rather than their name or
 * avatar); what a gate's signed-out branch returns (it checks the query branches on `signedOut`,
 * not that the branch is empty or unnamed — the convex suite's tests do that); a client
 * subscription built some other way (a wrapper hook, a query reference passed in a prop); a default
 * written another way (`|| []`, `?.length ?? 0` on a member, a destructuring default, a child
 * component that defaults its own prop) or on a paginated or `useQueries` read; and a person's
 * profile id (`createdByUserId`), which it doesn't look for. In `@skating/guards`: it reads the convex package's
 * and both apps' sources (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { buildGraph } from './limitReach';
import {
  clientDefaults,
  clientProblems,
  gates,
  type ReadRule,
  readProblems,
} from './signedInReads';

const hazardPhotos = {
  open: 'Hazard photos: an empty answer could read as "no hazards" (D3). The founder rules on these.',
};
const unnamedHazard = {
  unnamed:
    'A hazard read: the whole hazard to anyone (D3); who reported or confirmed it, signed in only.',
};

const findings = {
  open: 'What was found at a lake’s launches and lots: the lake’s own record, and no person is named. Its report is read only to tell whether the words with it are kept back (D761).',
};

/** Keyed `file#name`. */
const RULES: Readonly<Record<string, ReadRule>> = {
  'reports.ts#listByWaterBody': 'gated',
  'reports.ts#listCardsByWaterBody': 'gated',
  'reports.ts#get': 'gated',
  'moderation.ts#ownReportTakedown': 'gated',
  'moderation.ts#ownCommentTakedowns': 'gated',
  'hazards.ts#listForReport': 'gated',
  'hazards.ts#aroundReport': 'gated',
  'hazardAnswers.ts#inReport': 'gated',
  'sightingMatches.ts#toAskAbout': 'gated',
  'reports.ts#recentCardsForBodies': 'gated',
  'reports.ts#recommended': 'gated',
  'posts.ts#listFeed': 'gated',
  'posts.ts#listFavoritePosts': 'gated',
  'posts.ts#searchFeed': 'gated',
  'posts.ts#getForReport': 'gated',
  'comments.ts#listByReport': 'gated',
  'photos.ts#getUrls': 'gated',
  'profiles.ts#publicByIds': 'gated',
  'profiles.ts#getPublicProfile': 'gated',
  'profiles.ts#searchProfiles': 'gated',
  'gpsActivities.ts#getForReport': 'gated',
  'search.ts#resolveRecents': 'gated',
  'bounties.ts#getDetail': 'gated',
  'bounties.ts#listForBody': 'gated',
  'bounties.ts#listOpen': 'gated',
  'accidents.ts#strip': 'gated',
  'accessAlerts.ts#forReport': 'gated',
  'accessAlerts.ts#forReportEdit': 'gated',
  'accessAlerts.ts#leftByReport': 'gated',

  'hazards.ts#get': unnamedHazard,
  'hazards.ts#listClusterMembers': unnamedHazard,
  'hazardConfirmations.ts#listForHazard': unnamedHazard,
  'photos.ts#getHazardUrls': hazardPhotos,
  'reports.ts#lakeOfLink': {
    open: 'A shared link’s lake, by name (D672): nothing else of the report, and null for a hidden one.',
  },
  'reports.ts#seasonsForBody': { open: 'The seasons a lake has reports in: a list of years.' },
  'reports.ts#recentCountsForBodies': {
    open: 'The map labels’ counts ("3 reports · today"): numbers, never a report’s content.',
  },
  'lakeCams.ts#listForBody': {
    open: 'A public webcam’s newest picture (B10): nobody’s report, and no person is named.',
  },
  'putIns.ts#listForBody': {
    open: 'The map’s put-in markers (D384): a report only dates a put-in’s last use.',
  },
  'accessAlerts.ts#listForBody': findings,
  'accessPoints.ts#accessForBody': findings,
  'accessPoints.ts#listPhotos': {
    open: 'Access photos are public infrastructure, a pull-off, not a report’s (its docblock).',
  },
  'bounties.ts#myBounties': { own: 'The caller’s own asks: empty without a profile.' },
  'bounties.ts#answeredByMyReport': {
    own: 'A count for the report’s own author: 0 for anyone else.',
  },
  'groupShares.ts#forPost': { own: 'The post’s share, for its author: null without a profile.' },
  'dataExport.ts#myExports': { own: 'The caller’s own exports: empty without a profile.' },
  'notifications.ts#list': { own: 'The caller’s own inbox: empty without a profile.' },
};

const REPO = resolve(__dirname, '../../..');

function clientSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === 'node_modules' ? [] : clientSources(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|stories|wiring\.test)\.tsx?$/.test(e.name)
      ? [p]
      : [];
  });
}

describe('public queries serving reports, photo addresses or names', () => {
  test('each is gated for signed-out callers or says why it stays open', () => {
    expect(readProblems(buildGraph(), RULES)).toEqual([]);
  });

  // A link preview and a tab's title are read signed out, by machines that keep them (D672).
  test('a report’s page sets no title or preview of its own', () => {
    const route = readFileSync(join(REPO, 'apps/web/src/routes/_skater.report.$id.tsx'), 'utf8');
    expect(route).not.toMatch(/\bhead\b|\bmeta\b/);
  });

  test('a new ungated one fails, a gate the handler lost fails, and so does an open name', async () => {
    const nodes = buildGraph();
    const fake = (id: string, text: string) =>
      nodes.set(id, {
        id,
        file: 'x.ts',
        name: id,
        kind: 'query',
        text,
        calls: [],
        sinks: [],
        limits: [],
      });
    fake('x.ts#leaky', "export const leaky = query({ handler: (ctx) => ctx.db.query('reports') })");
    fake('x.ts#lost', "export const lost = query({ handler: (ctx) => ctx.db.query('comments') })");
    fake('x.ts#named', 'export const named = query({ handler: (ctx, p) => p.displayName })');
    fake(
      'x.ts#unnamed',
      'export const unnamed = query({ handler: async (ctx, p) => (await signedOut(ctx)) ? {} : p.displayName })',
    );
    const rules: Record<string, ReadRule> = {
      ...RULES,
      'x.ts#lost': 'gated',
      'x.ts#named': { open: 'a pin' },
      'x.ts#unnamed': { unnamed: 'a pin, without who' },
    };
    expect(readProblems(nodes, rules)).toEqual([
      expect.stringContaining('x.ts#leaky serves a report'),
      expect.stringContaining('x.ts#lost is marked gated'),
      expect.stringContaining('x.ts#named stays open but reads a name'),
    ]);
  });
});

describe('the clients wait for sign-in before reading a gated query', () => {
  const gated = new Set(
    Object.entries(RULES)
      .filter(([, rule]) => rule === 'gated')
      .map(([id]) => id.replace('.ts#', '.')),
  );

  test('on the web and the phone', () => {
    const problems = ['apps/web/src', 'apps/mobile/src', 'apps/mobile/app'].flatMap((dir) =>
      clientSources(join(REPO, dir)).flatMap((p) =>
        clientProblems(relative(REPO, p), readFileSync(p, 'utf8'), gated),
      ),
    );
    expect(problems).toEqual([]);
  });

  test('a subscription that does not wait fails', () => {
    const one = new Set(['reports.get']);
    expect(clientProblems('a.tsx', 'useQuery(api.reports.get, { reportId })', one)).toHaveLength(1);
    expect(
      clientProblems('a.tsx', 'useQuery(api.reports.get, useSignedInArgs({ reportId }))', one),
    ).toEqual([]);
    expect(
      clientProblems(
        'a.tsx',
        'useSpareRead(api.reports.get, { reportId }); useSignedInQueries(q)',
        one,
      ),
    ).toHaveLength(1);
    expect(
      clientProblems('a.tsx', 'useSpareRead(api.reports.get, useSignedInArgs({ reportId }))', one),
    ).toEqual([]);
    expect(clientProblems('a.tsx', '{ query: api.reports.get, args }', one)).toHaveLength(1);
    expect(
      clientProblems('a.tsx', '{ query: api.reports.get }; useQueries(useSignedInQueries(q))', one),
    ).toEqual([]);
    expect(
      clientProblems('a.ts', 'await convex.query(api.reports.get, { reportId })', one),
    ).toEqual([]);
  });
});

describe('a gated read the clients default draws no claim (B07-2)', () => {
  const gated = new Set(
    Object.entries(RULES)
      .filter(([, rule]) => rule === 'gated')
      .map(([id]) => id.replace('.ts#', '.')),
  );

  /** Keyed `file#name`: the defaults that draw nothing in the read's place, and why. */
  const SILENT: Readonly<Record<string, string>> = {
    'apps/mobile/src/components/ProfileSearch.tsx#results':
      'Drawn only once `loaded` (the read answered): the default is never reached.',
    'apps/mobile/src/components/ReportDetail.tsx#photos':
      'Photo pins on the map: none drawn until the read answers, and nothing said.',
    'apps/web/src/components/skater/GlobalSearch.tsx#cards':
      'A row’s "3 reports · today" is left off until the read answers; no "none" is said.',
    'apps/web/src/components/skater/GlobalSearch.tsx#skaters':
      'Read only once `settled`, which waits for this answer.',
    'apps/web/src/components/skater/panels/BountyPanel.tsx#open':
      'Whether the viewer already asked too: unknown offers the ask, which the server dedups.',
    'apps/web/src/components/skater/panels/ReportPanel.tsx#answers':
      'What it said of hazards already up is left out until the read answers; no "none" is said.',
    'apps/web/src/components/skater/panels/ReportPanel.tsx#hazards':
      'The hazards it filed are left out until the read answers; no "none" is said, then or after.',
    'apps/web/src/components/skater/panels/ReportPanel.tsx#photos':
      'The photo strip is left out until the read answers; nothing said.',
    'apps/web/src/components/skater/sheet/HazardsPanel.tsx#posted':
      'An edit’s chips light once the read answers, and *Didn’t look* isn’t offered before; nothing said.',
    'apps/web/src/components/skater/sheet/useSheetBody.ts#recent':
      'The sheet’s peer suggestions are left out until the read answers; nothing said.',
  };

  test('each default of a gated read is one that says nothing', () => {
    const found = ['apps/web/src', 'apps/mobile/src', 'apps/mobile/app'].flatMap((dir) =>
      clientSources(join(REPO, dir)).flatMap((p) =>
        clientDefaults(relative(REPO, p), readFileSync(p, 'utf8'), gated),
      ),
    );
    expect(found.sort()).toEqual(Object.keys(SILENT).sort());
  });

  test('finds a default, through a cast too, and leaves an ungated read alone', () => {
    const one = new Set(['comments.listByReport']);
    const read = 'const nodes = useQuery(api.comments.listByReport, useSignedInArgs(a));';
    expect(clientDefaults('a.tsx', `${read} draw(nodes ?? []);`, one)).toEqual(['a.tsx#nodes']);
    expect(clientDefaults('a.tsx', `${read} draw((nodes as X[] | undefined) ?? 0);`, one)).toEqual([
      'a.tsx#nodes',
    ]);
    expect(clientDefaults('a.tsx', `${read} draw(nodes);`, one)).toEqual([]);
    const spare = read.replace('useQuery', 'useSpareRead');
    expect(clientDefaults('a.tsx', `${spare} draw(nodes ?? []);`, one)).toEqual(['a.tsx#nodes']);
    expect(clientDefaults('a.tsx', 'const n = useQuery(api.x.y, {}); n ?? [];', one)).toEqual([]);
  });

  test('a gate is a branch on `signedOut`, not a mention', () => {
    expect(gates('if (await signedOut(ctx)) return [];')).toBe(true);
    expect(gates('return (await signedOut(ctx)) ? {} : who;')).toBe(true);
    expect(gates('const anonymous = await signedOut(ctx); const a = anonymous || x;')).toBe(true);
    expect(gates('const anonymous = await signedOut(ctx); if (!anonymous) read();')).toBe(true);
    expect(gates('const anonymous = await signedOut(ctx); return read();')).toBe(false);
    expect(gates('await signedOut(ctx); return read();')).toBe(false);
  });
});
