/**
 * Story support: Machinery › Cost ledger inside the console's frame at board 6.1's size (1440 ×
 * 1240), so a story can be set beside the board and read the same — the page drawn from the shared
 * fixtures through the real view model, a toast dock of its own (a failed read says its toast as the
 * route's `useFailureToast` does), and the URL's moves recorded for a play to read. The sheets are
 * W12's; the board leaves the right pane to the *Invoices* list. Story-only; nothing in the app
 * imports it.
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
import { type ReactNode, useEffect, useState } from 'react';

import { AppShell, ShellRailItem } from '@/components/kit/app-shell';
import { RailViewer } from '@/components/kit/rail-item';
import { createToastManager, Toaster } from '@/components/kit/toast';
import { SearchTrigger, SeasonTape } from '@/components/kit/top-bar-parts';
import type { GoLetter } from '@/lib/keys';

import { OverviewLamp } from '../../overview/overviewStatus';
import { sayRefusal } from '../../said';
import { CRON_WORDS } from '../crons/cronWords';
import { ledgerLaneTail } from '../frame/ledgerFrame';
import { MachineryLanes } from '../MachineryLanes';
import { type LedgerInvoiceTo, type LedgerPageState, LedgerView } from './LedgerView';
import { FILLED_LEDGER, LEDGER_NOW } from './ledgerFixtures';
import type { LedgerAccess } from './ledgerGates';
import { ledgerPageOf } from './ledgerModel';
import type { LedgerSeasonView, LedgerTotalsView } from './ledgerTypes';
import * as L from './ledgerWords';

const MODES: ReadonlyArray<{ key: GoLetter; name: string; icon: typeof faInbox }> = [
  { key: 'O', name: 'Overview', icon: faTachographDigital },
  { key: 'I', name: 'Inbox', icon: faInbox },
  { key: 'C', name: 'Corpus', icon: faMapLocationDot },
  { key: 'P', name: 'People', icon: faUsers },
  { key: 'M', name: 'Machinery', icon: faEngine },
];

/** Where the page's presses went — for a story's play to read. */
export type LedgerBoardCalls = { went: (LedgerInvoiceTo | 'rates' | 'show-all')[] };

export type LedgerBoardProps = {
  /** The season read's answer; `null` while it loads. */
  season?: LedgerSeasonView | null;
  /** The frame's totals (the lane's tail). */
  totals?: LedgerTotalsView;
  access?: LedgerAccess;
  /** The season read failed: its toast is said; what it held (if anything) stays drawn. */
  failed?: boolean;
  /** The URL's `cell=`. */
  cell?: string;
  /** The right pane's sheet, when a story opens one. */
  invoiceSheet?: ReactNode;
  calls?: LedgerBoardCalls;
  now?: number;
  className?: string;
};

/** The fixtures' viewer sits in New York, as the other Machinery boards do. */
export const LEDGER_ZONE = 'America/New_York';

export function LedgerBoard({
  season = FILLED_LEDGER.season,
  totals = FILLED_LEDGER.totals,
  access = 'write',
  failed = false,
  cell,
  invoiceSheet,
  calls = { went: [] },
  now = LEDGER_NOW,
  className = 'h-[77.5rem] w-[90rem]',
}: LedgerBoardProps) {
  const [manager] = useState(createToastManager);
  // A failed read is its toast, said once (as the route's `useFailureToast` says it).
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once, on mount.
  useEffect(() => {
    if (failed && access !== 'withheld') {
      sayRefusal(
        {
          id: 'cron-read:ledger-season',
          title: L.SEASON_FAILED,
          action: { label: CRON_WORDS.tryAgain, onAction: () => {} },
        },
        manager,
      );
    }
  }, []);
  const page: LedgerPageState =
    access === 'withheld'
      ? { kind: 'withheld' }
      : season === null
        ? failed
          ? { kind: 'failed' }
          : { kind: 'loading' }
        : {
            kind: 'view',
            view: ledgerPageOf({
              season,
              access,
              now,
              timeZone: LEDGER_ZONE,
              ...(cell !== undefined && { cell }),
            }),
          };
  const tail = access === 'withheld' ? undefined : ledgerLaneTail(totals);
  return (
    <div data-slot="story-board" className="relative isolate">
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
            badge="Pre-season"
            ticks={[0.146, 0.288, 0.43, 0.58, 0.712, 0.858]}
            marks={[{ at: 0.02, kind: 'now', title: 'Today', detail: '14 Oct' }]}
          />
        }
        topEnd={<SearchTrigger />}
        pageKeys={[{ keys: 'G', label: 'go to' }]}
        lamp={<OverviewLamp state="live" />}
      >
        <LedgerView
          sidebar={
            <MachineryLanes
              tails={{ ...(tail !== undefined && { ledger: tail }), imagery: { state: 'paused' } }}
              selected="ledger"
              now={now}
            />
          }
          page={page}
          invoiceSheet={invoiceSheet}
          onRates={() => calls.went.push('rates')}
          onInvoice={(to) => calls.went.push(to)}
          onShowAll={() => calls.went.push('show-all')}
          onSeason={() => {}}
          now={now}
          timeZone={LEDGER_ZONE}
        />
      </AppShell>
      <Toaster manager={manager} />
    </div>
  );
}
