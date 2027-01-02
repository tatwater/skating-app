/** What was found at a launch stays where it was while the lake's page is open (D757). */

import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { beforeEach, expect, it } from 'vitest';
import { useShownOrder } from './useShownOrder';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let shown: string[] = [];
function Probe({ ids, place }: { ids: string[]; place: string }) {
  shown = useShownOrder(ids, (id) => id, place);
  return null;
}

/** The page as it is after each of these in turn. */
function seen(...pages: [ids: string[], place: string][]): string[] {
  let page: ReturnType<typeof create> | undefined;
  for (const [ids, place] of pages)
    act(() => {
      const probe = createElement(Probe, { ids, place });
      if (page === undefined) page = create(probe);
      else page.update(probe);
    });
  act(() => page?.unmount());
  return shown;
}

beforeEach(() => {
  shown = [];
});

it('an answer moves nothing, and a new one goes on the end', () => {
  expect(seen([['a', 'b', 'c'], 'lake'], [['c', 'a', 'b'], 'lake'])).toEqual(['a', 'b', 'c']);
  expect(seen([['a', 'b'], 'lake'], [['new', 'b', 'a'], 'lake'])).toEqual(['a', 'b', 'new']);
});

it('one that’s taken down and comes back has its place', () => {
  expect(seen([['a', 'b'], 'lake'], [['b'], 'lake'], [['b', 'a'], 'lake'])).toEqual(['a', 'b']);
});

it('another lake, or the page opened again, is in the order it’s given', () => {
  expect(seen([['a', 'b'], 'lake'], [['b', 'a'], 'other'])).toEqual(['b', 'a']);
  expect(seen([['b', 'a'], 'lake'])).toEqual(['b', 'a']);
});
