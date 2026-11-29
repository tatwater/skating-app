import type { ComponentProps, ReactNode } from 'react';

import { StatusLamp, StatusText } from '@/components/kit/status-bar';
import type { ConnectionStatus } from '@/lib/useConnection';

import { PASS_WORDS } from '../corpus/pass/passWords';
import { needsHandWords, retryingOnTheirOwnWords } from '../machinery/words/machineryWords';

import type { CorpusCardData, InboxCardData, MachineryCardData } from './overviewData';
import type { LiveState } from './overviewModel';

/**
 * The Overview's integration points with the shell's status bar: the page's status groups and the
 * connection lamp. The shell mounts them (`AppShell`'s `status` and `lamp`); Home only says what
 * they read.
 *
 * The bar never restates the Inbox's count (the rail badge and the heads row carry it); it names
 * safety, the machinery's trouble (how many crons need a hand, how many are retrying on their own),
 * and a Pre-Season Pass not yet done, a group each.
 */
export function overviewStatus({
  inbox,
  machinery,
  corpus,
}: {
  inbox?: InboxCardData | undefined;
  /** `null` with no cron recorded, or `'withheld'`: the bar then names no machinery trouble. */
  machinery?: MachineryCardData | null | undefined | 'withheld';
  corpus?: CorpusCardData | undefined;
}): ReactNode[] {
  const groups: ReactNode[] = [];

  const safety = inbox?.lanes.safety;
  if (safety && safety.count > 0) {
    groups.push(
      <StatusText key="safety" tone="bad">
        {safety.count}
        {safety.capped ? '+' : ''} safety
      </StatusText>,
    );
  }

  if (machinery && machinery !== 'withheld') {
    // The summary's two counts: red needs a person, amber is trying again on its own.
    const { needsHand, retrying } = machinery.counts;
    if (needsHand > 0 || retrying > 0) {
      groups.push(
        <span key="machinery" className="inline-flex gap-(--space-5)">
          {needsHand > 0 && <StatusText tone="bad">{needsHandWords(needsHand)}</StatusText>}
          {retrying > 0 && <StatusText tone="warn">{retryingOnTheirOwnWords(retrying)}</StatusText>}
        </span>,
      );
    }
  }

  // The season's Pre-Season Pass while it waits on a person, from 1 October (B01-7d): red where its
  // run didn't start or finish.
  const pass = corpus?.preIcePass;
  if (pass?.overdue === true) {
    groups.push(
      <StatusText key="pass" {...(pass.tone === 'bad' && { tone: 'bad' as const })}>
        {PASS_WORDS.notDone}
      </StatusText>,
    );
  }
  return groups;
}

/**
 * The connection, in the live mark's states: a Convex subscription is live exactly while its socket
 * is, so *Checking* is the socket reconnecting and *Not live* is the connection given up for lost.
 */
export function liveStateOf(status: ConnectionStatus): LiveState {
  return status === 'online' ? 'live' : status === 'connecting' ? 'checking' : 'off';
}

const LAMP_WORDS: Record<LiveState, string> = {
  live: 'Convex live',
  checking: 'Convex checking',
  off: 'Convex not live',
};

/** Lit while live, still while checking, hollow (`off`) when not live — the live mark's three. */
const LAMP_STATE = { live: 'live', checking: 'idle', off: 'off' } as const satisfies Record<
  LiveState,
  NonNullable<ComponentProps<typeof StatusLamp>['state']>
>;

/** The connection lamp, in the live mark's states. */
export function OverviewLamp({ state }: { state: LiveState }) {
  return <StatusLamp state={LAMP_STATE[state]}>{LAMP_WORDS[state]}</StatusLamp>;
}
