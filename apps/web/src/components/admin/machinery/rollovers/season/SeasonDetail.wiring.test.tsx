import { act, fireEvent, render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeysProvider } from '@/lib/keys';

import { stubJsdomAnimations } from '../../../body/tabs/jsdomStubs';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import type { RolloverSeasonRow, StandingRunRow } from '../rolloversModel';
import type { RolloversSelection } from '../rolloversSearch';
import {
  DRY_RUN_56,
  dormantPageOf,
  FIRST_YEAR,
  NOW,
  PAGE_56,
  rowOf,
  SEED,
  ZONE,
} from './seasonFixtures';
import * as W from './seasonWords';

/**
 * **A season's detail, wired**: the real view and the list's real page reader, with only the role,
 * the read layer and the toast stood in. Every read is recorded by name with its arguments and
 * answered from `h.answers`.
 */

type Asked = { name: string; args: Record<string, unknown> };
const h = {
  can: (_c: string) => true,
  asked: [] as Asked[],
  answers: {} as Record<string, (args: Record<string, unknown>) => unknown>,
};

vi.doMock('@/lib/useRole', () => ({ useRole: () => ({ can: (c: string) => h.can(c) }) }));
vi.doMock('@/components/admin/reads/consoleReads', async (orig) => {
  const actual = await orig<typeof import('@/components/admin/reads/consoleReads')>();
  return {
    ...actual,
    useConsoleReadSet: (specs: Record<string, { query: never; args: never } | null>) => {
      const reads: Record<string, unknown> = {};
      for (const [k, spec] of Object.entries(specs)) {
        if (spec === null) continue;
        const name = getFunctionName(spec.query);
        h.asked.push({ name, args: spec.args });
        reads[k] = h.answers[name]?.(spec.args);
      }
      return { reads, retry: () => {}, live: true, failed: false, pending: false };
    },
  };
});
const toasts = vi.fn();
vi.doMock('@/components/kit/toast', async (orig) => ({
  ...(await orig<typeof import('@/components/kit/toast')>()),
  toast: (o: unknown) => toasts(o),
}));

const { SeasonDetailView } = await import('./SeasonDetail');
const { DormantPageReader } = await import('./DormantList');

const PAGE = 'machineryRollovers:dormantPage';

function Harness({
  row,
  walk = null,
  selection = { kind: 'season', season: row?.season ?? 2027 },
  initialPage = 0,
}: {
  row: RolloverSeasonRow | null;
  walk?: StandingRunRow | null;
  selection?: RolloversSelection;
  initialPage?: number;
}) {
  const [page, setPage] = useState(initialPage);
  // biome-ignore lint/a11y/useAnchorContent: the caller renders its label into it
  const linkTo = (href: string) => <a href={href} />;
  return (
    <SeasonDetailView
      selection={selection}
      row={row}
      walk={walk}
      seed={selection.kind === 'walk' && selection.runId === SEED.runId ? SEED : null}
      now={NOW}
      page={page}
      onPage={setPage}
      timeZone={ZONE}
      linkTo={linkTo}
      renderPage={(args) => <DormantPageReader {...args} linkTo={linkTo} />}
    />
  );
}

const mount = (props: Parameters<typeof Harness>[0]) =>
  render(<Harness {...props} />, { wrapper: KeysProvider });
