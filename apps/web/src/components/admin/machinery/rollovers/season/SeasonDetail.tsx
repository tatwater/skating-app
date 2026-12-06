import { Link } from '@tanstack/react-router';
import { type ReactNode, useCallback } from 'react';

import { Button } from '@/components/kit/button';
import { LabelRows } from '@/components/kit/label-rows';
import { Note } from '@/components/kit/note';
import { Section } from '@/components/kit/section-slug';
import { StatRow, StatTile } from '@/components/kit/stat-tile';
import { cn } from '@/lib/utils';

import type { LinkTo } from '../../health/healthParts';
import type { RolloverSeasonRow, StandingRunRow } from '../rolloversModel';
import type { RolloversSelection } from '../rolloversSearch';
import { DormantList, type DormantPageArgs, DormantPageReader } from './DormantList';
import {
  type DetailView,
  detailViewOf,
  GATES,
  type RecurrenceView,
  type SeedView,
  type SplitPart,
  type StandingSeedRow,
  type StandingView,
  type StatView,
} from './seasonModel';
import * as W from './seasonWords';

/**
 * **A season's (or a *By hand* walk's) detail body** (B01-8h-2; W-B), under the head W-A draws:
 *
 * - the stats (*Going dormant* N of N active, *Use counts from* — the first day of the three seasons
 *   the rule reads, *Last dry run* or *The July pass*), each from the season's walk and core;
 * - **Corpus standing** — the walk's split (what kept each active body: use in the window, a boost, a
 *   favorite, a put-in, in the order the rule counts them; then going dormant, `carried` among them on
 *   a restarted July pass), its notes (put-ins keep a body; one report brings it back; nothing is
 *   deleted), and **the going-dormant list, whole** (V2 (c), `DormantList`): closed until opened,
 *   then one stored page at a time (the URL's `page`), with a link to Corpus's dormant lane after a
 *   July pass. A failed, stalled or stopped walk is amber with how far it got and what follows (the
 *   next daily check, or next July: no press, D419);
 * - **Hazard recurrence** — the pass's run only (not started, computing, stopped, opened, done, ended
 *   with N undecided), its steps and bodies stepped over, and a link to Corpus's Recurrence lane for
 *   what it found (V3 (a): no patterns table here);
 * - **The gates** — each job's window and rule, in the code's words, UTC said plainly.
 *
 * `row` is `null` for a season the read doesn't hold (asked by URL, outside its range); `walk` is the
 * selected *By hand* dry run, and `seed` the selected standing seed (from `seasons.seeds`), when
 * `selection.kind` is `walk`; a walk neither holds says so. **Mount this only once `seasons` has
 * answered** (`row: null` means "not in the read's range", never "still loading" or "failed").
 *
 * The body is its own scroll column (it fills the pane under the head). Never a person; counts and
 * kinds and a lake's name on the list.
 */
export type SeasonDetailProps = {
  selection: RolloversSelection;
  row: RolloverSeasonRow | null;
  walk: StandingRunRow | null;
  /** The selected standing seed (`seasons.seeds`), for a *By hand* seed row; `null` otherwise. */
  seed?: StandingSeedRow | null;
  now: number;
  /** The going-dormant list's page in the URL (0 the first), and the way to move it. */
  page: number;
  onPage: (page: number) => void;
};

export function SeasonDetail({ seed = null, ...props }: SeasonDetailProps): ReactNode {
  const renderPage = useCallback(
    (args: DormantPageArgs) => <DormantPageReader {...args} linkTo={routerLink} />,
    [],
  );
  return <SeasonDetailView {...props} seed={seed} linkTo={routerLink} renderPage={renderPage} />;
}

/** A link through the router: the path, and its query as the route's search. */
const routerLink: LinkTo = (href) => {
  const [path = href, query] = href.split('?');
  return (
    <Link
      to={path as never}
      search={(query === undefined ? {} : Object.fromEntries(new URLSearchParams(query))) as never}
    />
  );
};

export type SeasonDetailViewProps = Omit<SeasonDetailProps, 'seed'> & {
  seed: StandingSeedRow | null;
  timeZone?: string;
  linkTo: LinkTo;
  /** The open list's page: the wired read, or a story's. */
  renderPage: (args: DormantPageArgs) => ReactNode;
};

