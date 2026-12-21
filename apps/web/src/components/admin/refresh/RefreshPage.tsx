import { REFRESH_RUNS_URL, REFRESH_TOKEN_STEPS_URL } from '@skating/core';
import type { ComponentProps } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { DisplayWord } from '@/components/kit/display-word';
import { FactList } from '@/components/kit/fact-list';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatusDot } from '@/components/kit/status-dot';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/kit/table';
import { cn } from '@/lib/utils';

import { ZoneNote } from '../shell/ZoneNote';
import type { RefreshView, RunView } from './refreshModel';
import * as W from './refreshWords';

/**
 * **Refresh** (B07 §5), props only: dev takes production's copy of the refresh set. The page says
 * what a refresh does and warns, before and in the confirm, that it overwrites dev's curation and
 * deletes bodies drawn here; it shows the last run — when, who, how it went, and each table's count
 * before and after. `RefreshRoute` wires it to the server; a refused start is a toast there, never
 * printed here. While dev holds no GitHub token, or the newest press was turned down for its token,
 * the page shows how to make a new one: help under the press, not an error.
 *
 * Links out (the run on GitHub) open in a new tab, as every app link in the console does.
 */
export type RefreshPageProps = Omit<ComponentProps<'div'>, 'children'> & {
  view: RefreshView;
  /** The page's clock, for the zone's name in the head. */
  now: number;
  timeZone?: string | undefined;
  /** The confirm was pressed. */
  onStart: () => void;
  /** A start is out: the confirm waits. */
  starting?: boolean;
  /** The confirm, controlled (a story opens it). */
  dialogOpen?: boolean;
  onDialogOpenChange?: (open: boolean) => void;
  /** Where the confirm portals (a story's frame). */
  container?: HTMLElement | null;
};

