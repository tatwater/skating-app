import { Fragment, type ReactNode, useRef } from 'react';

import { ChartLegend } from '@/components/kit/chart-legend';
import { PersonLockup } from '@/components/kit/person-lockup';
import { StatGrid, StatTile } from '@/components/kit/stat-tile';
import { SparkbarSet, Sparkbars } from '@/components/kit/trace-chart';
import { isFailed, type Loadable } from '../../reads/consoleReads';
import { ReadNote } from '../../reads/ReadNote';
import { useColumnsFit } from '../../shell/columnsFit';
import { FACT_WORDS } from './factWords';
import {
  contradictionsFact,
  countText,
  decisionsFact,
  type Fact,
  openFlagsFact,
  overturnedFact,
  type PersonRead,
  plural,
  reportsFact,
  type StaffSeasonRead,
  type StaffStatsRead,
  staffSinceFact,
  type TrendRead,
  tenureLabel,
  timeToDecideFact,
  trendBars,
  trendLabel,
  trustPointsFact,
  weekBars,
  weeksTotal,
} from './personModel';
import { WORDS } from './personWords';

/**
 * The stat strips: the skater's (every person) and, under it on a staff page, the staffer's. Each
 * cell draws its own read's state — a skeleton in its final box, a dash and *Couldn’t be read* when
 * its read failed (the strip's note under it says so, with *Try again*), or its fact, which may be
 * one of the three answers that are not a number.
 */

/** A failed cell: the dash, and the words — its strip's note carries *Try again*. */
const FAILED: Fact = { value: '—', tone: 'dim', sub: WORDS.couldNotRead, state: 'unrecorded' };

function FactTile({ label, fact, slot }: { label: string; fact: Fact | undefined; slot: string }) {
  if (fact === undefined) {
    return <StatTile data-fact={slot} label={label} value="00" sub={WORDS.loading} loading />;
  }
  const sub =
    fact.named === undefined ? (
      fact.sub
    ) : (
      <>
        {fact.sub} <People {...fact.named} />
      </>
    );
  return (
    <StatTile
      data-fact={slot}
      data-state={fact.state}
      label={label}
      value={fact.value}
      {...(fact.unit !== undefined && { unit: fact.unit })}
      tone={fact.tone}
      {...(sub !== undefined && { sub })}
    />
  );
}

/**
 * People a sub-line names, each a circle and their name (the kit's lockup, masked from
 * analytics), the rest counted: "‹Ada›, ‹Bo› and 1 more".
 */
function People({ people, more }: NonNullable<Fact['named']>) {
  const items: Array<{ key: string; node: ReactNode }> = people.map((p) => ({
    key: p.userId,
    node: <PersonLockup size="sm" name={p.name} src={p.src} className="align-middle" />,
  }));
  if (more > 0) items.push({ key: 'more', node: FACT_WORDS.andMore(more) });
  return items.map((item, i) => (
    <Fragment key={item.key}>
      {i === 0 ? null : i === items.length - 1 ? ` ${FACT_WORDS.and} ` : ', '}
      {item.node}
    </Fragment>
  ));
}

/**
 * A cell whose read answered `null` — nothing on record for this person (the reads answer `null`
 * for an id with no account, and the staff reads for someone not on staff). Not a failure: there is
 * nothing to try again.
 */
const UNRECORDED: Fact = { value: '—', tone: 'dim', sub: WORDS.notRecorded, state: 'unrecorded' };

/**
 * A fact from a loadable read: `undefined` while loading, the failed fact (whose strip note offers
 * *Try again*) only when the read failed, and *Not recorded yet* when it answered `null`.
 */
function factOf<T>(read: Loadable<T | null>, make: (value: T) => Fact): Fact | undefined {
  if (read === undefined) return undefined;
  if (isFailed(read)) return FAILED;
  if (read === null) return UNRECORDED;
  return make(read as T);
}

