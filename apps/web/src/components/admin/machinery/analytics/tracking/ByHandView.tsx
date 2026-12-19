import { type ConsoleTier, catalogCoverageCommand } from '@skating/core';
import type { ReactNode } from 'react';

import { CommandBlock } from '@/components/kit/command-block';
import { Section } from '@/components/kit/section-slug';
import { SkeletonText } from '@/components/kit/skeleton';
import { StatTile } from '@/components/kit/stat-tile';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';

import { copyCommand } from '../../runs/diagnosisPrompt';
import type { CatalogHistoryRead } from '../analyticsModel';
import { type CatalogRelease, catalogReleasesOf, sideWords } from './trackingModel';
import * as T from './trackingWords';

/**
 * **The *By hand* rows' details, drawn** (B01-8h-1, D403) — two things nothing on a schedule does:
 *
 * - **Backfill the rollups**: what it replays and when it's wanted, that it's a developer's command
 *   and not a button, and the command to copy. No button and no last-run date: nothing records a
 *   backfill (D403).
 * - **Measure the 3DHP catalog**: the newest measure (elevation-derived of the corpus's water
 *   bodies, the release, the UTC day it was measured), the live service's, the releases over time,
 *   and how it's measured (on a laptop, when USGS publishes) with its command. The old Dashboard's
 *   `CatalogCoverage` says the same in its own frame, its command on the console's tier too.
 *
 * Pure: the wired `ByHandPane` reads `analytics.catalogHistory` for the second. `onCopy` is a
 * story's stand-in for the clipboard.
 */

/** A detail's head: its title and where it runs. */
function Head({ title, kicker }: { title: string; kicker: string }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-(--space-3) gap-y-(--space-1_5) border-0 border-b border-solid border-line px-gutter py-(--space-3_5)">
      <h2
        data-slot="by-hand-title"
        className="m-0 min-w-[min(100%,14rem)] flex-1 truncate text-disp leading-none font-semibold tracking-[0.08em] text-fg uppercase"
      >
        {title}
      </h2>
      <span
        data-slot="by-hand-kicker"
        className="shrink-0 font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase"
      >
        {kicker}
      </span>
    </div>
  );
}

function Body({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="by-hand-scroll"
      className="flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-gutter pt-(--space-5) pb-[calc(var(--space-20)_+_var(--space-8))]"
    >
      {children}
    </div>
  );
}

const PROSE = 'm-0 max-w-[40rem] text-body leading-body text-fg2';

type CopyProps = {
  /** Where a copy goes: the clipboard, else a story's own. */
  onCopy?: (text: string) => Promise<boolean> | boolean | undefined;
  /**
   * This console's own deployment (the root route's tier; a story's `dev`): each command is the one
   * that reaches it (`--prod` on production's), and an unknown console offers none (D474).
   */
  consoleTier: ConsoleTier;
};

/** A by-hand command on this console, or the line that says why there is none. */
function ByHandCommand({
  command,
  comment,
  onCopy,
}: {
  command: string | null;
  comment: string;
  onCopy: CopyProps['onCopy'];
}) {
  if (command === null) {
    return (
      <p data-slot="by-hand-no-command" className={PROSE}>
        {T.BY_HAND_CONSOLE_UNKNOWN}
      </p>
    );
  }
  return (
    <CommandBlock
      className="max-w-[40rem]"
      lines={[{ comment, command }]}
      onCopy={onCopy ?? copyCommand}
    />
  );
}

export function BackfillView({ onCopy, consoleTier }: CopyProps) {
  return (
    <div data-slot="backfill" className="@container/byhand flex min-h-0 flex-1 flex-col">
      <Head title={T.BACKFILL_TITLE} kicker={T.BACKFILL_KICKER} />
      <Body>
        <Section title={T.BACKFILL_WHAT_TITLE}>
          <div className="flex flex-col gap-(--space-3)">
            {T.BACKFILL_WHAT.map((p) => (
              <p key={p} className={PROSE}>
                {p}
              </p>
            ))}
          </div>
        </Section>
        <Section title={T.BACKFILL_WHEN_TITLE}>
          <ul className="m-0 flex max-w-[40rem] list-disc flex-col gap-(--space-1_5) ps-(--space-5) text-body leading-body text-fg2">
            {T.BACKFILL_WHEN.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Section>
        <Section data-slot="backfill-command" title={T.BACKFILL_COMMAND_TITLE}>
          <p className={PROSE}>{T.BACKFILL_NOT_A_BUTTON}</p>
          <ByHandCommand
            command={consoleTier === 'unknown' ? null : T.backfillCommand(consoleTier)}
            comment={T.BACKFILL_COMMENT}
            onCopy={onCopy}
          />
        </Section>
      </Body>
    </div>
  );
}

/** The history read's three answers: on its way, failed (its toast said so), or its rows. */
export type CatalogHistoryState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'view'; history: CatalogHistoryRead };

