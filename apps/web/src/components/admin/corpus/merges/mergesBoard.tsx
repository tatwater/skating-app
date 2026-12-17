/**
 * Story support: Hazard merges inside the console's frame at the board's 1440 × 900, its place held
 * in state so a story can drive it like the page, its map a still (no tiles). Story-only; nothing in
 * the app imports it.
 */
import type { Season } from '@skating/core';
import { useState } from 'react';

import { LANE_COUNTS } from '../../bodies/bodiesFixtures';
import { InboxMapStill } from '../../inbox/map/InboxMap';
import type { Count } from '../../overview/overviewModel';
import type { Loadable } from '../../reads/consoleReads';
import { CorpusLanes } from '../CorpusLanes';
import { CorpusBoardShell } from '../corpusBoard';
import { BOARD_LANES } from '../corpusBoardFixtures';
import { MeasuredWidth } from '../handlers/CorpusInspectorStory';
import { HEAD_MAP_MAX_ZOOM } from '../map/CorpusHeadMap';
import { sidebarLanes } from '../useCorpusSidebar';
import { HazardMergeMapView, MERGE_MAP_HEIGHT, mergeMapState } from './HazardMergeMap';
import { HazardMergesView, type MergesInspectorState } from './HazardMergesView';
import type { MergeListData } from './MergesTable';
import { CURRENT, MASCOMA_OUTLINE, NOW, ZONE } from './mergesFixtures';
import type { MergeShapes, MergeView } from './mergesModel';
import { HAZARD_MERGES_LANE, type MergeTab } from './mergesSearch';

export type MergesBoardProps = {
  season?: Season;
  rows: readonly MergeView[];
  /** The list's state; `done` with `rows` by default. */
  status?: MergeListData['status'];
  count?: Count | null;
  /** The merge open at first, by its id. */
  open?: string | null;
  /** The inspector drawn in place of the open merge (loading, failed). */
  inspector?: MergesInspectorState;
  /** Each merge's map read; a failure draws the band's. */
  shapesFor?: (view: MergeView) => Loadable<MergeShapes | null>;
  may?: boolean;
  onUnmerge?: (reason: string) => Promise<boolean>;
  pending?: boolean;
  openWith?: string;
  className?: string;
};

export function MergesBoard({
  season = CURRENT,
  rows,
  status = 'done',
  count,
  open = null,
  inspector,
  shapesFor = () => null,
  may = true,
  onUnmerge = async () => true,
  pending = false,
  openWith,
  className,
}: MergesBoardProps) {
  const [tab, setTab] = useState<MergeTab | null>(null);
  const [item, setItem] = useState<string | null>(open);
  const shown = rows.filter(
    (r) =>
      tab === null ||
      (tab === 'unmerged' ? r.state.kind === 'unmerged' : r.state.kind !== 'unmerged'),
  );
  const view = item === null ? null : (rows.find((r) => r.actionId === item) ?? null);
  return (
    <CorpusBoardShell
      {...(className !== undefined && { className })}
      status={[<span key="updated">Updated 14:12</span>]}
    >
      <HazardMergesView
        sidebar={
          <CorpusLanes
            lanes={sidebarLanes(BOARD_LANES, LANE_COUNTS, true)}
            selected={HAZARD_MERGES_LANE}
            onSelect={() => {}}
          />
        }
        season={season}
        current={CURRENT}
        tab={tab}
        onSeasonChange={() => {}}
        onTabChange={setTab}
        count={count === undefined ? { count: rows.length, capped: false } : count}
        list={{ status, rows: status === 'done' ? shown : [], pages: 1 }}
        onRetryList={() => {}}
        inspector={
          inspector ??
          (item === null
            ? { kind: 'none' }
            : view === null
              ? { kind: 'missing' }
              : { kind: 'item', view })
        }
        renderMap={(v) => (
          <HazardMergeMapView
            state={mergeMapState(v, CURRENT, shapesFor(v), {
              available: true,
              body: { polygon: MASCOMA_OUTLINE } as never,
            })}
            onRetry={() => {}}
            renderMap={(scene) => (
              <MeasuredWidth width={undefined}>
                {(w) => (
                  <InboxMapStill
                    view={scene}
                    width={w}
                    height={MERGE_MAP_HEIGHT}
                    maxZoom={HEAD_MAP_MAX_ZOOM}
                  />
                )}
              </MeasuredWidth>
            )}
          />
        )}
        may={may}
        onUnmerge={onUnmerge}
        pending={pending}
        onOpenItem={setItem}
        onCloseItem={() => setItem(null)}
        now={NOW}
        timeZone={ZONE}
        // biome-ignore lint/a11y/useAnchorContent: the link chip renders its label into it
        linkFor={(path) => <a href={path} />}
        {...(openWith !== undefined && { openWith })}
      />
    </CorpusBoardShell>
  );
}