export function RefreshPage({
  view,
  now,
  timeZone,
  onStart,
  starting = false,
  dialogOpen,
  onDialogOpenChange,
  container,
  className,
  ...props
}: RefreshPageProps) {
  const controlled = dialogOpen !== undefined ? { open: dialogOpen } : {};
  return (
    <div
      data-slot="refresh-page"
      className={cn(
        'flex h-full min-h-0 flex-col gap-(--space-5_5) overflow-y-auto px-(--space-5_5) pt-(--space-3_5) pb-(--space-5_5)',
        className,
      )}
      {...props}
    >
      <div data-slot="refresh-head" className="flex min-w-0 items-end gap-(--space-4_5)">
        <DisplayWord data-slot="page-word" render={(wordProps) => <h1 {...wordProps} />}>
          {W.PAGE_WORD}
        </DisplayWord>
        <ZoneNote now={now} timeZone={timeZone} className="ms-auto mb-(--space-1)" />
      </div>

      <div data-slot="refresh-about" className="flex max-w-[44rem] flex-col gap-(--space-3_5)">
        <p className="m-0 text-row leading-body text-fg2">{W.INTRO}</p>
        <Note tone="warn" data-slot="refresh-warning">
          {W.WARNING}
        </Note>
        {view.moderatorNote && <Note data-slot="refresh-moderator">{W.MODERATOR_SEED}</Note>}
        <div className="flex flex-wrap items-center gap-(--space-3)">
          <AlertDialog
            {...controlled}
            {...(onDialogOpenChange !== undefined && { onOpenChange: onDialogOpenChange })}
          >
            <AlertDialogTrigger
              render={
                <Button
                  data-slot="refresh-start"
                  variant="primary"
                  disabled={!view.press.enabled || starting}
                >
                  {starting ? W.STARTING : W.START}
                </Button>
              }
            />
            <AlertDialogContent container={container}>
              <AlertDialogHeader>
                <AlertDialogTitle>{W.DIALOG_TITLE}</AlertDialogTitle>
                <AlertDialogDescription>{W.WARNING}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={starting} />
                <AlertDialogAction data-slot="refresh-confirm" waiting={starting} onClick={onStart}>
                  {W.DIALOG_CONFIRM}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
          {!view.press.enabled && (
            <span data-slot="refresh-off" className="text-row text-fg3">
              {view.press.why}
            </span>
          )}
        </div>
        {view.tokenSteps !== null && <TokenSteps why={view.tokenSteps} />}
      </div>

      <Section title={W.LAST_RUN} data-slot="refresh-last">
        {view.run === null ? (
          <p className="m-0 text-row text-fg3">{W.NO_RUN}</p>
        ) : (
          <LastRun run={view.run} />
        )}
      </Section>

      {view.run !== null && (
        <Section title={W.TABLES} count={view.run.tables.length} data-slot="refresh-tables">
          <Table className="max-w-[44rem]">
            <TableHeader>
              <TableRow>
                <TableHead>{W.TABLE_HEAD}</TableHead>
                <TableHead align="end">{W.BEFORE}</TableHead>
                <TableHead align="end">{W.COPIED}</TableHead>
                <TableHead align="end">{W.AFTER}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {view.run.tables.map((row) => (
                <TableRow key={row.table} data-slot="refresh-table-row">
                  <TableCell mono lead={row.changed}>
                    {row.table}
                  </TableCell>
                  <TableCell align="end" mono>
                    {row.before}
                  </TableCell>
                  <TableCell align="end" mono>
                    {row.copied}
                  </TableCell>
                  <TableCell
                    align="end"
                    mono
                    lead={row.changed}
                    data-moved={row.moved || undefined}
                    data-look={row.look || undefined}
                    title={row.look ? W.LOOK_MARK : row.moved ? W.MOVED_MARK : undefined}
                    className={row.look ? 'text-bad' : row.moved ? 'text-warn' : undefined}
                  >
                    {row.after}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p
            data-slot="refresh-tables-note"
            className="m-0 max-w-[44rem] text-row leading-body text-fg3"
          >
            {W.TABLES_NOTE}
          </p>
          {view.run.look.length > 0 && (
            <p
              data-slot="refresh-look-note"
              className="m-0 max-w-[44rem] text-row leading-body text-fg2"
            >
              {W.LOOK_NOTE(view.run.look.length)}
            </p>
          )}
          {view.run.moved > 0 && (
            <p
              data-slot="refresh-moved-note"
              className="m-0 max-w-[44rem] text-row leading-body text-fg3"
            >
              {W.MOVED_NOTE(view.run.moved)}
            </p>
          )}
        </Section>
      )}
    </div>
  );
}

const link = (href: string, words: string) => (
  <a
    href={href}
    target="_blank"
    rel="noopener noreferrer"
    className="text-acc underline-offset-2 hover:underline"
  >
    {words}
  </a>
);

/** How to make the GitHub token the press starts the workflow with, and give it to dev. */
function TokenSteps({ why }: { why: NonNullable<RefreshView['tokenSteps']> }) {
  return (
    <Note tone="warn" data-slot="refresh-token-steps" data-why={why}>
      <div className="flex flex-col gap-(--space-2)">
        <p className="m-0">{W.TOKEN_STEPS_LEAD[why]}</p>
        <ol className="m-0 flex list-decimal flex-col gap-(--space-1_5) ps-(--space-4_5)">
          {W.TOKEN_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="m-0">{link(REFRESH_TOKEN_STEPS_URL, W.TOKEN_STEPS_LINK)}</p>
      </div>
    </Note>
  );
}

function LastRun({ run }: { run: RunView }) {
  return (
    <FactList
      className="max-w-[44rem] grid-cols-[6rem_minmax(0,1fr)]"
      rows={[
        { label: W.STARTED, value: run.started },
        { label: W.BY, value: run.by },
        {
          label: W.RESULT,
          value: (
            <span data-slot="refresh-result" className="flex items-baseline gap-(--space-2)">
              <StatusDot tone={run.tone} className="translate-y-[-0.1em]" />
              <span>{run.result}</span>
            </span>
          ),
        },
        ...(run.finished !== undefined ? [{ label: W.FINISHED, value: run.finished }] : []),
        ...(run.runUrl !== undefined
          ? [{ label: 'GitHub', value: link(run.runUrl, W.RUN_LINK) }]
          : run.showRunsLink
            ? [{ label: 'GitHub', value: link(REFRESH_RUNS_URL, W.RUNS_LINK) }]
            : []),
      ]}
    />
  );
}
