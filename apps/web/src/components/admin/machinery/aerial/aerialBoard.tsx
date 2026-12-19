/**
 * Story support: Machinery › Summer aerial inside the console's frame at 1440 × 900 (or a phone's
 * 360), so a story reads as the page does — the sidebar with *Summer aerial* beside Imagery, the
 * builds, and the open build drawn from the fixtures, the run writes through the real write path
 * against a fake server (`StoryWrites`), the tail from a fixture log. The open build is held in
 * state, so a story can be driven like the page. Story-only; nothing in the app imports it.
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
import { useRef, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';

import { OverviewLamp } from '../../overview/overviewStatus';
import { type BoardCalls, StoryWrites } from '../corpus/runBoard';
import { MachineryLanes } from '../MachineryLanes';
import type { AerialBuildPageView, AerialBuildsView, LaneTailView } from '../machineryTypes';
import { RunTail } from '../runs/RunTail';
import type { RunEventView } from '../runs/runViews';
import { AerialBuildView } from './AerialBuildView';
import { type AerialDetail, AerialPage } from './AerialPage';
import { buildRow, NOW, stageEvents, withWait, ZONE } from './aerialFixtures';
import { buildRowModel, runsOf } from './aerialModel';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

export type AerialBoardProps = {
  /** The page's clock. */
  now?: number;
  builds?: AerialBuildsView | null;
  /** Each build's read by campaign id; `null` for one with nothing reported yet. */
  views?: Readonly<Record<string, AerialBuildPageView | null>>;
  /** The build open at the start (a campaign id), or `missing` for a `?run=` that isn't a stage row. */
  initialOpen?: string | null;
  /** The sidebar's Summer aerial tail. */
  tail?: LaneTailView;
  /** The tail's lines; by default each stage row's own log (`stageEvents`), as the page reads it. */
  events?: readonly RunEventView[];
  /** The viewer can't write (no `machinery.enrichment`): no action bar. */
  readOnly?: boolean;
  /** The fake server refuses every write. */
  refuse?: boolean;
  calls?: BoardCalls;
  onCopyCommand?: (text: string) => boolean;
  /** The frame's size; 1440 × 900 by default. */
  className?: string;
};

type Views = Readonly<Record<string, AerialBuildPageView | null>>;

/** No builds: one object, so the reads below never re-seed from a default made fresh each render. */
const NO_VIEWS: Views = {};

/** The page's reads, as the fake server moves them. */
type Reads = {
  /** The story's views and clock, as passed: a change to either re-seeds the reads. */
  base: Views;
  now: number;
  /** What the page reads now. */
  reads: Views;
  /** The builds the last landed wait moved, which its Undo puts back (and nothing else). */
  moved: readonly string[];
};

export function AerialBoard({
  now = NOW,
  builds = { builds: [], more: false },
  views = NO_VIEWS,
  initialOpen = null,
  tail = { state: 'running', at: now },
  events,
  readOnly = false,
  refuse = false,
  calls,
  onCopyCommand,
  className = 'h-[56.25rem] w-[90rem]',
}: AerialBoardProps) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  const pane = useRef<HTMLElement | null>(null);
  // The reads, moved by the fake server as Convex's would be: a landed wait holds its stage, and
  // its Undo puts that build back. New views or a new clock from the story start them over.
  const [store, setStore] = useState<Reads>(() => ({ base: views, now, reads: views, moved: [] }));
  if (store.base !== views || store.now !== now) {
    setStore({ base: views, now, reads: views, moved: [] });
  }
  const reads = store.reads;
  const [landed] = useState(() => ({
    waited: (runId: string, until: number) =>
      setStore((s) => {
        const moved: string[] = [];
        const next = Object.fromEntries(
          Object.entries(s.reads).map(([id, v]) => {
            if (v === null || !runsOf(v).some((r) => r.id === runId)) return [id, v];
            moved.push(id);
            return [id, withWait(v, runId, until, s.now)];
          }),
        );
        return { ...s, reads: next, moved };
      }),
    undone: (actionId: string) => {
      if (actionId !== 'act_wait') return;
      setStore((s) => ({
        ...s,
        reads: { ...s.reads, ...Object.fromEntries(s.moved.map((id) => [id, s.base[id] ?? null])) },
        moved: [],
      }));
    },
  }));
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
          badge="Day 30"
          ticks={[0.146, 0.288, 0.43, 0.58, 0.712, 0.858]}
          marks={[{ at: 0.18, kind: 'now', title: 'Today', detail: '1 Dec' }]}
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
      <StoryWrites
        refuse={refuse}
        now={now}
        landed={landed}
        {...(calls !== undefined && { calls })}
      >
        {(writes) => {
          const view = open === null || open === 'missing' ? undefined : reads[open];
          const detail: AerialDetail =
            open === null
              ? { kind: 'none' }
              : open === 'missing'
                ? { kind: 'missing' }
                : {
                    kind: 'page',
                    node: (
                      <AerialBuildView
                        key={open}
                        campaignId={open}
                        view={view ?? null}
                        now={now}
                        timeZone={ZONE}
                        consoleTier="dev"
                        tail={(t) => {
                          const run =
                            view == null ? undefined : runsOf(view).find((r) => r.id === t.runId);
                          return (
                            <RunTail
                              {...t}
                              events={events ?? (run === undefined ? [] : stageEvents(run))}
                              more={false}
                            />
                          );
                        }}
                        writes={readOnly ? null : writes}
                        pane={pane}
                        {...(onCopyCommand !== undefined && { onCopyCommand })}
                      />
                    ),
                  };
          return (
            <AerialPage
              sidebar={
                <MachineryLanes
                  tails={{
                    corpus: { state: 'ok', at: now - 2 * 86_400_000 },
                    enrichment: { state: 'ok', at: now - 3 * 3_600_000 },
                    aerial: tail,
                  }}
                  selected="aerial"
                  now={now}
                />
              }
              list={{
                // A build a landed wait moved lists from its moved read, as the server's list would.
                rows: (builds?.builds ?? []).map((b) => {
                  const moved = store.moved.includes(b.campaignId) ? reads[b.campaignId] : null;
                  return buildRowModel(
                    moved == null ? b : { ...buildRow(moved), campaignId: b.campaignId },
                    now,
                    ZONE,
                  );
                }),
                status: builds === null ? 'loading' : 'done',
                more: builds?.more ?? false,
              }}
              selectedId={open}
              onOpen={(id) => setOpen(id)}
              onClose={() => setOpen(null)}
              detail={detail}
              now={now}
              timeZone={ZONE}
              detailRef={pane}
            />
          );
        }}
      </StoryWrites>
    </AppShell>
  );
}
