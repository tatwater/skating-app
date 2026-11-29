import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { isAerialCampaignId } from '@skating/core';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';

import { useRole } from '@/lib/useRole';

import { Splash } from '../Splash';
import type { AerialSearch } from './machinery/aerialSearch';
import { listingOfRun } from './machinery/enrichment/enrichmentModel';
import type { EnrichmentSearch } from './machinery/enrichmentSearch';
import { campaignOf, type MachinerySearch, runOf } from './machinery/machinerySearch';
import type { CampaignRead, RunRead } from './machinery/machineryTypes';
import { isFailed, type Loadable, read, useConsoleReadSet } from './reads/consoleReads';
import { sayRefusal } from './said';

/**
 * **The old imports page, kept only as a way through** (B01-8d-2, D351). Every run now lists on one
 * of Machinery's pages — Corpus, Enrichment, or Summer aerial (B05-3, D364) — and the page that
 * listed them all is gone. Its URL
 * stays because laptops' terminal logs and `.scratch` files still hold it (`run-corpus.sh` printed
 * `?campaign=`, the aerial script too, and people pasted `?run=` links), so each old shape lands on
 * the run's real page, the history entry replaced:
 *
 * - **`?run=<id>`**: the run is read (`machineryRuns.run`, one point read) and opens on the page it
 *   lists on (its `listedIn`, the server's one rule); a campaign's own pass, which lists nowhere,
 *   opens on Corpus, inside its campaign. A `?campaign=` beside it is kept on Corpus (the pass's way
 *   back).
 * - **`?campaign=<id>`**: a summer aerial campaign id (`naip-…`) opens its build on Summer aerial,
 *   read by nothing here; any other id is Corpus's campaign page when a corpus campaign row carries
 *   it (`machineryRuns.campaign`), else it was the aerial script's from before its ids were
 *   `naip-…`: Summer aerial's list.
 * - **Bare**: Machinery (the route's `beforeLoad`, before anything draws).
 * - **An id of the wrong shape, a run that isn't there, or a read that failed**: Machinery, with a
 *   toast saying so. Never a blank page, never a crash.
 *
 * It draws nothing but the console's holding frame while it reads, is in no menu, and holds no go
 * key. A viewer who can't read Machinery is sent where a page they can't open sends them: a
 * moderator to the Overview (the console's own gate turns a member away first).
 */

/** The old page's search, as typed: each value kept (trimmed), so a bad one can be told from none. */
export type ImportsSearch = { run?: string; campaign?: string };

function textOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  return (typeof value === 'string' ? value : JSON.stringify(value)).trim();
}

/** The route's `validateSearch`: the two params the old page took; anything else is dropped. */
export function validateImportsSearch(raw: Record<string, unknown>): ImportsSearch {
  const run = textOf(raw.run);
  const campaign = textOf(raw.campaign);
  return {
    ...(run !== undefined && { run }),
    ...(campaign !== undefined && { campaign }),
  };
}

/** Whether the URL names nothing to find: the route sends it straight to Machinery. */
export function isBare(search: ImportsSearch): boolean {
  return search.run === undefined && search.campaign === undefined;
}

/** What the stub has to read to know where to go. */
export type ImportsAsk =
  | { read: 'run'; runId: string; campaign: string | null }
  | { read: 'campaign'; campaignId: string }
  /** A summer aerial campaign id: its build opens without a read here. */
  | { read: 'build'; campaignId: string }
  | { read: 'nothing' };

/** The read a URL needs: a well-formed run id first (as the old page opened it), else a campaign. */
export function askOf(search: ImportsSearch): ImportsAsk {
  if (search.run !== undefined) {
    const runId = runOf(search.run);
    return runId === null
      ? { read: 'nothing' }
      : { read: 'run', runId, campaign: campaignOf(search.campaign) };
  }
  if (search.campaign !== undefined) {
    const campaignId = campaignOf(search.campaign);
    if (campaignId === null) return { read: 'nothing' };
    return isAerialCampaignId(campaignId)
      ? { read: 'build', campaignId }
      : { read: 'campaign', campaignId };
  }
  return { read: 'nothing' };
}

/** Why the stub landed on Machinery instead of a page. */
export type Lost = 'noRun' | 'noCampaign' | 'failed';

/** Where the stub goes. */
export type ImportsDestination =
  | { to: '/admin/machinery/corpus'; search: MachinerySearch }
  | { to: '/admin/machinery/enrichment'; search: EnrichmentSearch }
  | { to: '/admin/machinery/aerial'; search: AerialSearch }
  | { to: '/admin/machinery'; lost: Lost | null };

