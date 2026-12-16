import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// The `-` prefix keeps this file out of the generated route tree (`routeFileIgnorePrefix`).

/**
 * **Back from a followed record link keeps the sheet and History's filter** (board 8.10 with board
 * *5.4 Body | History | Filters*'s person half). Against the app's real route tree and a memory
 * history: a person's page open with History filtered, its record sheet follows a link to a body,
 * and Back lands on the person with both the sheet's sitting and the filter still in the address,
 * each as the page reads it; the body's own way back names the same place.
 */

const nav = vi.hoisted(() => ({ go: async (_to: unknown): Promise<void> => {} }));
vi.mock(import('@tanstack/react-router'), async (actual) => ({
  ...(await actual()),
  useNavigate: (() => (to: unknown) => nav.go(to)) as never,
}));

import { filterOf } from '../components/admin/history/historyFilter';
import { decodeSitting, type PersonSearch } from '../components/admin/people/record/recordFollow';
import { useRecordFollow } from '../components/admin/people/record/useRecordFollow';
import { routeTree } from '../routeTree.gen';

const SITTING = {
  tab: 'standing' as const,
  kind: 'report' as const,
  selected: { targetType: 'report' as const, targetId: 'r1' },
};
const FILTER = { what: 'discipline', when: 'last30', from: null, to: null, who: 'k9mod' };

describe('following a record link, then Back', () => {
  it('returns to the person with the sheet on the same item over the same filtered History', async () => {
    const start = '/admin/people/k17abc?lane=suspended&hwhat=discipline&hwhen=last30&hwho=k9mod';
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: [start] }),
    });
    await router.load();
    nav.go = async (to) => {
      await router.navigate(to as never);
      await router.load();
    };
    const here = () => {
      const match = router.state.matches.at(-1);
      if (match === undefined) throw new Error('no route matched');
      return match;
    };

    // The person's page reads the filter from its own validated search.
    expect(here().routeId).toBe('/admin/people/$id');
    const search = here().search as PersonSearch;
    expect(filterOf(search)).toEqual(FILTER);

    const { result } = renderHook(() => useRecordFollow('k17abc', search));
    await act(() =>
      result.current.onFollow({ sitting: SITTING, to: { kind: 'body', bodyId: 'b1' } }),
    );
    const kept =
      '/admin/people/k17abc?lane=suspended&record=standing.report.report.r1&hwhat=discipline&hwhen=last30&hwho=k9mod';
    expect(here().routeId).toBe('/admin/body/$id');
    expect((here().search as { from?: string }).from).toBe(kept);
    // The person's entry was replaced, not pushed: one step back is the person.
    expect(router.history.length).toBe(2);

    router.history.back();
    await router.load();
    const back = here();
    expect(back.routeId).toBe('/admin/people/$id');
    const backSearch = back.search as PersonSearch;
    expect(decodeSitting(backSearch.record)).toEqual(SITTING);
    expect(filterOf(backSearch)).toEqual(FILTER);
    expect(backSearch.lane).toBe('suspended');
    // The entry Back lands on and the body's way back name one place (the router orders its params
    // as the search object held them; the way back, as `personPath` writes them).
    const params = (s: string) => [...new URLSearchParams(s)].sort();
    expect(router.state.location.pathname).toBe('/admin/people/k17abc');
    expect(params(router.state.location.searchStr)).toEqual(params(kept.split('?')[1] ?? ''));
  });
});