/**
 * A strip keeps the board's one row while its pane is at least an inspector and a search wide (a
 * laptop's narrowest three-column page included); on a narrower one (a phone, where the person
 * takes the page) its cells wrap two to a row rather than crowd — the console's narrow-screen rule
 * (`useColumnsFit`), measured on the strip itself.
 */
function useStripFits() {
  const ref = useRef<HTMLDivElement>(null);
  const fits = useColumnsFit(ref, STRIP_TOKENS);
  return { ref, fits };
}
const STRIP_TOKENS = ['--size-inspector', '--size-search'] as const;

/** The columns: the stat cells, then the trend a quarter wider (the boards' strip). */
const columns = (cells: number) => `repeat(${cells}, minmax(0, 1fr)) minmax(0, 1.25fr)`;

const KICK = 'text-kick leading-none font-semibold tracking-kick text-fg3 uppercase';

// ── The skater strip ─────────────────────────────────────────────────────────────────────────

export function SkaterStrip({
  person,
  trend,
}: {
  person: PersonRead;
  trend: Loadable<TrendRead | null>;
}) {
  const strip = useStripFits();
  const points = person.strip.trustPoints;
  // None on the viewer's own page: a flag about them is another moderator's to read.
  const openFlags = person.strip.openFlags;
  const cells = 2 + (openFlags === null ? 0 : 1) + (points === null ? 0 : 1);
  const trendValue = trend === undefined || isFailed(trend) || trend === null ? null : trend;
  return (
    <div ref={strip.ref} data-slot="skater-strip" className="flex flex-col gap-(--space-2)">
      <StatGrid
        columns={strip.fits ? cells + 1 : 2}
        {...(strip.fits && { style: { gridTemplateColumns: columns(cells) } })}
        className="py-(--space-3)"
      >
        <FactTile
          key="contradictions"
          slot="contradictions"
          label="Contradictions"
          fact={contradictionsFact(person.strip.contradictions)}
        />
        {openFlags !== null && (
          <FactTile
            key="flags"
            slot="open-flags"
            label="Open flags"
            fact={openFlagsFact(openFlags, person.pending.includes('flagSubjects'))}
          />
        )}
        <FactTile key="reports" slot="reports" label="Reports" fact={factOf(trend, reportsFact)} />
        {points !== null && (
          <FactTile
            key="points"
            slot="trust-points"
            label="Trust points"
            fact={trustPointsFact(points)}
          />
        )}
        <div key="trend" data-fact="report-trend" className="flex min-w-0 flex-col gap-(--space-1)">
          <span className={KICK}>
            {trendValue === null ? WORDS.reportsByMonth : trendLabel(trendValue)}
          </span>
          {trendValue === null ? (
            <span className="text-trim text-assist leading-list text-fg3">
              {/* A read that answered `null` has nothing on record — never a failure. */}
              {trend === undefined
                ? WORDS.loading
                : trend === null
                  ? WORDS.notRecorded
                  : WORDS.couldNotRead}
            </span>
          ) : (
            <ReportTrend trend={trendValue} />
          )}
        </div>
      </StatGrid>
      <ReadNote reads={[trend]} data-slot="trend-error">
        {WORDS.reportsFailed}
      </ReadNote>
    </div>
  );
}

/** Kept against hidden, month by month, with the hover plate. */
function ReportTrend({ trend }: { trend: TrendRead }) {
  const bars = trendBars(trend);
  return (
    <div className="flex flex-col gap-(--space-1_5)">
      <SparkbarSet
        length={bars.length}
        aria-label="Reports by month, kept and hidden"
        title={(i) => bars[i]?.title ?? ''}
        rows={(i) => {
          const b = bars[i];
          return b === undefined
            ? []
            : [
                { label: WORDS.kept, value: b.kept.toLocaleString('en-US') },
                { label: WORDS.hidden, value: b.hidden.toLocaleString('en-US') },
              ];
        }}
      >
        <Sparkbars
          aria-label="Reports by month"
          values={bars.map((b) => ({ value: b.kept + b.hidden, bad: b.hidden }))}
        />
      </SparkbarSet>
      <ChartLegend
        data-slot="trend-legend"
        items={[
          { label: `${countText(trend.kept)} kept`, ink: 'var(--fg3)' },
          ...(trend.hidden.count > 0
            ? [{ label: `${countText(trend.hidden)} hidden`, ink: 'var(--bad)' }]
            : []),
        ]}
      />
      {trend.monthsCapped && (
        <span data-slot="trend-capped" className="text-assist leading-list text-fg3">
          {WORDS.olderMonthsUnread}
        </span>
      )}
    </div>
  );
}

