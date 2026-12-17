import type { api } from '@skating/convex/api';
import { holdsTheButton, shownState } from '@skating/core';
import type { FunctionReturnType } from 'convex/server';

import { clock, dayMonth } from '../shell/timeWords';
import * as W from './refreshWords';

/** What `devRefresh.status` answers. */
export type RefreshStatus = FunctionReturnType<typeof api.devRefresh.status>;
/** Its answer on dev. */
export type RefreshAvailable = Extract<RefreshStatus, { available: true }>;
/** A run, as the server reads it. */
export type RefreshRun = NonNullable<RefreshAvailable['run']>;

export type RunTone = 'quiet' | 'warn' | 'bad' | 'hollow';

export interface RefreshRow {
  table: string;
  before: string;
  /** What production's copy wrote into it. */
  copied: string;
  after: string;
  /** Both counts taken, and they differ. */
  changed: boolean;
  /** Dev's count right after the import isn't what the copy wrote: dev's own jobs moved it. */
  moved: boolean;
}

export interface RunView {
  started: string;
  by: string;
  tone: RunTone;
  /** The result, in sentences. */
  result: string;
  finished?: string;
  runUrl?: string;
  /** GitHub never picked it up: link to the workflow's runs, where the reason is. */
  showRunsLink: boolean;
  tables: RefreshRow[];
  /** How many tables moved between the copy and the count after (dev's own jobs). */
  moved: number;
}

export interface RefreshView {
  /** The press: on, or off with why. */
  press: { enabled: true } | { enabled: false; why: string };
  /** The viewer isn't an admin: their refresh leaves the Inbox's sample work cleared. */
  moderatorNote: boolean;
  run: RunView | null;
}

/** "17 Dec, 14:02", in the viewer's zone (the page head names it). */
export const when = (at: number, timeZone?: string) =>
  `${dayMonth(at, timeZone)}, ${clock(at, timeZone)}`;

const count = (n: number | undefined) => (n === undefined ? W.NO_COUNT : n.toLocaleString('en-US'));

/** How a run reads at `now`: its state through the same clock the server keeps. */
export function runView(run: RefreshRun, now: number, timeZone?: string): RunView {
  const state = shownState(run, now);
  const step = run.step ?? 'starting';
  const tables = run.tables.map((t) => ({
    table: t.table,
    before: count(t.before),
    copied: count(t.imported),
    after: count(t.after),
    changed: t.before !== undefined && t.after !== undefined && t.before !== t.after,
    moved: t.imported !== undefined && t.after !== undefined && t.imported !== t.after,
  }));
  const moved = tables.filter((t) => t.moved).length;
  let result: string;
  let tone: RunTone;
  switch (state) {
    case 'requested':
      result = W.RESULT_WORDS.requested;
      tone = 'hollow';
      break;
    case 'notStarted':
      result = W.RESULT_WORDS.notStarted;
      tone = 'bad';
      break;
    case 'running':
      result = W.RESULT_WORDS.running(step);
      tone = 'quiet';
      break;
    case 'lost':
      result = W.RESULT_WORDS.lost(step);
      tone = 'bad';
      break;
    case 'succeeded':
      result = [
        W.RESULT_WORDS.succeeded,
        moved > 0 && W.MOVED_RESULT(moved),
        run.seed && W.SEED_WORDS[run.seed],
        W.LIBRARY_LAG,
      ]
        .filter(Boolean)
        .join(' ');
      tone = run.seed === 'failed' ? 'warn' : 'quiet';
      break;
    case 'failed':
      result = W.RESULT_WORDS.failed(step);
      tone = 'bad';
      break;
    case 'canceled':
      result = W.RESULT_WORDS.canceled(step);
      tone = 'bad';
      break;
  }
  return {
    started: when(run.requestedAt, timeZone),
    by: run.requestedBy ?? W.SOMEONE,
    tone,
    result,
    ...(run.finishedAt !== undefined && { finished: when(run.finishedAt, timeZone) }),
    ...(run.githubRunUrl !== undefined && { runUrl: run.githubRunUrl }),
    showRunsLink: state === 'notStarted',
    tables,
    moved,
  };
}

/** The page, from the server's answer on dev. */
export function refreshView(status: RefreshAvailable, now: number, timeZone?: string): RefreshView {
  const busy = status.run !== null && holdsTheButton(status.run, now);
  return {
    press: !status.configured
      ? { enabled: false, why: W.NOT_CONFIGURED }
      : busy
        ? { enabled: false, why: W.BUSY }
        : { enabled: true },
    moderatorNote: !status.refilesSeed,
    run: status.run === null ? null : runView(status.run, now, timeZone),
  };
}
