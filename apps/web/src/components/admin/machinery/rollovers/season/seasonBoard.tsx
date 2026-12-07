/**
 * Story support: a season's detail body and the two presses at the size the page gives them — the
 * detail pane of board 6.7 (844 wide at 1440: the board's 1440 less the lanes' 236 and the list's
 * 360) or a phone's 360 — drawn through the detail's own view, the list's page through its own view
 * over a fake read (its failure through the list's own toast key), and the presses through their own
 * write path over a fake server (never the real mutations: a dry run reads the whole corpus and
 * writes its record; a resume restarts the pass). The detail's head and the page's frame are W-A's.
 * Story-only; nothing in the app imports it.
 */
import { ConvexError } from 'convex/values';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

import { Toaster, toast } from '@/components/kit/toast';
import { FAILED_READ } from '../../../reads/readFailureFixtures';
import { useFailureToast } from '../../crons/CronRunsDrawer';
import type { LinkTo } from '../../health/healthParts';
import type {
  DormantPageRead,
  DryRunReceipt,
  MeasuredWalk,
  ResumeReceipt,
  RolloverSeasonRow,
  RolloverSeasonsRead,
  StandingRunRow,
} from '../rolloversModel';
import type { RolloversSelection } from '../rolloversSearch';
import { type DormantPageArgs, DormantPageView, type DormantState } from './DormantList';
import { RolloverPressesView } from './RolloverPresses';
import { SeasonDetailView } from './SeasonDetail';
import { MEASURED, NOW, REFUSALS, SEASONS, ZONE } from './seasonFixtures';
import type { StandingSeedRow } from './seasonModel';
import * as W from './seasonWords';
import { useRolloverWrites } from './useRolloverPresses';

/** A link drawn plainly (the board records where it would go). */
// biome-ignore lint/a11y/useAnchorContent: the caller renders its label into it
const plainLink: LinkTo = (href) => <a href={href} onClick={(e) => e.preventDefault()} />;

/** How the fake read answers one page: its page, `null` (swept), a failure, or never. */
export type FakePage = NonNullable<DormantPageRead> | null | 'fail' | 'hang';

function FailedToast({ on }: { on: boolean }) {
  // Said once the dock is listening (its queue drops a toast added before it subscribes).
  const [docked, setDocked] = useState(false);
  useEffect(() => setDocked(true), []);
  useFailureToast(docked && on ? FAILED_READ : null, W.LIST_FAILED, W.LIST_FAILED_KEY);
  return null;
}

/** The list's page over a fake read: what the wired reader draws for the same answer. */
export function FakePageReader({
  args,
  pages,
  linkTo,
  onAsked,
}: {
  args: DormantPageArgs;
  pages: (page: number) => FakePage;
  linkTo: LinkTo;
  onAsked: (page: number) => void;
}) {
  const answer = pages(args.page);
  useEffect(() => onAsked(args.page), [args.page, onAsked]);
  const state: DormantState =
    answer === 'fail'
      ? { kind: 'failed' }
      : answer === 'hang'
        ? { kind: 'loading' }
        : { kind: 'view', read: answer };
  return (
    <>
      <DormantPageView
        state={state}
        page={args.page}
        pages={args.pages}
        applied={args.applied}
        onPage={args.onPage}
        linkTo={linkTo}
      />
      <FailedToast on={answer === 'fail'} />
    </>
  );
}

export type SeasonBoardProps = {
  selection?: RolloversSelection;
  row?: RolloverSeasonRow | null;
  walk?: StandingRunRow | null;
  seed?: StandingSeedRow | null;
  /** The list's pages, by number. */
  pages?: (page: number) => FakePage;
  /** The URL's page at the start. */
  initialPage?: number;
  now?: number;
  /** A stand-in for the browser's Back: the detail closes, as a URL without the selection would. */
  browserBack?: boolean;
  className?: string;
};