const asked = () => h.asked.filter((a) => a.name === PAGE);
const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
const all = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-slot="${name}"]`)];
const toggle = () => screen.getByRole('button', { name: W.SHOW_LIST });
const flush = () => act(async () => {});

const PREVIEW = rowOf(2027, { dryRun: DRY_RUN_56 });
const FIRST = rowOf(2027, { dryRun: FIRST_YEAR });

beforeAll(stubJsdomAnimations);
beforeEach(() => {
  toasts.mockReset();
  h.can = () => true;
  h.asked = [];
  h.answers = {
    [PAGE]: (args) =>
      args.runId === DRY_RUN_56.runId
        ? PAGE_56
        : dormantPageOf(FIRST_YEAR, args.page as number, 480),
  };
});
afterEach(() => vi.clearAllMocks());

describe('the going-dormant list', () => {
  it('a closed list reads no page', () => {
    mount({ row: PREVIEW });
    expect(asked()).toEqual([]);
    expect(slot('dormant-size')).toHaveTextContent('56 bodies · 1 page');
    expect(all('dormant-row')).toHaveLength(0);
  });

  it('opened, it reads the one page shown, and draws its bodies with links to their consoles', async () => {
    mount({ row: PREVIEW });
    fireEvent.click(toggle());
    await flush();
    expect(asked().map((a) => a.args)).toEqual([{ runId: DRY_RUN_56.runId, page: 0 }]);
    expect(all('dormant-row')).toHaveLength(56);
    const first = all('dormant-name')[0];
    expect(first).toHaveAttribute('href', `/admin/body/${PAGE_56.entries[0]?.waterBodyId}`);
    expect(slot('dormant-pager')).toHaveTextContent('Page 1 of 1');
  });

  it('closing it again stops reading', async () => {
    mount({ row: PREVIEW });
    fireEvent.click(toggle());
    await flush();
    const before = asked().length;
    fireEvent.click(screen.getByRole('button', { name: W.HIDE_LIST }));
    await flush();
    expect(asked().length).toBe(before);
    expect(all('dormant-row')).toHaveLength(0);
  });

  it('pages one at a time, to the last, never every page', async () => {
    mount({ row: FIRST });
    fireEvent.click(toggle());
    await flush();
    expect(slot('pager-page-of')).toHaveTextContent('Page 1 of 66');
    fireEvent.click(screen.getByRole('button', { name: W.NEXT }));
    await flush();
    expect(slot('pager-page-of')).toHaveTextContent('Page 2 of 66');
    fireEvent.click(screen.getByRole('button', { name: W.LAST }));
    await flush();
    expect(slot('pager-page-of')).toHaveTextContent('Page 66 of 66');
    expect(screen.getByRole('button', { name: W.NEXT })).toBeDisabled();
    const pagesAsked = new Set(asked().map((a) => a.args.page));
    expect([...pagesAsked].sort((a, b) => Number(a) - Number(b))).toEqual([0, 1, 65]);
    // A page of 480: nothing assumes 500 a page.
    expect(all('dormant-row')).toHaveLength(480);
  });

  it('a URL naming a later page opens the list on it at once', async () => {
    mount({ row: FIRST, initialPage: 12 });
    await flush();
    expect(asked().at(-1)?.args).toEqual({ runId: FIRST_YEAR.runId, page: 12 });
    expect(slot('pager-page-of')).toHaveTextContent('Page 13 of 66');
  });

  it('a page past the list’s end reads its last page', async () => {
    mount({ row: FIRST, initialPage: 300 });
    await flush();
    expect(asked().at(-1)?.args.page).toBe(65);
  });

  it('a failed read is a toast with Try again, and the table holds its box: never an empty list', async () => {
    h.answers[PAGE] = () => FAILED_READ;
    mount({ row: PREVIEW });
    fireEvent.click(toggle());
    await flush();
    expect(toasts).toHaveBeenCalledWith(
      expect.objectContaining({
        title: W.LIST_FAILED,
        action: expect.objectContaining({ label: 'Try again' }),
      }),
    );
    expect(slot('dormant-held')).not.toBeNull();
    expect(all('dormant-row')).toHaveLength(0);
    expect(document.body).not.toHaveTextContent(W.listEmpty(false));
    expect(document.body).not.toHaveTextContent(W.LIST_SWEPT_DRY);
  });

  it('while the read is out, and while an answer is for another page, it holds its box', async () => {
    h.answers[PAGE] = () => undefined;
    const { unmount } = mount({ row: PREVIEW });
    fireEvent.click(toggle());
    await flush();
    expect(slot('dormant-loading')).toHaveAttribute('aria-busy', 'true');
    unmount();
    h.answers[PAGE] = () => dormantPageOf(FIRST_YEAR, 0, 480);
    mount({ row: FIRST, initialPage: 5 });
    await flush();
    expect(slot('dormant-loading')).not.toBeNull();
    expect(all('dormant-row')).toHaveLength(0);
  });

  it('a page swept past its keep says the list is gone and why', async () => {
    h.answers[PAGE] = () => null;
    mount({ row: PREVIEW });
    fireEvent.click(toggle());
    await flush();
    expect(slot('dormant-swept')).toHaveTextContent(W.LIST_SWEPT_DRY);
    expect(slot('dormant-swept')?.textContent).toContain('30 days');
  });

  it('a viewer who can’t read asks nothing and draws no rows', async () => {
    h.can = () => false;
    mount({ row: PREVIEW });
    fireEvent.click(toggle());
    await flush();
    expect(asked()).toEqual([]);
    expect(all('dormant-row')).toHaveLength(0);
  });
});

describe('the detail', () => {
  it('a preview: its stats, the split, the notes, the gates — no person anywhere', () => {
    mount({ row: PREVIEW });
    expect(slot('season-stat-dormant')).toHaveTextContent('56');
    expect(slot('season-stat-dormant')).toHaveTextContent('of 1,412 active');
    expect(slot('season-stat-useFrom')).toHaveTextContent('1 Jul 2024');
    expect(all('split-part').map((p) => p.dataset.key)).toEqual([
      'activity',
      'curated',
      'favorited',
      'put_in',
      'lake_cam',
      'dormant',
    ]);
    expect(slot('standing-notes')).toHaveTextContent(
      'A lake cam keeps a body active too, unless it was taken down or hidden, or hasn’t worked for a year. 4 stay for that alone.',
    );
    expect(slot('season-gates')).toHaveTextContent(
      'Its daily check acts on 1–14 July; here that’s 23:05 EDT, the evening before each of those days.',
    );
    expect(document.body.textContent).not.toMatch(/\bby (?!hand\b|use\b|a\b|the\b)[A-Za-z]+/);
  });

  it('a seed picked from By hand: its counts in words, never its label or a raw name', () => {
    mount({ row: null, selection: { kind: 'walk', runId: SEED.runId } });
    expect(document.querySelector('[data-slot="seed-label"]')).toBeNull();
    expect(document.body).not.toHaveTextContent(/A07b|kept\.|keepList|alreadyInactive/);
    expect(slot('seed-counts')).toHaveTextContent('Made dormant23,520');
    expect(slot('seed-counts')).toHaveTextContent('Keep list: names not found31');
    expect(asked()).toEqual([]);
  });
});