/** The detail, drawn from the read's rows (the wired detail and the stories). */
export function SeasonDetailView({
  selection,
  row,
  walk,
  seed,
  now,
  page,
  onPage,
  timeZone,
  linkTo,
  renderPage,
}: SeasonDetailViewProps): ReactNode {
  const view: DetailView = detailViewOf({
    selection,
    row,
    walk,
    seed,
    now,
    ...(timeZone !== undefined && { timeZone }),
  });
  return (
    <div
      data-slot="season-detail"
      data-kind={view.kind}
      className="flex min-h-0 flex-1 flex-col gap-(--space-6) overflow-y-auto px-gutter pb-(--space-10)"
    >
      {view.kind === 'season' || view.kind === 'walk' ? (
        <>
          <Stats stats={view.stats} />
          <Standing
            standing={view.standing}
            page={page}
            onPage={onPage}
            linkTo={linkTo}
            renderPage={renderPage}
          />
          {view.kind === 'season' && <Recurrence view={view.recurrence} linkTo={linkTo} />}
          <Section data-slot="season-gates" title={W.GATES_TITLE}>
            <LabelRows className={WIDE_LABELS} rows={GATES} />
          </Section>
        </>
      ) : view.kind === 'seed' ? (
        <Seed seed={view.seed} />
      ) : view.kind === 'missing' ? (
        <div className="flex flex-col gap-(--space-3) pt-(--space-3_5)">
          <p data-slot="season-missing" className="m-0 text-trim text-row leading-body text-fg2">
            {W.WALK_MISSING}
          </p>
          <span>
            <Button variant="link" size="xs" nativeButton={false} render={linkTo(view.runHref)}>
              {W.RUN_IN_CORPUS}
            </Button>
          </span>
        </div>
      ) : (
        <p
          data-slot="season-out-of-range"
          className="m-0 pt-(--space-3_5) text-trim text-row leading-body text-fg2"
        >
          {W.NO_WALK_PAST}
        </p>
      )}
    </div>
  );
}

function Stats({ stats }: { stats: readonly StatView[] }) {
  return (
    <StatRow data-slot="season-stats" className="shrink-0 pt-(--space-3_5) pb-(--space-1)">
      {stats.map((s) => (
        <StatTile
          key={s.key}
          data-slot={`season-stat-${s.key}`}
          data-tone={s.tone}
          label={s.label}
          value={s.value}
          {...(s.unit !== undefined && { unit: s.unit })}
          {...(s.sub !== undefined && { sub: s.sub })}
          {...(s.tone !== undefined && { tone: s.tone })}
        />
      ))}
    </StatRow>
  );
}

/**
 * The board's label column (124 px) for the notes and the gates: the kit's 76 px cuts *Recurrence*
 * and wraps *Coming back* (a kit candidate: a wider label column on `LabelRows`). On a phone the label
 * sits over its text, so the text keeps the pane's width.
 */
const WIDE_LABELS =
  '[&_[data-slot=label-row]]:grid-cols-1 [&_[data-slot=label-row]]:gap-y-(--space-1_5) sm:[&_[data-slot=label-row]]:grid-cols-[7.75rem_minmax(0,1fr)]';

const META =
  'font-(family-name:--family-mono) text-kick leading-none tracking-micro whitespace-nowrap text-fg3 uppercase';

function Standing({
  standing,
  page,
  onPage,
  linkTo,
  renderPage,
}: {
  standing: StandingView;
  page: number;
  onPage: (page: number) => void;
  linkTo: LinkTo;
  renderPage: (args: DormantPageArgs) => ReactNode;
}) {
  if (standing.kind === 'none') {
    return (
      <Section data-slot="season-standing" data-state="none" title={W.STANDING_PLAIN}>
        <p data-slot="standing-none" className="m-0 text-trim text-row leading-body text-fg2">
          {standing.line}
        </p>
      </Section>
    );
  }
  const trouble = standing.state.kind === 'trouble';
  return (
    <Section
      data-slot="season-standing"
      data-state={standing.state.kind}
      title={standing.title}
      {...(trouble && { tone: 'warn' as const })}
    >
      <div className="flex flex-col gap-(--space-5)">
        <span data-slot="standing-meta" className={cn(META, 'whitespace-normal')}>
          {standing.meta}
        </span>
        {standing.state.kind === 'running' && (
          <p data-slot="standing-live" className="m-0 text-trim text-row leading-body text-fg">
            {standing.state.line}
          </p>
        )}
        {standing.state.kind === 'trouble' && (
          <Note data-slot="standing-trouble" tone="warn" className="flex flex-col gap-(--space-1)">
            {standing.state.lines.map((l) => (
              <span key={l}>{l}</span>
            ))}
            <span>
              <Button
                variant="link"
                size="xs"
                nativeButton={false}
                render={linkTo(standing.runHref)}
              >
                {W.RUN_IN_CORPUS}
              </Button>
            </span>
          </Note>
        )}
        {standing.split === null ? (
          <p data-slot="split-none" className="m-0 text-trim text-assist leading-list text-fg3">
            {W.NOT_RECORDED}
          </p>
        ) : (
          <Split parts={standing.split} />
        )}
        <LabelRows
          data-slot="standing-notes"
          className={WIDE_LABELS}
          rows={[
            ...(standing.putInsKept !== null
              ? [{ label: W.NOTE_PUT_INS, value: W.notePutIns(standing.putInsKept) }]
              : []),
            { label: W.NOTE_BACK, value: W.NOTE_BACK_TEXT },
            { label: W.NOTE_KEPT, value: W.NOTE_KEPT_TEXT },
          ]}
        />
        <DormantList
          key={standing.runId}
          facts={standing.list}
          page={page}
          onPage={onPage}
          linkTo={linkTo}
          renderPage={renderPage}
        />
      </div>
    </Section>
  );
}

