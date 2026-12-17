/**
 * **A report, its photos and a person's name are for signed-in readers** (B07-2, the founder's
 * ruling on Q16). Every public query whose walk (`limitReach`'s graph) reads report content, a post
 * or a comment, a photo's address or a person's name either answers a signed-out call empty
 * (`gated`, checked: its handler asks `signedOut(ctx)`) or carries a written reason to stay open. A
 * new one with neither fails here. A hazard read stays open but answers a signed-out caller without
 * who (`unnamed`, checked the same way: never an empty hazard, D3); one that serves only the caller's
 * own rows says so (`own`, checked: it reads the caller's profile); and an `open` one may not reach a
 * name or avatar at all. Queries that already throw for a signed-out caller (a staff gate,
 * `requireProfile`) pass on their own.
 *
 * The clients side: every subscription to a gated query on the web and the phone waits for Convex
 * to say the caller is signed in (`useSignedInArgs` / `useSignedInQueries`), so the empty answer a
 * loading token gets never draws as "no reports yet".
 *
 * **What it can't see**: `limitReach`'s blind spots, a private read under a name the pattern misses
 * (a new table, a field renamed), and a client subscription built some other way. In
 * `@skating/guards`: it reads the convex package's and both apps' sources (D236).
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { buildGraph } from './limitReach';
import { clientProblems, type ReadRule, readProblems } from './signedInReads';

const hazardPhotos = {
  open: 'Hazard photos: an empty answer could read as "no hazards" (D3). The founder rules on these.',
};
const unnamedHazard = {
  unnamed:
    'A hazard read: the whole hazard to anyone (D3); who reported or confirmed it, signed in only.',
};

/** Keyed `file#name`. */
const RULES: Readonly<Record<string, ReadRule>> = {
  'reports.ts#listByWaterBody': 'gated',
  'reports.ts#listCardsByWaterBody': 'gated',
  'reports.ts#get': 'gated',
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

  'hazards.ts#get': unnamedHazard,
  'hazards.ts#listClusterMembers': unnamedHazard,
  'hazardConfirmations.ts#listForHazard': unnamedHazard,
  'photos.ts#getHazardUrls': hazardPhotos,
  'reports.ts#seasonsForBody': { open: 'The seasons a lake has reports in: a list of years.' },
  'reports.ts#recentCountsForBodies': {
    open: 'The map labels’ counts ("3 reports · today"): numbers, never a report’s content.',
  },
  'putIns.ts#listForBody': {
    open: 'The map’s put-in markers (D384): a report only dates a put-in’s last use.',
  },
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
    expect(clientProblems('a.tsx', '{ query: api.reports.get, args }', one)).toHaveLength(1);
    expect(
      clientProblems('a.tsx', '{ query: api.reports.get }; useQueries(useSignedInQueries(q))', one),
    ).toEqual([]);
    expect(
      clientProblems('a.ts', 'await convex.query(api.reports.get, { reportId })', one),
    ).toEqual([]);
  });
});
