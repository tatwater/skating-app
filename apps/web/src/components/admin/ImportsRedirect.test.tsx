import { RUN_LISTING } from '@skating/core';
import { render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FAILED_READ } from './reads/readFailureFixtures';

/**
 * **The old imports URL's redirect** (B01-8d-2, D351): every shape the old page took lands on the
 * run's real page, decided by one bounded read; a URL that names nothing findable lands on Machinery
 * with a toast; a viewer who can't read Machinery goes where any page they can't open sends them.
 * The router, the role, the read layer and the toast are stood in; every read is recorded.
 */

const h = vi.hoisted(() => ({
  navigated: [] as Record<string, unknown>[],
  role: { isLoading: false, can: (_c: string): boolean => true },
  asked: [] as { name: string; args: Record<string, unknown> }[],
  answers: {} as Record<string, unknown>,
  refusals: [] as { title: string; description?: string; id?: string }[],
}));

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => (opts: Record<string, unknown>) => {
    h.navigated.push(opts);
  },
}));
vi.mock('@/lib/useRole', () => ({ useRole: () => h.role }));
vi.mock('../Splash', () => ({ Splash: () => <div data-testid="splash" /> }));
vi.mock('./said', () => ({
  sayRefusal: (words: { title: string; description?: string; id?: string }) =>
    h.refusals.push(words),
}));
vi.mock('./reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('./reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(specs)) {
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name];
      }
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});

const { askOf, destinationOf, ImportsRedirect, isBare, LOST_WORDS, validateImportsSearch } =
  await import('./ImportsRedirect');

const RUN_ID = 'k17abcdefghijklmnopqrstuvwxyz12';
const OTHER_ID = 'k17zyxwvutsrqponmlkjihgfedcba98';
const RUN = 'machineryRuns:run';
const CAMPAIGN = 'machineryRuns:campaign';

/** A run read's answer: only what the redirect reads (the doc's kind and parent). */
const runRead = (kind: string, parentRunId?: string) =>
  ({ doc: { _id: RUN_ID, kind, ...(parentRunId !== undefined && { parentRunId }) } }) as never;

beforeEach(() => {
  h.navigated = [];
  h.role = { isLoading: false, can: () => true };
  h.asked = [];
  h.answers = {};
  h.refusals = [];
});

describe('validateImportsSearch', () => {
  it('keeps the old page’s two params, trimmed, and drops everything else', () => {
    expect(validateImportsSearch({ run: ` ${RUN_ID} `, campaign: 'a07a', tab: 'x' })).toEqual({
      run: RUN_ID,
      campaign: 'a07a',
    });
    expect(validateImportsSearch({})).toEqual({});
    expect(validateImportsSearch({ run: null })).toEqual({});
  });

  it('keeps a value of the wrong type as text, so it reads as malformed, never as absent', () => {
    // The router parses `?run=123` as a number.
    expect(validateImportsSearch({ run: 123 })).toEqual({ run: '123' });
    expect(validateImportsSearch({ campaign: { a: 1 } })).toEqual({ campaign: '{"a":1}' });
  });

  it('calls a URL with neither bare', () => {
    expect(isBare({})).toBe(true);
    expect(isBare({ run: 'x' })).toBe(false);
    expect(isBare({ campaign: '' })).toBe(false);
  });
});

describe('askOf', () => {
  it('reads a well-formed run first, keeping a well-formed campaign beside it', () => {
    expect(askOf({ run: RUN_ID, campaign: 'a07a' })).toEqual({
      read: 'run',
      runId: RUN_ID,
      campaign: 'a07a',
    });
    expect(askOf({ run: RUN_ID, campaign: 'no spaces allowed' })).toEqual({
      read: 'run',
      runId: RUN_ID,
      campaign: null,
    });
  });

  it('reads a campaign only when no run is named', () => {
    expect(askOf({ campaign: 'a07a-20261012' })).toEqual({
      read: 'campaign',
      campaignId: 'a07a-20261012',
    });
  });

  it('reads nothing for a malformed id, or a bare URL', () => {
    expect(askOf({ run: 'not-an-id' })).toEqual({ read: 'nothing' });
    // A malformed run beside a good campaign is still a malformed run: never a guess at the campaign.
    expect(askOf({ run: '', campaign: 'a07a' })).toEqual({ read: 'nothing' });
    expect(askOf({ campaign: '../etc' })).toEqual({ read: 'nothing' });
    expect(askOf({})).toEqual({ read: 'nothing' });
  });
});

