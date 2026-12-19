/**
 * Story support: Machinery › Enrichment inside the console's frame at board 6.3's width (1440), so a
 * story can be set beside the board and read the same — the page drawn from the fixtures, the run
 * writes through the real write path against a fake server (`StoryWrites`), the log and *Afterwards*
 * from fixtures. The open run is held in state, so a story can be driven like the page. Story-only;
 * nothing in the app imports it.
 */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowUpRightFromSquare,
  faEngine,
  faInbox,
  faMapLocationDot,
  faTachographDigital,
  faUsers,
} from '@fortawesome/sharp-light-svg-icons';
import type { ConsoleTier } from '@skating/core';
import { type RefObject, useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';

import { OverviewLamp } from '../../overview/overviewStatus';
import type { ChainStatus } from '../../reads/joinChain';
import { zoneNote } from '../../shell/timeWords';
import type { RunWrites } from '../actions/useRunWrites';
import { type BoardCalls, fixtureTail, StoryWrites } from '../corpus/runBoard';
import { MachineryLanes } from '../MachineryLanes';
import type { LaneTailView, RunRowView } from '../machineryTypes';
import { Afterwards } from '../runs/Afterwards';
import { afterwardsModel } from '../runs/afterwardsModel';
import type { RunDetailState, RunPages } from '../runs/RunDetail';
import { RunsView } from '../runs/RunsView';
import { withMonths } from '../runs/runRows';
import type { RunView } from '../runs/runViews';
import { EnrichmentHead } from './EnrichmentHead';
import { EnrichmentRunView, type StepsState } from './EnrichmentRunView';
import {
  AFTERWARDS_FAILED,
  BOARD_ROWS,
  depthSteps,
  FIXTURE_RULE,
  failedLoadEvents,
  NOW,
  viewForRow,
  ZONE,
} from './enrichmentFixtures';
import {
  ENRICHMENT_LOOK,
  type EnrichmentHeadView,
  type EnrichmentStepsView,
  headModel,
} from './enrichmentModel';
import * as W from './enrichmentWords';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

export type EnrichmentBoardProps = {
  rows?: readonly RunRowView[];
  status?: ChainStatus;
  indexed?: boolean;
  head?: EnrichmentHeadView | undefined;
  tail?: LaneTailView;
  /** The row open at the start. */
  initialOpen?: string | null;
  /** The run a row opens (the fixtures' by default). */
  viewFor?: (row: RunRowView) => RunView;
  steps?: (view: RunView) => StepsState;
  /** The viewer can't write (no `machinery.enrichment`): no action bar. */
  readOnly?: boolean;
  calls?: BoardCalls;
  /** Where a command's copy goes. */
  onCopyCommand?: (text: string) => boolean;
  /** The console's own deployment; dev's by default, as the fixtures' runs recorded. */
  consoleTier?: ConsoleTier;
  /** The frame's size; the board's 1440 × 900 by default. */
  className?: string;
};

const stepsFor = (view: RunView): StepsState => ({
  kind: 'view',
  view:
    view.doc.kind === 'lake_depth'
      ? depthSteps(view.doc._id)
      : ({ pipeline: null, rows: [] } as EnrichmentStepsView),
});

export function EnrichmentBoard({
  rows = BOARD_ROWS,
  status = 'done',
  indexed = true,
  head,
  tail = { state: 'stalled', at: NOW - 52 * 60_000 },
  initialOpen = null,
  viewFor = viewForRow,
  steps = stepsFor,
  readOnly = false,
  calls,
  onCopyCommand,
  consoleTier = 'dev',
  className = 'h-[56.25rem] w-[90rem]',
}: EnrichmentBoardProps) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  const pane = useRef<HTMLElement | null>(null);
  const row = rows.find((r) => r.id === open);
  const model = headModel(head);
  const detail: RunDetailState =
    row === undefined ? { kind: 'none' } : { kind: 'run', view: viewFor(row) };
  return (
    <AppShell
      className={className}
      railHead={
        <span className="mb-(--space-2_5) flex h-(--space-8) items-center justify-center text-logo font-extrabold tracking-logo text-fg italic">
          GLI
        </span>
      }
      rail={MODES.map((m) => (
        <ShellRailItem
          key={m.key}
          goKey={m.key}
          name={m.name}
          icon={<FontAwesomeIcon icon={m.icon} />}
          current={m.name === 'Machinery'}
          href={`#${m.name.toLowerCase()}`}
          onClick={(e) => e.preventDefault()}
        />
      ))}
      railFoot={
        <>
          <ShellRailItem
            variant="app"
            goKey="A"
            name="App"
            icon={<FontAwesomeIcon icon={faArrowUpRightFromSquare} />}
            href="#app"
            onClick={(e) => e.preventDefault()}
          />
          <RailViewer name="Teagan Atwater" />
        </>
      }
      topCenter={
        <SeasonTape
          season="Winter 2026–27"
          badge="Day 10"
          ticks={[0.146, 0.288, 0.43, 0.58, 0.712, 0.858]}
          marks={[{ at: 0.05, kind: 'now', title: 'Today', detail: '12 Oct' }]}
        />
      }
      topEnd={<SearchTrigger />}
      pageKeys={[
        { keys: 'Tab', label: 'panels' },
        { keys: '↑↓', label: 'move' },
        { keys: 'G', label: 'go to' },
        { keys: '?', label: 'keys' },
      ]}
      lamp={<OverviewLamp state="live" />}
    >
      <StoryWrites {...(calls !== undefined && { calls })}>
        {(writes) => (
          <RunsView
            lane="enrichment"
            sidebar={
              <MachineryLanes
                tails={{ corpus: { state: 'ok', at: NOW - 2 * 86_400_000 }, enrichment: tail }}
                selected="enrichment"
                now={NOW}
              />
            }
            head={(narrow) => (
              <EnrichmentHead
                head={model}
                narrow={narrow}
                zone={zoneNote(NOW, ZONE)}
                corpusLink={
                  <a
                    href="#corpus"
                    className="text-kick leading-none font-semibold tracking-kick text-fg2 uppercase"
                  >
                    {W.TO_CORPUS}
                  </a>
                }
                waitingLink={
                  <a href="#bodies" className="text-assist text-fg2">
                    {W.WAITING_LINK}
                  </a>
                }
              />
            )}
            list={{ entries: withMonths(rows, NOW, ZONE, ENRICHMENT_LOOK), status, indexed }}
            selectedId={open}
            onOpen={(id) => setOpen(id)}
            onClose={() => setOpen(null)}
            detail={detail}
            pages={boardPages(
              readOnly ? null : writes,
              pane,
              model,
              head?.depthBySource,
              steps,
              onCopyCommand,
              consoleTier,
            )}
            now={NOW}
            timeZone={ZONE}
            detailRef={pane}
          />
        )}
      </StoryWrites>
    </AppShell>
  );
}

function boardPages(
  writes: RunWrites | null,
  pane: RefObject<HTMLElement | null>,
  head: ReturnType<typeof headModel>,
  bySource: EnrichmentHeadView['depthBySource'] | undefined,
  steps: (view: RunView) => StepsState,
  onCopyCommand: ((text: string) => boolean) | undefined,
  consoleTier: ConsoleTier,
): RunPages {
  return {
    campaign: () => null,
    run: (view) => (
      <EnrichmentRunView
        view={view}
        now={NOW}
        timeZone={ZONE}
        consoleTier={consoleTier}
        tail={fixtureTail(failedLoadEvents(), false)}
        steps={steps(view)}
        head={head}
        bySource={bySource}
        writes={writes}
        pane={pane}
        rule={FIXTURE_RULE}
        afterwards={(a) => (
          <Afterwards
            model={afterwardsModel(AFTERWARDS_FAILED, NOW, a.now, a.timeZone, FIXTURE_RULE, a.open)}
          />
        )}
        {...(onCopyCommand !== undefined && { onCopyCommand })}
      />
    ),
  };
}