/**
 * Where the URL goes, from what the read answered; `null` while it is on its way. `answer` is the
 * read {@link askOf} named (`undefined` when it named none).
 */
export function destinationOf(
  search: ImportsSearch,
  answer: Loadable<RunRead> | Loadable<CampaignRead>,
): ImportsDestination | null {
  const ask = askOf(search);
  if (ask.read === 'nothing') {
    if (search.run !== undefined) return { to: '/admin/machinery', lost: 'noRun' };
    if (search.campaign !== undefined) return { to: '/admin/machinery', lost: 'noCampaign' };
    return { to: '/admin/machinery', lost: null };
  }
  if (ask.read === 'build')
    return { to: '/admin/machinery/aerial', search: { build: ask.campaignId } };
  if (answer === undefined) return null;
  if (isFailed(answer)) return { to: '/admin/machinery', lost: 'failed' };
  if (ask.read === 'run') {
    const run = answer as RunRead;
    if (run === null) return { to: '/admin/machinery', lost: 'noRun' };
    // The one rule the server reads (`importRuns.listingOfRun`): the page it sends, else the stored
    // `listedIn`, a campaign's pass on Corpus, else the kind's page.
    const listing = run.listedIn ?? listingOfRun(run.doc) ?? 'corpus';
    if (listing === 'enrichment') {
      return { to: '/admin/machinery/enrichment', search: { run: ask.runId } };
    }
    // A summer aerial stage row opens the build it belongs to (B05-3).
    if (listing === 'aerial') return { to: '/admin/machinery/aerial', search: { run: ask.runId } };
    return {
      to: '/admin/machinery/corpus',
      search: { ...(ask.campaign !== null && { campaign: ask.campaign }), run: ask.runId },
    };
  }
  return answer === null
    ? { to: '/admin/machinery/aerial', search: {} }
    : { to: '/admin/machinery/corpus', search: { campaign: ask.campaignId } };
}

/** The toast for a URL that found nothing: what happened, then where the operator is instead. */
export const LOST_WORDS: Readonly<Record<Lost, { title: string; description: string }>> = {
  noRun: {
    title: 'That run wasn’t found',
    description: 'The link may be mistyped, or the run was deleted. Here’s Machinery instead.',
  },
  noCampaign: {
    title: 'That campaign wasn’t found',
    description: 'The link may be mistyped. Here’s Machinery instead.',
  },
  failed: {
    title: 'Couldn’t open that run',
    description: 'Reading it failed. Here’s Machinery instead; try the link again in a moment.',
  },
};

/** The old imports URL's page: reads what it must, then replaces itself with the run's own page. */
export function ImportsRedirect({ search }: { search: ImportsSearch }) {
  const navigate = useNavigate();
  const { can, isLoading } = useRole();
  const canRead = !isLoading && can('machinery.read');
  const ask = askOf(search);
  const { reads } = useConsoleReadSet({
    run:
      canRead && ask.read === 'run'
        ? read(api.machineryRuns.run, { runId: ask.runId as Id<'importRuns'> })
        : null,
    campaign:
      canRead && ask.read === 'campaign'
        ? read(api.machineryRuns.campaign, { campaignId: ask.campaignId })
        : null,
  });
  const answer =
    ask.read === 'run'
      ? (reads.run as Loadable<RunRead>)
      : ask.read === 'campaign'
        ? (reads.campaign as Loadable<CampaignRead>)
        : undefined;
  const destination = canRead ? destinationOf(search, answer) : null;
  const gone = useRef(false);

  useEffect(() => {
    if (gone.current || isLoading) return;
    if (!can('machinery.read')) {
      gone.current = true;
      void navigate({ to: '/admin', replace: true });
      return;
    }
    if (destination === null) return;
    gone.current = true;
    if (destination.to === '/admin/machinery') {
      if (destination.lost !== null) sayRefusal({ ...LOST_WORDS[destination.lost], id: 'imports' });
      void navigate({ to: '/admin/machinery', replace: true });
    } else if (destination.to === '/admin/machinery/corpus') {
      void navigate({ to: destination.to, search: destination.search, replace: true });
    } else if (destination.to === '/admin/machinery/aerial') {
      void navigate({ to: destination.to, search: destination.search, replace: true });
    } else {
      void navigate({ to: destination.to, search: destination.search, replace: true });
    }
  }, [isLoading, can, destination, navigate]);

  return <Splash />;
}