// ── The staff strip ──────────────────────────────────────────────────────────────────────────

type StaffStripProps = {
  person: PersonRead;
  stats: Loadable<StaffStatsRead | null>;
  season: Loadable<StaffSeasonRead | null>;
  now: number;
  timeZone?: string;
};

export function StaffStrip(props: StaffStripProps) {
  // Not staff after all (the role moved under the page): either staff read answering `null` says
  // so — the staff reads answer `null` for someone not on staff, never for a failure — so no strip.
  // The strip itself mounts only past this, so its width is measured whenever it is drawn — also
  // when a role moved the other way and the reads stop answering `null`.
  if (props.stats === null || props.season === null) return null;
  return <StaffStripCells {...props} stats={props.stats} season={props.season} />;
}

function StaffStripCells({
  person,
  stats,
  season,
  now,
  timeZone,
}: StaffStripProps & { stats: Loadable<StaffStatsRead>; season: Loadable<StaffSeasonRead> }) {
  const strip = useStripFits();
  const value = stats === undefined || isFailed(stats) ? null : stats;
  const bars = value === null ? [] : weekBars(value, now, timeZone);
  return (
    <div ref={strip.ref} data-slot="staff-strip" className="flex flex-col gap-(--space-2)">
      <StatGrid
        columns={strip.fits ? 5 : 2}
        {...(strip.fits && { style: { gridTemplateColumns: columns(4) } })}
        className="py-(--space-3)"
      >
        <FactTile
          key="decisions"
          slot="decisions"
          label="Decisions"
          fact={factOf(stats, decisionsFact)}
        />
        <FactTile
          key="ttd"
          slot="time-to-decide"
          label="Time to decide"
          fact={factOf(stats, timeToDecideFact)}
        />
        <FactTile
          key="over"
          slot="overturned"
          label="Overturned"
          fact={factOf(season, overturnedFact)}
        />
        <FactTile
          key="since"
          slot="staff-since"
          label={tenureLabel(person.role)}
          fact={factOf(stats, (s) => staffSinceFact(s, person.role, now, timeZone).fact)}
        />
        <div
          key="weeks"
          data-fact="decision-weeks"
          className="flex min-w-0 flex-col gap-(--space-1)"
        >
          {/* The server counts the weeks in the viewer's own days, so they need no zone named. */}
          <span className={KICK}>Decisions · {plural(bars.length || 9, 'week', 'weeks')}</span>
          {value === null ? (
            <span className="text-trim text-assist leading-list text-fg3">
              {stats === undefined ? WORDS.loading : WORDS.couldNotRead}
            </span>
          ) : (
            <>
              <SparkbarSet
                length={bars.length}
                aria-label="Decisions each week"
                title={(i) => bars[i]?.title ?? ''}
                rows={(i) => {
                  const b = bars[i];
                  return b === undefined
                    ? []
                    : [
                        {
                          label: WORDS.decisions,
                          value: countText({ count: b.count, capped: b.capped }),
                        },
                      ];
                }}
              >
                <Sparkbars
                  aria-label="Decisions each week"
                  values={bars.map((b) => b.count)}
                  lightLatest
                />
              </SparkbarSet>
              <span className="text-trim text-assist leading-list text-fg3">
                {weeksTotal(value)}
              </span>
            </>
          )}
        </div>
      </StatGrid>
      <ReadNote reads={[stats, season]} data-slot="staff-error">
        {WORDS.staffFailed}
      </ReadNote>
    </div>
  );
}
