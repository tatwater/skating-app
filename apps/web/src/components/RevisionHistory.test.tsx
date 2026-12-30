import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { convexReact, fakes, resetFakes } from './skater/testMocks';

vi.mock('convex/react', () => convexReact);
const role = vi.hoisted(() => ({ isModerator: true }));
vi.mock('../lib/useRole', () => ({ useRole: () => role }));

import { UnitsProvider } from '../lib/units';
import { RevisionHistory } from './RevisionHistory';

const at = (lng: number) => ({
  geometryKind: 'point_radius',
  geometry: { type: 'Point', coordinates: [lng, 43.63] },
  radiusMeters: 15,
});
const revisions = [
  { snapshot: at(-72.15), replacedAt: Date.now() - 3_600_000, authorUsername: 'sberman' },
];

beforeEach(() => {
  resetFakes();
  role.isModerator = true;
  fakes.queries.set('contentRevisions:countForTarget', 1);
  fakes.queries.set('contentRevisions:listForTarget', { live: at(-72.14), revisions });
});

const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit history · 1' }));
  return screen.findByRole('dialog');
};

describe('a hazard its author moved', () => {
  it('tells a moderator that it was, from where to where', async () => {
    render(<RevisionHistory targetType="hazard" targetId="h1" />);
    const dialog = await open();
    expect(
      within(dialog).getByRole('heading', { name: 'What the author changed on this hazard' }),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent('One edit, by sberman');
    expect(dialog).toHaveTextContent('43.63000, -72.15000');
    expect(dialog).toHaveTextContent(/43\.63000, -72\.14000.*moved about 0\.5 miles/);
  });

  it('tells it in the units they read in', async () => {
    render(
      <UnitsProvider units="metric">
        <RevisionHistory targetType="hazard" targetId="h1" />
      </UnitsProvider>,
    );
    expect(await open()).toHaveTextContent(/43\.63000, -72\.14000.*moved about 800 m/);
  });

  it('is nobody else’s to read, and isn’t asked for', () => {
    role.isModerator = false;
    const { container } = render(<RevisionHistory targetType="hazard" targetId="h1" />);
    expect(container).toBeEmptyDOMElement();
    expect(fakes.calls).toEqual([]);
  });

  it('never moved, has nothing to open', () => {
    fakes.queries.set('contentRevisions:countForTarget', 0);
    const { container } = render(<RevisionHistory targetType="hazard" targetId="h1" />);
    expect(container).toBeEmptyDOMElement();
  });
});

it('a report’s and a post’s keep their own words', async () => {
  fakes.queries.set('contentRevisions:listForTarget', {
    live: {},
    revisions: [{ ...revisions[0], snapshot: {} }],
  });
  const { unmount } = render(<RevisionHistory targetType="report" targetId="r1" />);
  let dialog = await open();
  expect(within(dialog).getByRole('heading', { name: 'What the author changed' })).toBeVisible();
  expect(dialog).toHaveTextContent("Nothing in the report's content changed.");
  unmount();
  render(<RevisionHistory targetType="post" targetId="p1" />);
  dialog = await open();
  expect(
    within(dialog).getByRole('heading', { name: 'What the author changed on this post' }),
  ).toBeVisible();
});
