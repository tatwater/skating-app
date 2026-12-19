import { render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The `-` prefix keeps this file out of the generated route tree (`routeFileIgnorePrefix`).

/**
 * **The old dashboard's dedup tile** (B01-7b, GR11): its count is the Corpus mode's Duplicates lane
 * (`corpusTasks.lanes`, open pairs) — a count repointed, not a feature — and its link opens that lane,
 * not the retired water list. Only the router, the role and Convex's read hook are stood in.
 */

const answers = new Map<string, unknown>();
const asked: string[] = [];

vi.mock('convex/react', async (orig) => ({
  ...(await orig<typeof import('convex/react')>()),
  useQuery: (ref: never) => {
    const name = getFunctionName(ref);
    asked.push(name);
    return answers.get(name);
  },
}));
vi.mock('../lib/useRole', () => ({ useRole: () => ({ isAdmin: false }) }));
vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  createFileRoute: () => (options: unknown) => ({ options }),
  useLoaderData: () => ({ tier: 'dev', origin: '' }),
  Link: ({
    children,
    to,
    search,
    className,
  }: {
    children?: ReactNode;
    to: string;
    search?: Record<string, string>;
    className?: string;
  }) => (
    <a className={className} href={search ? `${to}?${new URLSearchParams(search)}` : to}>
      {children}
    </a>
  ),
}));

const { Route } = await import('./admin.dashboard');
const Dashboard = (Route as unknown as { options: { component: () => ReactNode } }).options
  .component;

const lanes = (duplicates: number, pending = false) => ({
  lanes: {
    duplicates: { open: duplicates, facets: {} },
    nameConflicts: { open: 0, facets: {} },
    classConflicts: { open: 0, facets: {} },
    orphanBays: { open: 0, facets: {} },
  },
  pending,
});

const tile = () =>
  screen.getByText('Dedup candidates').closest('div')?.parentElement as HTMLElement;

beforeEach(() => {
  answers.clear();
  asked.length = 0;
});

describe('the old dashboard’s dedup tile', () => {
  it('counts the Duplicates lane’s open pairs, and links to the lane', () => {
    answers.set('corpusTasks:lanes', lanes(295));
    render(<Dashboard />);
    expect(asked).toContain('corpusTasks:lanes');
    expect(asked).not.toContain('waterBodies:listDedupCandidates');
    expect(tile()).toHaveTextContent('295');
    expect(screen.getByText('Merge duplicates →').getAttribute('href')).toBe(
      '/admin/corpus?lane=duplicates',
    );
  });

  it('draws no count while the lane’s tasks are still filing, or before the read lands', () => {
    answers.set('corpusTasks:lanes', lanes(3, true));
    const { unmount } = render(<Dashboard />);
    expect(tile()).not.toHaveTextContent('3');
    expect(tile()).toHaveTextContent('—');
    unmount();
    answers.clear();
    render(<Dashboard />);
    expect(tile()).toHaveTextContent('—');
  });
});