const n = (x: number) => x.toLocaleString('en-US');

function Stats({ newest, count }: { newest: CatalogRelease; count: number }) {
  const a = newest.archive;
  const l = newest.live;
  const tiles = [
    {
      key: 'derived',
      label: T.STAT_DERIVED,
      ...(a.derived !== null && a.total !== null
        ? { value: n(a.derived), unit: T.ofTotal(a.total) }
        : { value: sideWords(a) }),
      sub: T.releaseMeasured(newest.release, newest.day),
    },
    {
      key: 'upstream',
      label: T.STAT_UPSTREAM,
      ...(l.derived !== null && l.total !== null
        ? { value: n(l.derived), unit: T.ofTotal(l.total) }
        : { value: sideWords(l) }),
      sub: T.UPSTREAM_SUB,
    },
    {
      key: 'nhd',
      label: T.STAT_NHD,
      value: a.nhd !== null ? n(a.nhd) : T.NONE,
      sub: T.NHD_SUB,
    },
    { key: 'measures', label: T.STAT_MEASURES, value: n(count), sub: T.MEASURES_SUB },
  ];
  return (
    <div
      data-slot="catalog-stats"
      className="shrink-0 overflow-hidden border-0 border-b border-solid border-line pb-(--space-3)"
    >
      <div className="-ms-(--space-3) flex flex-wrap gap-y-(--space-3_5)">
        {tiles.map(({ key, ...t }) => (
          <div
            key={key}
            className="min-w-0 max-w-full border-0 border-s-(length:--stroke-hair) border-dotted border-line px-(--space-3) py-(--space-0_5) [&_[data-slot=value]]:whitespace-normal"
          >
            <StatTile data-slot={`catalog-${key}`} {...t} />
          </div>
        ))}
      </div>
    </div>
  );
}

const WIDE = 'hidden @[44rem]/byhand:table-cell';

function Releases({ releases }: { releases: readonly CatalogRelease[] }) {
  return (
    <Section data-slot="catalog-releases" title={T.RELEASES_TITLE} count={releases.length}>
      <div className="min-w-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{T.COL_MEASURED}</TableHead>
              <TableHead className={WIDE}>{T.COL_RELEASE}</TableHead>
              <TableHead>{T.COL_CORPUS}</TableHead>
              <TableHead className={WIDE}>{T.COL_UPSTREAM}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {releases.map((r) => (
              <TableRow key={r.date} data-slot="catalog-release" data-date={r.date}>
                <TableCell lead className="whitespace-nowrap">
                  {r.day}
                  {r.release !== null && (
                    <span className="block text-assist leading-list text-fg3 @[44rem]/byhand:hidden">
                      {r.release}
                    </span>
                  )}
                </TableCell>
                <TableCell className={WIDE}>{r.release ?? T.NONE}</TableCell>
                <TableCell mono>
                  <span data-slot="release-corpus">{sideWords(r.archive)}</span>
                </TableCell>
                <TableCell mono className={WIDE}>
                  {sideWords(r.live)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}

export function CatalogView({
  state,
  onCopy,
  consoleTier,
}: CopyProps & { state: CatalogHistoryState }) {
  const releases = state.kind === 'view' ? catalogReleasesOf(state.history) : null;
  const newest = releases?.[0];
  return (
    <div data-slot="catalog-measure" className="@container/byhand flex min-h-0 flex-1 flex-col">
      <Head title={T.CATALOG_TITLE} kicker={T.CATALOG_KICKER} />
      <Body>
        {releases === null ? (
          <div
            data-slot="catalog-held"
            data-state={state.kind}
            {...(state.kind === 'loading' && { 'aria-busy': true })}
            className="flex flex-col gap-(--space-3)"
          >
            <SkeletonText className="text-disp" width="30%" />
            <SkeletonText className="text-row" width="70%" />
            <SkeletonText className="text-row" width="55%" />
          </div>
        ) : newest === undefined ? (
          <p data-slot="catalog-never" className={PROSE}>
            {T.CATALOG_NEVER}
          </p>
        ) : (
          <>
            <Stats newest={newest} count={releases.length} />
            <p className={PROSE}>{T.CATALOG_ABOUT}</p>
            <Releases releases={releases} />
          </>
        )}
        <Section data-slot="catalog-how" title={T.CATALOG_HOW_TITLE}>
          <p className={PROSE}>{T.CATALOG_HOW}</p>
          <ByHandCommand
            command={consoleTier === 'unknown' ? null : catalogCoverageCommand(consoleTier)}
            comment={T.CATALOG_COMMENT}
            onCopy={onCopy}
          />
        </Section>
      </Body>
    </div>
  );
}
