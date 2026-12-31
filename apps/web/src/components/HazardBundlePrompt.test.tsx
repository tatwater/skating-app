import { bundledHazardIds, openPostSheet, toggleBundleOptOut } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSheet } from '@/lib/sheetStore';
import { convexReact, fakes } from './skater/testMocks';

vi.mock('convex/react', () => convexReact);

import {
  type BundleCandidate,
  HazardBundlePrompt,
  HazardBundlePromptView,
} from './HazardBundlePrompt';
import { carryHazard } from './skater/sheet/StackedHazard';

const CANDIDATES: BundleCandidate[] = [
  { _id: 'h1', type: 'open_water', firstReportedAt: 1, createdAt: 1 },
  { _id: 'h2', type: 'pressure_ridge', firstReportedAt: 2, createdAt: 2 },
];

/** Drives the view with the same opt-out state the report form holds. */
function renderPrompt(candidates: BundleCandidate[] = CANDIDATES) {
  let selected: string[] = [];
  function Wrapper() {
    const [optedOut, setOptedOut] = useState<string[]>([]);
    selected = bundledHazardIds(
      candidates.map((c) => c._id),
      optedOut,
    );
    return (
      <HazardBundlePromptView
        candidates={candidates}
        selectedIds={selected}
        onToggle={(id, checked) => setOptedOut((prev) => toggleBundleOptOut(prev, id, checked))}
      />
    );
  }
  render(<Wrapper />);
  return { getSelected: () => selected };
}

it('calls each by what the rest of the sheet calls it, and by its own where the lake hasn’t it yet', () => {
  const told = new Map([
    ['h2', { label: 'Pressure ridge', where: 'By Shaker Bridge, the middle one', called: 'x' }],
  ]);
  render(
    <HazardBundlePromptView
      candidates={CANDIDATES.map((c) => ({ ...c, subAreaName: 'North Cove' }))}
      selectedIds={[]}
      onToggle={() => {}}
      told={told}
    />,
  );
  expect(screen.getByRole('checkbox', { name: /Pressure ridge/ })).toHaveAccessibleName(
    /the middle one/,
  );
  expect(screen.getByRole('checkbox', { name: /Open water/ })).toHaveAccessibleName(/North Cove/);
});

it('says what’s been said of one since, in its kind’s own words, as every other list does', () => {
  render(
    <HazardBundlePromptView
      candidates={[
        { ...(CANDIDATES[0] as BundleCandidate), healingState: 'disputed' },
        { ...(CANDIDATES[1] as BundleCandidate), healingState: 'healing_unsafe' },
        {
          ...(CANDIDATES[0] as BundleCandidate),
          _id: 'h3',
          type: 'ridge_crossing',
          healingState: 'healing_unsafe',
          provisional: true,
        },
      ]}
      selectedIds={[]}
      onToggle={() => {}}
    />,
  );
  const names = screen.getAllByRole('checkbox').map((box) => box.closest('div')?.textContent);
  expect(names[0]).toMatch(/^Open water \/ leadDisputed/);
  expect(names[1]).toMatch(/^Pressure ridgeHealing/);
  expect(names[2]).toMatch(/^Ridge crossingDiceyUnconfirmed/);
  expect(names[2]).not.toMatch(/Healing/);
});

describe('HazardBundlePromptView', () => {
  // Attaching changes how an observation is attributed and how it presents in the feed, so every
  // hazard about to be bundled is named on screen — nothing is ever attached invisibly (D55).
  it('itemises every candidate rather than just counting them', () => {
    renderPrompt();
    expect(screen.getByText('Open water / lead')).toBeInTheDocument();
    expect(screen.getByText('Pressure ridge')).toBeInTheDocument();
  });

  it('two of a kind say which is which, and each can be looked at on the map', () => {
    const onLook = vi.fn();
    const at = (lat: number) => ({ minLat: lat, maxLat: lat, minLng: -72, maxLng: -72 });
    render(
      <HazardBundlePromptView
        candidates={[
          { ...(CANDIDATES[0] as BundleCandidate), bbox: at(43.61) },
          { ...(CANDIDATES[0] as BundleCandidate), _id: 'h3', bbox: at(43.6) },
        ]}
        selectedIds={[]}
        onToggle={vi.fn()}
        place={{ landmarks: [{ name: 'Shaker Bridge', point: { lat: 43.605, lng: -72 } }] }}
        onLook={onLook}
      />,
    );
    expect(screen.getByText(/^About 1,800 ft north of Shaker Bridge · Reported/)).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'See on map: Open water / lead · About 1,800 ft south of Shaker Bridge',
      }),
    );
    expect(onLook).toHaveBeenCalledExactlyOnceWith('h3', 'Open water / lead');
  });

  it('starts pre-checked', () => {
    const { getSelected } = renderPrompt();
    expect(getSelected()).toEqual(['h1', 'h2']);
    for (const box of screen.getAllByRole('checkbox')) {
      expect(box).toBeChecked();
    }
  });

  it('drops just the one the author unchecks', () => {
    const { getSelected } = renderPrompt();
    fireEvent.click(screen.getAllByRole('checkbox')[0] as HTMLElement);
    expect(getSelected()).toEqual(['h2']);
  });

  it('re-checking puts it back', () => {
    const { getSelected } = renderPrompt();
    const first = screen.getAllByRole('checkbox')[0] as HTMLElement;
    fireEvent.click(first);
    fireEvent.click(first);
    expect(getSelected()).toEqual(['h1', 'h2']);
  });

  // Declining must not read as discarding — the hazard is already on the map and stays there.
  it('says the hazards stay on the map either way', () => {
    renderPrompt();
    expect(screen.getByText(/stay on the map either way/)).toBeInTheDocument();
  });

  it('renders nothing when the skater flagged nothing here', () => {
    const { container } = render(
      <HazardBundlePromptView candidates={[]} selectedIds={[]} onToggle={() => {}} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

describe('HazardBundlePrompt', () => {
  afterEach(() => act(() => setSheet(null)));

  // A hazard drawn from the report is dated by it, so the server lists it with the rest.
  it('leaves out one drawn from this report, which already carries it', () => {
    let id = 0;
    const post = openPostSheet('body', { waterBodyId: 'mascoma' }, Date.now(), () => `id${id++}`);
    setSheet(post);
    fakes.queries.set('hazards:listBundleCandidates', CANDIDATES);
    const onCandidates = vi.fn();
    render(
      <HazardBundlePrompt
        waterBodyId="mascoma"
        skateEndTime={1_000}
        selectedIds={['h1', 'h2']}
        onToggle={() => {}}
        onCandidates={onCandidates}
      />,
    );
    expect(onCandidates).toHaveBeenLastCalledWith(['h1', 'h2']);
    act(() => carryHazard(post.reports[0]?.id ?? '', 'h1'));
    expect(onCandidates).toHaveBeenLastCalledWith(['h2']);
    expect(screen.getByText('You flagged 1 hazard here')).toBeInTheDocument();
    expect(screen.queryByText('Open water / lead')).toBeNull();
  });
});