/** The split bar and its key (a kit candidate: no split bar in the kit yet). */
const FILL = ['bg-fg1', 'bg-fg2', 'bg-fg3', 'bg-line2'] as const;
const HATCH =
  'bg-[repeating-linear-gradient(135deg,var(--line2)_0_2px,transparent_2px_6px)] shadow-[inset_0_0_0_1px_var(--line2)]';

function Split({ parts }: { parts: readonly SplitPart[] }) {
  const fillOf = (p: SplitPart, i: number) =>
    p.key === 'dormant' ? HATCH : p.warn === true ? 'bg-warn' : (FILL[i] ?? 'bg-line2');
  return (
    <div data-slot="standing-split" className="flex flex-col gap-(--space-2_5)">
      <div role="img" aria-label={W.SPLIT_LABEL} className="flex h-(--space-5) gap-[2px]">
        {parts.map((p, i) =>
          p.value > 0 ? (
            <i
              key={p.key}
              data-slot="split-part"
              data-key={p.key}
              className={cn('block min-w-[3px]', fillOf(p, i))}
              style={{ flexGrow: p.value, flexBasis: 0 }}
            />
          ) : null,
        )}
      </div>
      <dl className="m-0 flex flex-wrap gap-x-(--space-5) gap-y-(--space-3)">
        {parts.map((p, i) => (
          <div
            key={p.key}
            data-slot="split-key"
            data-key={p.key}
            className={cn(
              'flex flex-col gap-(--space-1_5)',
              p.key === 'dormant' && 'sm:ms-auto sm:items-end',
            )}
          >
            <dt
              className={cn(
                'flex items-center gap-(--space-1_5) text-kick leading-none font-semibold tracking-kick uppercase',
                p.warn === true ? 'text-warn' : 'text-fg3',
              )}
            >
              <i aria-hidden="true" className={cn('inline-block size-[9px]', fillOf(p, i))} />
              {p.label}
            </dt>
            <dd className="m-0 font-(family-name:--family-mono) text-row leading-none text-fg">
              {p.value.toLocaleString('en-US')}
            </dd>
            {p.sub !== undefined && (
              <dd className="m-0 text-trim text-assist leading-list text-fg3">{p.sub}</dd>
            )}
          </div>
        ))}
      </dl>
    </div>
  );
}

function Recurrence({ view, linkTo }: { view: RecurrenceView; linkTo: LinkTo }) {
  return (
    <Section
      data-slot="season-recurrence"
      data-tone={view.tone}
      title={W.RECURRENCE_TITLE}
      {...(view.tone === 'warn' && { tone: 'warn' as const })}
    >
      <div className="flex flex-col gap-(--space-3)">
        {view.tone === 'warn' ? (
          <Note data-slot="recurrence-line" tone="warn">
            {view.line}
          </Note>
        ) : (
          <p data-slot="recurrence-line" className="m-0 text-trim text-row leading-body text-fg">
            {view.line}
          </p>
        )}
        {view.facts.length > 0 && (
          <p
            data-slot="recurrence-facts"
            className="m-0 text-trim text-assist leading-list text-fg3"
          >
            {view.facts.join(' · ')}
          </p>
        )}
        {view.link !== null && (
          <span>
            <Button
              variant="link"
              size="xs"
              data-slot="recurrence-link"
              nativeButton={false}
              render={linkTo(view.link.href)}
            >
              {view.link.label}
            </Button>
          </span>
        )}
      </div>
    </Section>
  );
}

function Seed({ seed }: { seed: SeedView }) {
  return (
    <>
      <StatRow data-slot="season-stats" className="shrink-0 pt-(--space-3_5) pb-(--space-1)">
        <StatTile
          data-slot="season-stat-status"
          label={W.STAT_STATUS}
          value={seed.status}
          {...(seed.applied !== null && { sub: seed.applied })}
          {...(seed.tone === 'warn' && { tone: 'warn' as const })}
        />
        <StatTile
          data-slot="season-stat-when"
          label={W.STAT_STARTED}
          value={seed.time}
          sub={seed.day}
        />
      </StatRow>
      <Section data-slot="season-seed" title={W.SEED_TITLE}>
        <div className="flex flex-col gap-(--space-3)">
          {/* Not the run's own label: a script's label can carry a build token (*A07b*). */}
          {seed.counts.length === 0 ? (
            <p className="m-0 text-trim text-assist leading-list text-fg3">{W.SEED_NO_COUNTS}</p>
          ) : (
            <dl data-slot="seed-counts" aria-label={W.SEED_COUNTS} className="m-0 flex flex-col">
              {seed.counts.map((c) => (
                <div
                  key={c.name}
                  className="flex items-baseline justify-between gap-(--space-3) border-0 border-b border-dotted border-line py-(--space-2) last:border-b-0"
                >
                  <dt className="min-w-0 truncate text-row text-fg2">{c.name}</dt>
                  <dd className="m-0 font-(family-name:--family-mono) text-mono-sm text-fg">
                    {c.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </Section>
    </>
  );
}