describe('destinationOf', () => {
  it('waits while the read is on its way', () => {
    expect(destinationOf({ run: RUN_ID }, undefined)).toBeNull();
    expect(destinationOf({ campaign: 'a07a' }, undefined)).toBeNull();
  });

  it.each(Object.entries(RUN_LISTING))('opens a %s run on %s', (kind, page) => {
    expect(destinationOf({ run: RUN_ID }, runRead(kind))).toEqual(
      page === 'enrichment' || page === 'aerial'
        ? { to: `/admin/machinery/${page}`, search: { run: RUN_ID } }
        : { to: '/admin/machinery/corpus', search: { run: RUN_ID } },
    );
  });

  it('opens a campaign’s own pass on Corpus, inside its campaign, keeping the campaign named', () => {
    expect(
      destinationOf({ run: RUN_ID, campaign: 'a07a' }, runRead('canonical_water', OTHER_ID)),
    ).toEqual({ to: '/admin/machinery/corpus', search: { campaign: 'a07a', run: RUN_ID } });
  });

  it('opens a run on the page the server says it lists on, over its kind’s', () => {
    const listed = (listedIn: 'corpus' | 'enrichment', kind: string) =>
      ({ doc: { _id: RUN_ID, kind }, listedIn }) as never;
    expect(destinationOf({ run: RUN_ID }, listed('corpus', 'elevation'))).toEqual({
      to: '/admin/machinery/corpus',
      search: { run: RUN_ID },
    });
    expect(destinationOf({ run: RUN_ID }, listed('enrichment', 'canonical_water'))).toEqual({
      to: '/admin/machinery/enrichment',
      search: { run: RUN_ID },
    });
  });

  it('opens a kind no table names on Corpus, as the old link did, never nowhere', () => {
    expect(destinationOf({ run: RUN_ID }, runRead('some_new_kind'))).toEqual({
      to: '/admin/machinery/corpus',
      search: { run: RUN_ID },
    });
  });

  it('drops the campaign on Enrichment, which takes none', () => {
    expect(destinationOf({ run: RUN_ID, campaign: 'a07a' }, runRead('elevation'))).toEqual({
      to: '/admin/machinery/enrichment',
      search: { run: RUN_ID },
    });
  });

  it('opens a corpus campaign on Corpus, and any other campaign id on Summer aerial’s list', () => {
    expect(destinationOf({ campaign: 'a07a' }, { row: {} } as never)).toEqual({
      to: '/admin/machinery/corpus',
      search: { campaign: 'a07a' },
    });
    expect(destinationOf({ campaign: 'aerial-2026' }, null)).toEqual({
      to: '/admin/machinery/aerial',
      search: {},
    });
  });

  it('opens a summer aerial campaign id on its build, reading nothing', () => {
    expect(askOf({ campaign: 'naip-20261201' })).toEqual({
      read: 'build',
      campaignId: 'naip-20261201',
    });
    expect(destinationOf({ campaign: 'naip-pilot-20261127' }, undefined)).toEqual({
      to: '/admin/machinery/aerial',
      search: { build: 'naip-pilot-20261127' },
    });
  });

  it('lands on Machinery, saying why, for a run that isn’t there, a malformed id or a failed read', () => {
    expect(destinationOf({ run: RUN_ID }, null)).toEqual({ to: '/admin/machinery', lost: 'noRun' });
    expect(destinationOf({ run: 'nope' }, undefined)).toEqual({
      to: '/admin/machinery',
      lost: 'noRun',
    });
    expect(destinationOf({ campaign: '../x' }, undefined)).toEqual({
      to: '/admin/machinery',
      lost: 'noCampaign',
    });
    expect(destinationOf({ run: RUN_ID }, FAILED_READ)).toEqual({
      to: '/admin/machinery',
      lost: 'failed',
    });
    expect(destinationOf({ campaign: 'a07a' }, FAILED_READ)).toEqual({
      to: '/admin/machinery',
      lost: 'failed',
    });
    expect(destinationOf({}, undefined)).toEqual({ to: '/admin/machinery', lost: null });
  });

  it('words each landing as a person would, with no codes', () => {
    for (const words of Object.values(LOST_WORDS)) {
      expect(`${words.title} ${words.description}`).not.toMatch(/D\d|§|B01|imports/i);
    }
  });
});

