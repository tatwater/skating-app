import { ConvexError } from 'convex/values';
import { type ReactNode, useRef, useState } from 'react';

import { createToastManager, Toaster } from '@/components/kit/toast';

import { InspectorProvider } from '../../inspector/inspectorContext';
import { UndoProvider, type UndoServer, useUndo } from '../../shell/undo';
import { type RunServer, type RunWrites, useRunWrites } from '../actions/useRunWrites';
import { RunTail } from '../runs/RunTail';
import type {
  CampaignView as CampaignData,
  RunView as RunData,
  RunEventView,
} from '../runs/runViews';
import { type AfterwardsFor, CampaignView, type TailFor } from './CampaignView';
import { BOARD_COMMANDS } from './commandFixtures';
import type { CommandBuilders } from './machineModel';
import { RunView } from './RunView';
import { cappedEvents, loadEvents, ZONE } from './runFixtures';

/**
 * **The run pages in a story's console pane** (story support only: it draws the board's fixtures,
 * so only stories may import it): the detail column at board 6.2's size (830 × 1630, or a phone's
 * 360), the console's undo with a fake server that records each Undo, a toast dock of its own, the
 * writes through the real write path against a fake server that answers or refuses, the tails from
 * the fixture logs, and core's stall rule.
 */

/** What each fake write answered with, and what the undo ran — for a story's play to read. */
export type BoardCalls = {
  marks: { runId: string; reason: string; afterPass?: string }[];
  waits: { runId: string; now: number }[];
  undone: string[];
};

/**
 * The real server's refusals (`packages/convex/convex/machineryWrites.ts`' `RUN_NOT_RUNNING` and
 * `WAIT_ALREADY`), mirrored word for word — the web can't import the server's module, and
 * `packages/guards`' `storyRefusals.test.ts` fails the day they part. Each write refuses with its
 * own words, as the server does.
 */
export const MARK_REFUSED = 'This run has already finished, so there is nothing to mark.';
export const WAIT_REFUSED = 'Someone is already waiting on this run.';

/** What a story's page does once a fake write lands or is undone (the read moving, as Convex's would). */
export type BoardLanded = {
  /** A wait landed on `runId`, held until `until`. */
  waited?: (runId: string, until: number) => void;
  /** The console's Undo ran `actionId`. */
  undone?: (actionId: string) => void;
};

function fakeServer(calls: BoardCalls, refuse: boolean, landed: BoardLanded): RunServer {
  return {
    markRunFailed: async (args) => {
      calls.marks.push(args);
      if (refuse) throw new ConvexError(MARK_REFUSED);
      return { actionId: 'act_mark' as never, cellSync: false };
    },
    waitOnRun: async (args) => {
      calls.waits.push(args);
      if (refuse) throw new ConvexError(WAIT_REFUSED);
      const until = args.now + 30 * 60_000;
      landed.waited?.(args.runId, until);
      return { actionId: 'act_wait' as never, until };
    },
    requestRunStop: async () => ({ actionId: 'act_stop' as never }),
  };
}

/** The tail a story draws: the load's own log (or the capped one), whatever run is shown. */
export const fixtureTail =
  (events: readonly RunEventView[] = loadEvents(), more = true) =>
  (t: TailFor) => <RunTail {...t} events={events} more={more} />;

export const cappedTail = fixtureTail(cappedEvents(), false);

function Writes({
  calls,
  refuse,
  manager,
  now = 0,
  landed = {},
  children,
}: {
  calls: BoardCalls;
  refuse: boolean;
  manager: ReturnType<typeof createToastManager>;
  /** The page's clock, which a write sends as its `now` (a wait's thirty minutes count from it). */
  now?: number;
  landed?: BoardLanded;
  children: (writes: RunWrites) => ReactNode;
}) {
  const { announce } = useUndo();
  const [server] = useState(() => fakeServer(calls, refuse, landed));
  const writes = useRunWrites({
    server,
    announce,
    manager,
    clockNow: () => now,
    timeZone: ZONE,
  });
  return children(writes);
}

/**
 * The run pages' writes as a story's console holds them: the console's undo and a toast dock of its
 * own, the real write path against the fake server. Board 6.2's frame draws its pages through it.
 */
