import {
  openPostSheet,
  type PostSheet,
  type SheetReport,
  sheetReducer,
  trackDistance,
} from '@skating/core';
import { render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setSheet } from '@/lib/sheetStore';
import { installFakeStore, reloadPage, stubObjectUrls } from '@/lib/sheetStore.fixtures';
import { UnitsProvider } from '@/lib/units';
import { AddTrack } from './AddTrack';

const h = vi.hoisted(() => ({ mine: undefined as unknown }));
vi.mock('convex/react', () => ({
  useQuery: (ref: unknown, args: unknown) =>
    args !== 'skip' && getFunctionName(ref as never) === 'gpsActivities:listMine'
      ? h.mine
      : undefined,
  useConvex: () => ({ query: vi.fn(), mutation: vi.fn() }),
  useMutation: () => vi.fn(),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));

/** About 1.1 km a step, due north. */
const line = (steps: number, each = 0.01) =>
  Array.from({ length: steps + 1 }, (_, i) => [-72.1, 43.6 + i * each]);
const skate = (coordinates: number[][]) => [
  { activityId: 'a1', path: { type: 'LineString', coordinates } },
];

beforeEach(() => {
  window.localStorage.clear();
  stubObjectUrls();
  installFakeStore();
  reloadPage('user_1');
  h.mine = undefined;
});

describe('AddTrack — how far the track went', () => {
  function show({
    hidden = false,
    editing = false,
    file = false,
    units = 'us' as 'us' | 'metric',
  } = {}) {
    const post = openPostSheet('body', { waterBodyId: 'b1', bodyName: 'Morey' }, Date.now(), () =>
      crypto.randomUUID(),
    );
    const first = post.reports[0] as SheetReport;
    const report: SheetReport = {
      ...first,
      activityId: 'a1',
      ...(file ? { fileTrack: {} as never } : {}),
      sheet: hidden
        ? sheetReducer(first.sheet, { type: 'setScalar', key: 'showPutIn', value: false })
        : first.sheet,
    };
    const open: PostSheet = {
      ...post,
      reports: [report],
      ...(editing ? { mode: { kind: 'edit', reportId: 'rep-1' } } : {}),
    };
    setSheet(open);
    return render(
      <UnitsProvider units={units}>
        <AddTrack report={report} timeZone="UTC" />
      </UnitsProvider>,
    );
  }
  const said = () => document.querySelector('[data-slot="track-distance"]')?.textContent ?? null;

  it('says it in the reader’s own units', () => {
    h.mine = skate(line(9));
    show();
    expect(said()).toMatch(/^Your track, 6\.2 miles$/);
    expect(trackDistance(line(9))).toBeGreaterThan(9_000);
  });

  it('in kilometers for someone who reads those', () => {
    h.mine = skate(line(9));
    show({ units: 'metric' });
    expect(said()).toMatch(/^Your track, 10 (km|kilometers)$/);
  });

  it('with the launch hidden, says what readers are told', () => {
    h.mine = skate(line(9));
    show({ hidden: true });
    expect(said()).toMatch(
      /^Your track, 6\.2 miles\. Readers see [\d.]+ miles, without the ends near your launch\.$/,
    );
  });

  it('stays with the track while the report is edited, with nothing to remove', () => {
    h.mine = skate(line(9));
    show({ editing: true, file: true });
    expect(said()).toMatch(/^Your track/);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a few meters of a track is not “0 miles”: it says nothing', () => {
    h.mine = skate(line(3, 0.00001));
    show();
    expect(said()).toBeNull();
  });

  it('says nothing while the track is still being read', () => {
    show();
    expect(said()).toBeNull();
  });
});
