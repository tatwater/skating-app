/**
 * A link whose id isn't one (mistyped, cut short, or pasted from another page) shows the page's own
 * "not found". Only the page's first read answers such an id with `null`; the server refuses every
 * other call it's in, and a refused read throws while the page renders. So Convex is faked here the
 * way the server behaves: any read but the first, sent the link's id, throws.
 */

import { render, screen } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSkaterMapStore } from '@/stores/skaterMapStore';

import {
  convexWithActions,
  panelRouter,
  polyfillAnimate,
  resetPanelFakes,
} from './panels/panelTestMocks';
import { fakes, resetFakes } from './testMocks';

const BAD = 'nonsense';
const FIRST = new Set(['waterBodies:get', 'reports:get', 'hazards:get', 'bounties:getDetail']);
/**
 * These take any id too, and answer a bad one with nothing: what's around a report, asked at once since the
 * page shows without it, and whether the report is the reader's own, taken down, asked once it isn't there.
 */
const ANY_ID = new Set(['hazards:aroundReport', 'moderation:ownReportTakedown']);

vi.mock('convex/react', () => ({
  ...convexWithActions,
  useQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    if (args !== 'skip' && !FIRST.has(name) && JSON.stringify(args).includes(BAD)) {
      throw new Error(`ArgumentValidationError: ${name}`);
    }
    return convexWithActions.useQuery(ref, args);
  },
  useConvex: () => ({ query: async () => null }),
}));
vi.mock('@tanstack/react-router', () => ({
  ...panelRouter,
  useRouter: () => ({
    state: {},
    history: { location: { state: {} }, push: fakes.push, replace: vi.fn(), back: vi.fn() },
  }),
}));
vi.mock('@/lib/analytics', async (load) => ({
  ...(await load<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture: fakes.capture }),
}));

import { LakeBehind } from './lake/LakeBehind';
import { LakePage } from './lake/LakePage';
import { lakeSearchSchema } from './lake/lakeSearch';
import { useSkaterMapData } from './map/useSkaterMapData';
import { BountyPanel } from './panels/BountyPanel';
import { HazardPanel } from './panels/HazardPanel';
import { PanelColumn } from './panels/InsetCard';
import { PanelDrawerHost } from './panels/PanelDrawer';
import { useBountyLakeId, useHazardLakeId, useReportLakeId } from './panels/panelLake';
import { ReportPanel } from './panels/ReportPanel';

const VIEW = { minLng: -73.4, minLat: 44.3, maxLng: -72.9, maxLat: 44.7 };

/** The shell's map, reading whatever the page asks it to show. */
function MapReads() {
  const spec = useSkaterMapStore((s) => s.specs.flow ?? s.specs.view);
  return spec === null ? null : <SpecReads spec={spec} />;
}
function SpecReads({ spec }: { spec: Parameters<typeof useSkaterMapData>[0]['spec'] }) {
  useSkaterMapData({ query: { viewport: VIEW, zoom: 12 }, spec, now: Date.now() });
  return null;
}

const Card = ({ lakeId, children }: { lakeId: string | undefined; children: ReactNode }) => (
  <PanelColumn behind={<LakeBehind waterBodyId={lakeId} />}>{children}</PanelColumn>
);
function ReportRoute() {
  return (
    <Card lakeId={useReportLakeId(BAD)}>
      <ReportPanel reportId={BAD} />
    </Card>
  );
}
function HazardRoute() {
  return (
    <Card lakeId={useHazardLakeId(BAD)}>
      <HazardPanel hazardId={BAD} />
    </Card>
  );
}
function BountyRoute() {
  return (
    <Card lakeId={useBountyLakeId(BAD)}>
      <BountyPanel bountyId={BAD} />
    </Card>
  );
}

const PAGES: Array<[string, string, string, () => ReactNode]> = [
  [
    '/water',
    'waterBodies:get',
    'Lake not found',
    () => <LakePage id={BAD} search={lakeSearchSchema.parse({})} />,
  ],
  ['/report', 'reports:get', 'Report not available', () => <ReportRoute />],
  ['/hazard', 'hazards:get', 'Hazard not found', () => <HazardRoute />],
  ['/bounty', 'bounties:getDetail', 'Bounty not available', () => <BountyRoute />],
  [
    '/latest?report=',
    'reports:get',
    'Report not available',
    () => (
      <PanelDrawerHost
        drawer={<ReportPanel reportId={BAD} host={{ backTo: 'Latest', onClose: () => {} }} />}
      >
        <p>the feed</p>
      </PanelDrawerHost>
    ),
  ],
];

beforeAll(() => {
  polyfillAnimate();
  // jsdom has no Web Animations; Base UI's scroll area asks for them.
  Element.prototype.getAnimations ??= () => [];
});
beforeEach(() => {
  resetFakes();
  resetPanelFakes();
  fakes.queries.set('profiles:current', { _id: 'me', status: 'active', role: 'member' });
  fakes.queries.set('moderation:ownReportTakedown', null);
  useSkaterMapStore.setState({ specs: { view: null, flow: null } });
});

describe.each(PAGES)('%s with an id that isn’t one', (_path, first, title, page) => {
  const tree = () => (
    <>
      {page()}
      <MapReads />
    </>
  );

  it('asks only the read that can say so, while it waits and once it has', async () => {
    // Waiting for the answer: nothing else may ask yet.
    const { rerender } = render(tree());
    fakes.queries.set(first, null);
    rerender(tree());
    expect(await screen.findByText(title)).toBeInTheDocument();
    const asked = fakes.calls.filter(
      (c) => JSON.stringify(c.args).includes(BAD) && !ANY_ID.has(c.name),
    );
    expect(new Set(asked.map((c) => c.name))).toEqual(new Set([first]));
  });
});