/** A season's detail body, its page held in state so a story pages it like the URL. */
export function SeasonBoard({
  selection = { kind: 'season', season: 2027 },
  row = SEASONS.seasons[0] ?? null,
  walk = null,
  seed = null,
  pages = () => 'hang',
  initialPage = 0,
  now = NOW,
  browserBack = false,
  className = 'h-[60rem] w-[52.75rem]',
}: SeasonBoardProps) {
  const [page, setPage] = useState(initialPage);
  const [open, setOpen] = useState(true);
  const [asked, setAsked] = useState<number[]>([]);
  const onAsked = useMemo(() => (p: number) => setAsked((a) => [...a, p]), []);
  return (
    <>
      <div
        data-slot="season-board"
        data-page={page}
        data-asked={asked.join(',')}
        className={`flex flex-col border border-solid border-line bg-bg ${className}`}
      >
        {open && (
          <SeasonDetailView
            selection={selection}
            row={row}
            walk={walk}
            seed={seed}
            now={now}
            page={page}
            onPage={setPage}
            timeZone={ZONE}
            linkTo={plainLink}
            renderPage={(args) => (
              <FakePageReader args={args} pages={pages} linkTo={plainLink} onAsked={onAsked} />
            )}
          />
        )}
      </div>
      {browserBack && (
        <button type="button" data-slot="browser-back" onClick={() => setOpen(false)}>
          Back
        </button>
      )}
      <Toaster />
    </>
  );
}

/** How the fake server answers a press. */
export type FakeAnswer = 'accepted' | keyof typeof REFUSALS | 'hang';

/**
 * The presses' writes over a fake server (never the mutations); each call counted on the frame. The
 * dry run's receipt carries `expected` as the server's does: the read's `lastMeasured`.
 */
export function useFakeWrites(
  answer: FakeAnswer,
  onCall: (which: string) => void,
  expected: MeasuredWalk | null = MEASURED,
) {
  const server = useMemo(() => {
    const respond = async <T,>(which: string, value: T): Promise<T> => {
      onCall(which);
      if (answer === 'hang') return await new Promise<never>(() => {});
      if (answer !== 'accepted') throw new ConvexError(REFUSALS[answer]);
      return value;
    };
    return {
      dryRunStanding: () =>
        respond<DryRunReceipt>('dryRun', {
          runId: 'k17dryrunnew00001' as never,
          season: 2027,
          expected,
        }),
      resumePass: () => respond<ResumeReceipt>('resume', { action: 'restart', season: 2026 }),
    };
  }, [answer, onCall, expected]);
  return useRolloverWrites({
    server,
    // The receipt as the console's undo layer shows one with no Undo: a plain toast.
    announce: async (r) => {
      toast({ title: r.title, description: r.description });
    },
  });
}

export type PressBoardProps = {
  which?: 'standing' | 'recurrence';
  read?: RolloverSeasonsRead | null | undefined;
  answer?: FakeAnswer;
  canPress?: boolean;
  /** The viewer holds expensive runs (D425); without it each press is drawn locked. */
  canRunExpensive?: boolean;
  now?: number;
  className?: string;
};

/** A press in a job row's action cell, over a fake server; what it selected and called on the frame. */
export function PressBoard({
  which = 'standing',
  read = SEASONS,
  answer = 'accepted',
  canPress = true,
  canRunExpensive = true,
  now = NOW,
  className = 'h-[12rem] w-[40rem]',
}: PressBoardProps): ReactNode {
  const [selected, setSelected] = useState<RolloversSelection | null>(null);
  const [calls, setCalls] = useState<string[]>([]);
  const onCall = useMemo(() => (w: string) => setCalls((c) => [...c, w]), []);
  const writes = useFakeWrites(answer, onCall, read?.lastMeasured ?? null);
  return (
    <>
      <div
        data-slot="press-board"
        data-selected={selected === null ? undefined : JSON.stringify(selected)}
        data-calls={calls.join(',')}
        className={`flex items-start justify-end gap-(--space-2) border border-solid border-line bg-bg p-(--space-4) ${className}`}
      >
        <RolloverPressesView
          which={which}
          seasons={read}
          now={now}
          onSelect={setSelected}
          canPress={canPress}
          canRunExpensive={canRunExpensive}
          writes={writes}
          timeZone={ZONE}
        />
      </div>
      <Toaster />
    </>
  );
}
