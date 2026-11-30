/**
 * **Where a run lives in the console** (B01-8d-2, D351): the one place a loader gets the link it
 * prints. Every run kind lists on exactly one Machinery page — `@skating/core`'s `RUN_LISTING`
 * decides which — so a link built here can't point somewhere the run doesn't list. The old
 * imports page retired with 8d-2; a redirect keeps the URLs printed before it working.
 *
 * Paths, not URLs: the console's host is whichever deployment the operator opens, as the links
 * printed before this one were. `packages/guards`' `scriptConsoleLinks.test.ts` holds every link
 * under `scripts/` to these: TypeScript builds its links here, and a shell script that prints one
 * spells the path this module gives for its kind.
 */

import type { RunListing } from '@skating/core';
import type { ImportRunKind } from './types';

import { pageOfKind } from '@skating/core';

/** Each Machinery page a run lists on. */
export const CONSOLE_PAGE_PATHS: Readonly<Record<RunListing, string>> = {
  corpus: '/admin/machinery/corpus',
  enrichment: '/admin/machinery/enrichment',
  // The summer aerial's builds (B05-3, D365): its own Machinery entry.
  aerial: '/admin/machinery/aerial',
};

/** Machinery's own page: where a kind core doesn't name lands, rather than on a wrong page. */
export const MACHINERY_PATH = '/admin/machinery';

/** The page `kind`'s runs list on. */
export function consolePagePath(kind: ImportRunKind): string {
  const page = pageOfKind(kind);
  return page === null ? MACHINERY_PATH : CONSOLE_PAGE_PATHS[page];
}

/**
 * One run's page: its kind's page, opened on it. A campaign's own pass opens there too — Corpus
 * opens a pass on its campaign's page.
 */
export function consoleRunPath(kind: ImportRunKind, runId: string): string {
  return `${consolePagePath(kind)}?run=${encodeURIComponent(runId)}`;
}

/** A corpus campaign's page, by the id `run-corpus.sh` named it with. */
export function corpusCampaignPath(campaignId: string): string {
  return `${CONSOLE_PAGE_PATHS.corpus}?campaign=${encodeURIComponent(campaignId)}`;
}

/**
 * A summer aerial build's page under its Machinery entry, by its campaign id (`naip-<YYYYMMDD>`): what
 * `run-aerial.sh` prints first and last (B05-3, D365). The shell spells the same path; the
 * console-links guard holds the two together.
 */
export function aerialBuildPath(campaignId: string): string {
  return `${CONSOLE_PAGE_PATHS.aerial}?build=${encodeURIComponent(campaignId)}`;
}
