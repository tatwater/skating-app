import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **The old Dashboard's catalog panel, before any measure** (D474): the command it names records on
 * the deployment it reaches, so it is this console's own — `--prod` on production's — and none on a
 * console that can't tell. Only Convex's read hook and the root route's tier are stood in.
 */

const h = { tier: 'dev' as 'production' | 'dev' | 'unknown' };

vi.mock('convex/react', async (orig) => ({
  ...(await orig<typeof import('convex/react')>()),
  useQuery: () => [],
}));
vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  useLoaderData: () => ({ tier: h.tier, origin: '' }),
}));

const { CatalogCoverage } = await import('./CatalogCoverage');

beforeEach(() => {
  h.tier = 'dev';
});

describe('the catalog panel with no measure yet', () => {
  it('names dev’s command on dev’s console', () => {
    render(<CatalogCoverage />);
    expect(screen.getByText('pnpm --filter @skating/etl measure-3dhp')).toBeInTheDocument();
  });

  it('names the --prod form on production’s console', () => {
    h.tier = 'production';
    render(<CatalogCoverage />);
    expect(screen.getByText('pnpm --filter @skating/etl measure-3dhp --prod')).toBeInTheDocument();
  });

  it('names none on a console that can’t tell', () => {
    h.tier = 'unknown';
    const { container } = render(<CatalogCoverage />);
    expect(container).toHaveTextContent('can’t tell which deployment it’s on');
    expect(container).not.toHaveTextContent('measure-3dhp');
  });
});