export function StoryWrites({
  calls = { marks: [], waits: [], undone: [] },
  refuse = false,
  now,
  landed = {},
  children,
}: {
  calls?: BoardCalls;
  refuse?: boolean;
  /** The page's clock; a write's `now` (0 when a story doesn't say). */
  now?: number;
  /** Moves the story's read when a write lands or is undone, so a receipt sits beside its effect. */
  landed?: BoardLanded;
  children: (writes: RunWrites) => ReactNode;
}) {
  const [manager] = useState(createToastManager);
  const [undo] = useState<UndoServer>(() => ({
    latestOwn: async () => null,
    run: async ({ actionId }) => {
      calls.undone.push(actionId);
      landed.undone?.(actionId);
    },
  }));
  return (
    <UndoProvider server={undo} manager={manager}>
      <Writes
        calls={calls}
        refuse={refuse}
        manager={manager}
        landed={landed}
        {...(now !== undefined && { now })}
      >
        {children}
      </Writes>
      <Toaster manager={manager} />
    </UndoProvider>
  );
}

export type RunBoardProps = {
  now: number;
  /** One of the two pages. */
  campaign?: CampaignData;
  run?: RunData;
  tail?: (t: TailFor) => ReactNode;
  /** The fake server refuses every write. */
  refuse?: boolean;
  /** The viewer can't write: no bar. */
  readOnly?: boolean;
  /** A phone's width. */
  narrow?: boolean;
  calls?: BoardCalls;
  /** Core's command builders, or a story's stand-in (`commandFixtures`). */
  commands?: CommandBuilders;
  /** *Afterwards on Convex*, drawn from a fixture. */
  afterwards?: (a: AfterwardsFor) => ReactNode;
  /** Where a command's copy goes (a story's own). */
  onCopyCommand?: (text: string) => boolean;
};

export function RunBoard({
  now,
  campaign,
  run,
  tail = fixtureTail(),
  refuse = false,
  readOnly = false,
  narrow = false,
  calls = { marks: [], waits: [], undone: [] },
  commands = BOARD_COMMANDS,
  afterwards,
  onCopyCommand,
}: RunBoardProps) {
  const extra = {
    commands,
    ...(afterwards !== undefined && { afterwards }),
    ...(onCopyCommand !== undefined && { onCopyCommand }),
  };
  const pane = useRef<HTMLElement>(null);
  const [manager] = useState(createToastManager);
  const [undo] = useState<UndoServer>(() => ({
    latestOwn: async () => null,
    run: async ({ actionId }) => {
      calls.undone.push(actionId);
    },
  }));
  return (
    <UndoProvider server={undo} manager={manager}>
      <InspectorProvider value={{ pane, decidedOnOpen: false, now, timeZone: ZONE, narrow }}>
        <section
          ref={pane}
          tabIndex={-1}
          aria-label="Run"
          data-slot="story-run-pane"
          className={
            narrow
              ? 'relative flex h-[50rem] w-[22.5rem] flex-col overflow-hidden bg-bg font-(family-name:--family-sans) text-fg outline-none'
              : 'relative flex h-[101.875rem] w-[51.875rem] max-w-full flex-col overflow-hidden border-0 border-s border-solid border-line bg-bg font-(family-name:--family-sans) text-fg outline-none'
          }
        >
          <Writes calls={calls} refuse={refuse} manager={manager}>
            {(writes) =>
              campaign !== undefined ? (
                <CampaignView
                  view={campaign}
                  now={now}
                  timeZone={ZONE}
                  tail={tail}
                  writes={readOnly ? null : writes}
                  pane={pane}
                  {...extra}
                />
              ) : run !== undefined ? (
                <RunView
                  view={run}
                  now={now}
                  timeZone={ZONE}
                  tail={tail}
                  writes={readOnly ? null : writes}
                  pane={pane}
                  {...extra}
                  linkToRun={(_id, label) => (
                    <a href="#campaign" className="text-assist text-fg2">
                      {label}
                    </a>
                  )}
                />
              ) : null
            }
          </Writes>
        </section>
      </InspectorProvider>
      <Toaster manager={manager} />
    </UndoProvider>
  );
}