describe('ImportsRedirect', () => {
  const mount = (search: Record<string, string>) =>
    render(<ImportsRedirect search={validateImportsSearch(search)} />);

  it('holds the console’s loading frame while it reads, asking one bounded read', () => {
    mount({ run: RUN_ID });
    expect(screen.getByTestId('splash')).toBeTruthy();
    expect(h.asked).toEqual([{ name: RUN, args: { runId: RUN_ID } }]);
    expect(h.navigated).toEqual([]);
  });

  it('replaces itself with a corpus run’s page', () => {
    h.answers[RUN] = runRead('canonical_water');
    mount({ run: RUN_ID });
    expect(h.navigated).toEqual([
      { to: '/admin/machinery/corpus', search: { run: RUN_ID }, replace: true },
    ]);
    expect(h.refusals).toEqual([]);
  });

  it('replaces itself with an enrichment run’s page', () => {
    h.answers[RUN] = runRead('lake_depth');
    mount({ run: RUN_ID });
    expect(h.navigated).toEqual([
      { to: '/admin/machinery/enrichment', search: { run: RUN_ID }, replace: true },
    ]);
  });

  it('opens a corpus campaign on Corpus, read by its id', () => {
    h.answers[CAMPAIGN] = { row: {} };
    mount({ campaign: 'a07a-20261012' });
    expect(h.asked).toEqual([{ name: CAMPAIGN, args: { campaignId: 'a07a-20261012' } }]);
    expect(h.navigated).toEqual([
      { to: '/admin/machinery/corpus', search: { campaign: 'a07a-20261012' }, replace: true },
    ]);
  });

  it('opens an old aerial campaign (no corpus row carries it) on Summer aerial’s list', () => {
    h.answers[CAMPAIGN] = null;
    mount({ campaign: 'aerial-20261128' });
    expect(h.navigated).toEqual([{ to: '/admin/machinery/aerial', search: {}, replace: true }]);
    expect(h.refusals).toEqual([]);
  });

  it('opens a summer aerial build by its campaign id, reading nothing', () => {
    mount({ campaign: 'naip-20261201' });
    expect(h.asked).toEqual([]);
    expect(h.navigated).toEqual([
      { to: '/admin/machinery/aerial', search: { build: 'naip-20261201' }, replace: true },
    ]);
  });

  it('replaces itself with a summer aerial stage row’s build', () => {
    h.answers[RUN] = { doc: { _id: RUN_ID, kind: 'aerial_tiles' }, listedIn: 'aerial' };
    mount({ run: RUN_ID });
    expect(h.navigated).toEqual([
      { to: '/admin/machinery/aerial', search: { run: RUN_ID }, replace: true },
    ]);
  });

  it('lands on Machinery with a toast for a run that isn’t there', () => {
    h.answers[RUN] = null;
    mount({ run: RUN_ID });
    expect(h.navigated).toEqual([{ to: '/admin/machinery', replace: true }]);
    expect(h.refusals).toEqual([{ ...LOST_WORDS.noRun, id: 'imports' }]);
  });

  it('lands on Machinery with a toast for a malformed id, reading nothing', () => {
    mount({ run: 'DROP TABLE' });
    expect(h.asked).toEqual([]);
    expect(h.navigated).toEqual([{ to: '/admin/machinery', replace: true }]);
    expect(h.refusals).toEqual([{ ...LOST_WORDS.noRun, id: 'imports' }]);
  });

  it('lands on Machinery with a toast when the read failed (an id of another table, say)', () => {
    h.answers[RUN] = FAILED_READ;
    mount({ run: RUN_ID });
    expect(h.navigated).toEqual([{ to: '/admin/machinery', replace: true }]);
    expect(h.refusals).toEqual([{ ...LOST_WORDS.failed, id: 'imports' }]);
  });

  it('goes once, however often it draws', () => {
    h.answers[RUN] = runRead('elevation');
    const { rerender } = mount({ run: RUN_ID });
    rerender(<ImportsRedirect search={{ run: RUN_ID }} />);
    expect(h.navigated).toHaveLength(1);
  });

  it('waits on the role, reading nothing and going nowhere', () => {
    h.role = { isLoading: true, can: () => false };
    mount({ run: RUN_ID });
    expect(h.asked).toEqual([]);
    expect(h.navigated).toEqual([]);
    expect(screen.getByTestId('splash')).toBeTruthy();
  });

  it('sends a viewer who can’t read Machinery to the Overview, reading nothing, saying nothing', () => {
    h.role = { isLoading: false, can: (c) => c !== 'machinery.read' };
    mount({ run: RUN_ID });
    expect(h.asked).toEqual([]);
    expect(h.navigated).toEqual([{ to: '/admin', replace: true }]);
    expect(h.refusals).toEqual([]);
  });
});
