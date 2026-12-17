import { AUDIT_REASON_MAX, type Season } from '@skating/core';
import {
  type ComponentProps,
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogReason,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Badge } from '@/components/kit/badge';
import { Button } from '@/components/kit/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/kit/collapsible';
import { DayStrips } from '@/components/kit/day-strips';
import {
  DropdownMenu,
  DropdownMenuCaret,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/kit/dropdown-menu';
import { Kbd } from '@/components/kit/kbd';
import { Note } from '@/components/kit/note';
import { RetryNote, type RetryNoteProps } from '@/components/kit/retry-note';
import { Section } from '@/components/kit/section-slug';
import { SkeletonBlock } from '@/components/kit/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/kit/toggle-group';
import { cn } from '@/lib/utils';
import { useTabKeys } from '../../frame/tabKeys';
import { LoadingSection } from '../tabParts';
import { NOT_RECORDED } from '../tabStates';
import type { GlyphCell } from './featureGlyph';
import { featureLit, hazardLit, winterLit } from './hazardsMap';
import {
  type ArchivedRow,
  axisDayLabel,
  drawnDay,
  type FeatureRow,
  type HazardRow,
  knownOn,
  lineDayWords,
  lineSummary,
  seasonChoices,
  seasonWord,
  type TakenDownRows,
  type WinterLine,
  type Winters,
} from './hazardsModel';
import {
  CROSSING_WORDS,
  FOLD_WORDS,
  HAZARDS_WORDS,
  TAKEDOWN_WORDS,
  VOTE_WORDS,
  wordsContext,
} from './hazardsWords';

/**
 * Board 5.4.7, Body › Hazards, the default view: the winters as a bar over the tab, this winter's
 * hazards on the lake — or, before any, *no hazard reports yet* over the empty winter beside last
 * winter's record — then the body's known features and the promotion queue's count. While a known
 * feature is drawn, its task stands over the tab (D313); no hazard is ever marked here (D299).
 *
 * **D3.** The tab describes the record, never the lake: an empty list says no hazard reports are
 * on record, never that nothing is there. A stale hazard keeps its row, faded, never removed; an
 * archived one was archived by skaters' votes, which is a report about a report, and may still
 * have been on the lake. Every headline, empty state and note comes from `hazardsWords.ts`. An
 * archived hazard, whose end isn't recorded, is one bright mark on the day it was first reported,
 * under a caption that says a mark isn't an end; a day with archived hazards that may have been on
 * the lake reads *at least* its known count in words — never a smaller count, never clear, never
 * ended. A read that
 * failed says so in its place, with *Try again*; it is never drawn as empty. A past winter is
 * read-only and says so in a solid badge.
 *
 * Everything arrives as props. The hazard clocks (the ring) and the Winter and Live boards' pinned
 * day are not this view's: rows carry their state as words.
 */

export type FeatureRowWithGlyph = FeatureRow & {
  glyph: { cols: number; rows: number; cells: GlyphCell[] } | null;
};

/** A read as the view draws it: its value, `undefined` while on its way, or `'error'`. */
export type Read<T> = T | undefined | 'error';

/**
 * Where the lake's patterns wait (GR49): in this season's Pre-Season Pass, and the rest waiting for
 * next July's — and whether either count stopped short; or `'none'`, the read settled with nothing.
 */
export type PatternsWaiting = { inPass: number; waiting: number; capped: boolean } | 'none';

/** One report folded into the lit hazard (GR47), as the tab draws it: its words, already written. */
export type FoldedRow = {
  id: string;
  /** *Open water · reported 12 Jan 2027 by Sam*. */
  pin: string;
  /** *Merged automatically 12 Jan 2027*, *Merged by Avery 3 Feb 2027*. */
  merged: string;
};

/** The lit hazard's merged reports (`hazards.foldedInto`), and whether the read stopped at its cap. */
export type FoldedReports = { rows: readonly FoldedRow[]; capped: boolean };

/** Whether the tab's failed reads are being tried again: every note in the tab holds as pending. */
const RetryPending = createContext(false);

/** The kit note, pending while the tab's reads are tried again. */
function TabRetryNote(props: Omit<RetryNoteProps, 'pending'>) {
  return <RetryNote {...props} pending={useContext(RetryPending)} />;
}

export type HazardsTabViewProps = Omit<ComponentProps<'div'>, 'children'> & {
  season: Season;
  currentSeason: Season;
  onSeasonChange: (season: Season) => void;
  /** "Mascoma" — the body as the copy names it. */
  bodyName: string;
  /** When this winter's watch opened (the record's day, a UTC midnight); `null` when not yet. */
  watchOpenedAt: number | null;
  /** Hazards on the lake this season, freshest first. */
  hazards: Read<readonly HazardRow[]>;
  archived: Read<readonly ArchivedRow[]>;
  features: Read<readonly FeatureRowWithGlyph[]>;
  /** Hazards on the lake each day: the season on screen, and last winter beside an empty one. */
  winters: Read<Winters>;
  /**
   * Where the lake's patterns wait (`recurrence.waitingCountForBody`, GR49): in this season's
   * Pre-Season Pass and for next July's, and whether a count stopped short; `'none'` when the read
   * settled with nothing; `null` when the viewer can't read the queue.
   */
  patternsWaiting: Read<PatternsWaiting> | null;
  /**
   * The lit hazard's merged reports (`hazards.foldedInto`, GR47), drawn under its row; `null` when
   * no hazard is lit (nothing read).
   */
  folded?: Read<FoldedReports> | null;
  /**
   * Unmerge one of the lit hazard's merged reports, with the reason taking it apart asks for — this
   * winter only. Absent: not drawn. Resolves whether it landed (a refusal is a toast, and the dialog
   * stays open over the reason).
   */
  onUnmerge?: (pinId: string, reason: string) => Promise<boolean>;
  /**
   * The pins taken down in the winter on screen (`hazardTakedowns.listForBody`, Bo45): hidden or
   * removed by a moderator, or withdrawn by their author — none on the map, none counted above.
   * `null` (or absent) when the viewer can't read them: not drawn.
   */
  takenDown?: Read<TakenDownRows> | null;
  /**
   * Restore a taken-down pin (the record sheet's own write) — this winter only, and only
   * a row the server offers it on. Absent: not drawn. Resolves whether it landed (a refusal is a
   * toast).
   */
  onRestore?: (pinId: string) => Promise<boolean>;
  /** Run every failed read again. Absent: no *Try again*. */
  onRetry?: () => void;
  /** The failed reads were tried again; their fresh answers aren't in (the notes say so). */
  retryPending?: boolean;
  onOpenRecurrence?: () => void;
  /**
   * Demote a known feature, with the reason taking it away asks for. Absent: not drawn. Resolves
   * whether it landed: a refusal is a toast, and the dialog stays open over the reason.
   */
  onDemote?: (id: string, reason: string) => Promise<boolean>;
  /** Add a known feature (the feature task, on the map). Absent: not drawn. */
  onAddFeature?: () => void;
  /** Redraw a feature's shape (the feature task, on its shape). Absent: not drawn. */
  onEditShape?: (id: string) => void;
  /**
   * The feature task, drawn over the tab while it is up; *Add a feature* and *Edit shape* rest
   * until it is saved or discarded.
   */
  task?: ReactNode;
  lit: string | null;
  onLitChange: (lit: string | null) => void;
};

const isList = <T,>(r: Read<readonly T[]>): r is readonly T[] => Array.isArray(r);

export function HazardsTabView({
  season,
  currentSeason,
  onSeasonChange,
  bodyName,
  watchOpenedAt,
  hazards,
  archived,
  features,
  winters,
  patternsWaiting,
  folded = null,
  onUnmerge,
  takenDown = null,
  onRestore,
  onRetry,
  retryPending = false,
  onOpenRecurrence,
  onDemote,
  onAddFeature,
  onEditShape,
  task,
  lit,
  onLitChange,
  className,
  ...props
}: HazardsTabViewProps) {
  const pane = useRef<HTMLDivElement>(null);
  const current = season === currentSeason;
  const tasked = task != null;
  // A past winter is a record: nothing on it acts. A feature being drawn holds the tools until it ends.
  const add = current && !tasked ? onAddFeature : undefined;
  const demote = current ? onDemote : undefined;
  const edit = current && !tasked ? onEditShape : undefined;
  // A merged report comes apart this winter only: a past winter is a record.
  const unmerge = current ? onUnmerge : undefined;
  // A taken-down pin comes back this winter only, as a merged report comes apart.
  const restore = current ? onRestore : undefined;
  const [demoting, setDemoting] = useState<FeatureRowWithGlyph | null>(null);
  const [unmerging, setUnmerging] = useState<FoldedRow | null>(null);

  useTabKeys(pane, [
    {
      key: 'F',
      run: () => add?.(),
      enabled: add !== undefined,
      label: 'Add a feature',
    },
  ]);

  const listed = isList(hazards) && hazards.length > 0;
  // An empty list is said only once the archived read says how many reports were archived.
  const quiet = isList(hazards) && hazards.length === 0;
  const featureBlock = (
    <FeatureList
      features={features}
      onRetry={onRetry}
      lit={lit}
      onLitChange={onLitChange}
      litOf={(featureId) => featureLit(featureId, season, currentSeason)}
      // Clearing a feature in a past winter stays in that winter, as a hazard's does.
      cleared={winterLit(season, currentSeason)}
      demote={demote}
      edit={edit}
      onAsk={setDemoting}
    />
  );
  // Beside an empty winter, last winter's record; over a list, the winter on screen alone.
  const strips = (
    <WinterBlock
      winters={winters}
      season={season}
      alone={listed || !current}
      // The strip and the list cover the same span (the season, through today): today's words
      // stand over a list as beside an empty winter.
      onRetry={onRetry}
    />
  );

  return (
    <RetryPending.Provider value={retryPending}>
      <div
        ref={pane}
        data-slot="hazards-tab"
        className={cn('flex flex-col gap-(--space-5_5)', className)}
        {...props}
      >
        {task}
        <SeasonBar season={season} currentSeason={currentSeason} onSeasonChange={onSeasonChange} />

        <Section
          title="On the lake"
          count={isList(hazards) ? hazards.length : undefined}
          end={current ? undefined : <Badge tone="lit">Read-only</Badge>}
          aria-busy={hazards === undefined || undefined}
        >
          {/* Mounted in every state: a failure's words are announced, and focus stays when they go. */}
          <TabRetryNote data-slot="hazards-failed" onRetry={onRetry}>
            {hazards === 'error' ? 'The hazards on the lake couldn’t be read' : null}
          </TabRetryNote>
          {hazards === undefined ? (
            <LoadingSection lines={3} />
          ) : hazards === 'error' ? null : listed ? (
            <>
              {strips}
              <HazardList
                rows={hazards}
                lit={lit}
                onLitChange={onLitChange}
                litOf={(hazardId) => hazardLit(hazardId, season, currentSeason)}
                // Clearing a hazard in a past winter stays in that winter.
                cleared={winterLit(season, currentSeason)}
                folded={
                  <FoldedBlock
                    folded={folded}
                    onRetry={onRetry}
                    onAsk={unmerge === undefined ? undefined : setUnmerging}
                  />
                }
              />
            </>
          ) : (
            <QuietWinter
              archived={archived}
              current={current}
              season={season}
              bodyName={bodyName}
              watchOpenedAt={watchOpenedAt}
              onRetry={onRetry}
              strips={strips}
            />
          )}
          {(listed || (quiet && isList(archived) && archived.length > 0)) && (
            <div className="flex flex-col">
              {/* Outside the group, which is collapsed over a list: a failed read said only inside
                  it was seen by no one, and the archive read as holding nothing. Mounted whenever
                  the group is, so its words are announced as they come. (A quiet winter's note is
                  its own, above; it draws the group only once the read holds rows.) */}
              {listed && (
                <TabRetryNote data-slot="archived-failed" onRetry={onRetry}>
                  {archived === 'error' ? 'The archived hazards couldn’t be read' : null}
                </TabRetryNote>
              )}
              {/* Keyed on the state, so a winter that turns quiet opens its group afresh. */}
              <Collapsible key={listed ? 'listed' : 'quiet'} defaultOpen={!listed}>
                <CollapsibleTrigger count={isList(archived) ? archived.length : undefined}>
                  {HAZARDS_WORDS.archivedGroup(wordsContext({ current, season }))}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ArchivedList rows={archived} />
                </CollapsibleContent>
              </Collapsible>
              {listed && (
                <Collapsible>
                  <CollapsibleTrigger count={isList(features) ? features.length : undefined}>
                    Known features
                  </CollapsibleTrigger>
                  <CollapsibleContent>{featureBlock}</CollapsibleContent>
                </Collapsible>
              )}
            </div>
          )}
          {/* Below what is on the lake and what was archived, never among them: none of it is on
              the map, and none is counted in the section's figure. */}
          {/* Its own read: drawn when the lake's reports couldn't be read too, so a failure
              there never hides what was taken down. */}
          {takenDown !== null && hazards !== undefined && (
            <TakenDownGroup
              rows={takenDown}
              current={current}
              season={season}
              onRetry={onRetry}
              onRestore={restore}
            />
          )}
        </Section>

        {!listed && (
          <Section title="Known features" count={isList(features) ? features.length : undefined}>
            {featureBlock}
            {add !== undefined && (
              <Button size="sm" className="self-start" onClick={add}>
                Add a feature <Kbd variant="dim">F</Kbd>
              </Button>
            )}
          </Section>
        )}

        {patternsWaiting !== null && (
          <Section
            title="Promotion"
            end={
              onOpenRecurrence === undefined ? undefined : (
                <Button variant="link" size="xs" onClick={onOpenRecurrence}>
                  Recurrence
                </Button>
              )
            }
          >
            <TabRetryNote data-slot="patterns-failed" onRetry={onRetry}>
              {patternsWaiting === 'error' ? HAZARDS_WORDS.passFailed(wordsContext()) : null}
            </TabRetryNote>
            {patternsWaiting === undefined ? (
              <LoadingSection lines={1} />
            ) : patternsWaiting === 'error' ? null : patternsWaiting === 'none' ? (
              <p className="m-0 text-row leading-(--lead-list) text-fg3">{NOT_RECORDED}</p>
            ) : (
              <PatternLines
                words={wordsContext({
                  body: bodyName,
                  patterns: patternsWaiting.inPass,
                  waiting: patternsWaiting.waiting,
                  patternsCapped: patternsWaiting.capped,
                })}
              />
            )}
          </Section>
        )}

        {unmerge !== undefined && (
          <UnmergeDialog
            pin={unmerging}
            onClose={() => setUnmerging(null)}
            onUnmerge={async (reason) =>
              unmerging === null ? true : unmerge(unmerging.id, reason)
            }
          />
        )}
        {demote !== undefined && (
          <DemoteDialog
            feature={demoting}
            onClose={() => setDemoting(null)}
            onDemote={async (reason) => (demoting === null ? true : demote(demoting.id, reason))}
          />
        )}
      </div>
    </RetryPending.Provider>
  );
}

/**
 * The winter with no open report: how many were archived, or that none is on record — said
 * only once the archived read has landed, since an archived hazard is a hazard that was marked.
 */
function QuietWinter({
  archived,
  current,
  season,
  bodyName,
  watchOpenedAt,
  onRetry,
  strips,
}: {
  archived: Read<readonly ArchivedRow[]>;
  current: boolean;
  season: Season;
  bodyName: string;
  watchOpenedAt: number | null;
  onRetry: (() => void) | undefined;
  strips: ReactNode;
}) {
  const note = (
    <TabRetryNote data-slot="archived-failed" onRetry={onRetry}>
      {archived === 'error' ? 'The archived hazards couldn’t be read' : null}
    </TabRetryNote>
  );
  if (archived === undefined) {
    return (
      <>
        {note}
        <LoadingSection lines={2} />
      </>
    );
  }
  if (archived === 'error') {
    return (
      <>
        {note}
        {strips}
      </>
    );
  }
  const words = wordsContext({
    body: bodyName,
    current,
    season,
    watchOpenedAt,
    archived: archived.length,
  });
  return (
    <>
      {note}
      <div data-slot="hazards-empty" className="flex flex-col gap-(--space-1_5)">
        <span className="text-body leading-(--lead-snug) text-fg">
          {HAZARDS_WORDS.quietHeadline(words)}
        </span>
        <span className="text-assist leading-(--lead-list) text-fg3">
          {HAZARDS_WORDS.quietDetail(words)}
        </span>
      </div>
      {strips}
    </>
  );
}

/** The strips' box while they load: their own proportions, one strip or two. */
const STRIPS_ASPECT = { one: 'aspect-[340/32]', two: 'aspect-[340/62]' };

/**
 * The winters' strips, the words a strip can't carry — today's count, an
 * archived hazard's missing end, a count that stopped short — and the read's own states.
 */
function WinterBlock(props: Parameters<typeof WinterBody>[0]) {
  // Mounted in every state: a failure's words are announced, and focus stays when they go.
  return (
    <>
      <TabRetryNote data-slot="hazards-winters-failed" onRetry={props.onRetry}>
        {props.winters === 'error' ? 'The winter’s day-by-day count couldn’t be read' : null}
      </TabRetryNote>
      <WinterBody {...props} />
    </>
  );
}

function WinterBody({
  winters,
  season,
  alone,
}: {
  winters: Read<Winters>;
  season: Season;
  /** Draw the winter on screen only, without the one beside it. */
  alone: boolean;
  onRetry: (() => void) | undefined;
}) {
  if (winters === undefined) {
    return (
      <SkeletonBlock
        aria-hidden="true"
        data-slot="hazards-winters-loading"
        className={alone ? STRIPS_ASPECT.one : STRIPS_ASPECT.two}
      />
    );
  }
  if (winters === 'error') return null;
  const lines = alone ? winters.lines.slice(0, 1) : winters.lines;
  const first = lines[0];
  const todayDay = first !== undefined && winters.today !== null ? first.days[winters.today] : null;
  const many = lines.length > 1;
  const notes = lines.flatMap((line) => lineNotes(line, many));
  return (
    <div data-slot="hazards-winters" className="flex flex-col gap-(--space-2_5)">
      <DayStrips
        caption={HAZARDS_WORDS.marksCaption(wordsContext())}
        strips={lines.map((line, k) => ({
          key: String(line.season),
          label: seasonWord(line.season),
          // Bars for what is known to be on the lake, a mark for each first report with no end.
          values: line.days.map((d) => (d === null ? null : drawnDay(d).bars)),
          marks: line.days.map((d) => (d === null ? 0 : drawnDay(d).marks)),
          // Never drawn: said in the day's words.
          unknown: line.days.map((d) => d?.unknown ?? 0),
          current: k === 0 && line.season === season,
          ...(k === 0 && winters.today !== null ? { today: winters.today } : {}),
          ...(k === 0 && winters.opens !== null ? { opens: winters.opens } : {}),
          summary: lineSummary(line),
          dayTitle: (i: number) => lineDayWords(line, i),
        }))}
        months={winters.months}
        days={winters.days}
        dayLabel={axisDayLabel}
        name={HAZARDS_WORDS.stripsName(wordsContext())}
      />
      {first !== undefined && todayDay !== null && todayDay !== undefined && (
        <p data-slot="hazards-today" className="m-0 text-assist leading-(--lead-list) text-fg2">
          {HAZARDS_WORDS.todayLine(
            wordsContext({
              count: knownOn(todayDay),
              unknown: todayDay.unknown,
              reported: todayDay.reported,
              capped: first.capped,
            }),
          )}
          {/* The day's reported crossings, said on their own — never a hazard, never a safer day. */}
          {todayDay.crossings !== undefined && todayDay.crossings > 0
            ? ` · ${CROSSING_WORDS.live(todayDay.crossings)}`
            : null}
        </p>
      )}
      {notes.map((n) => (
        <Note key={n.key} data-slot={n.slot}>
          {n.text}
        </Note>
      ))}
    </div>
  );
}

/** What one strip can't say in bars and marks: archived hazards with no end, a short count. */
function lineNotes(
  line: WinterLine,
  named: boolean,
): { key: string; slot: string; text: string }[] {
  const out: { key: string; slot: string; text: string }[] = [];
  const reported = line.days.reduce((n, d) => n + (d?.reported ?? 0), 0);
  const words = wordsContext({
    season: line.season,
    named,
    unknownEnds: line.unknownEnds,
    reported,
    capped: line.capped,
  });
  if (line.unknownEnds > 0) {
    out.push({
      key: `${line.season}.ends`,
      slot: 'hazards-unknown-ends',
      text: HAZARDS_WORDS.unknownEndsNote(words),
    });
  }
  if (line.capped) {
    out.push({
      key: `${line.season}.capped`,
      slot: 'hazards-capped',
      text: HAZARDS_WORDS.cappedNote(words),
    });
  }
  return out;
}

/** The Promotion section's two lines (GR49): in this season's pass, and waiting for next July's. */
function PatternLines({ words }: { words: ReturnType<typeof wordsContext> }) {
  const more = (words.waiting ?? 0) > 0 ? HAZARDS_WORDS.waitingLine(words) : '';
  return (
    <div data-slot="patterns-lines" className="flex flex-col gap-(--space-1)">
      <p data-slot="patterns-in-pass" className="m-0 text-row leading-(--lead-list) text-fg1">
        {HAZARDS_WORDS.patternsLine(words)}
      </p>
      {more !== '' && (
        <p data-slot="patterns-waiting" className="m-0 text-assist leading-(--lead-list) text-fg2">
          {more}
        </p>
      )}
    </div>
  );
}

/**
 * **The lit hazard's merged reports** (GR47): *Merged with 2 other reports*, then each — its kind, who
 * reported it and when, how it was merged — with *Unmerge* this winter (`onAsk` absent: none). Nothing
 * when none folded in; its read's own states in its place.
 */
function FoldedBlock({
  folded,
  onRetry,
  onAsk,
}: {
  folded: Read<FoldedReports> | null;
  onRetry: (() => void) | undefined;
  onAsk: ((row: FoldedRow) => void) | undefined;
}) {
  if (folded === null) return null;
  return (
    <div
      data-slot="hazard-folded"
      className="-mx-gutter flex flex-col gap-(--space-1_5) border-0 border-b border-dotted border-line bg-lift-05 px-gutter py-(--space-2)"
    >
      <TabRetryNote data-slot="folded-failed" onRetry={onRetry}>
        {folded === 'error' ? FOLD_WORDS.failed : null}
      </TabRetryNote>
      {folded === undefined ? (
        <LoadingSection lines={1} />
      ) : folded === 'error' || folded.rows.length === 0 ? null : (
        <>
          <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
            {FOLD_WORDS.mergedWith(folded.rows.length, folded.capped)}
          </span>
          <ul
            aria-label={FOLD_WORDS.mergedWith(folded.rows.length, folded.capped)}
            className="m-0 flex list-none flex-col p-0"
          >
            {folded.rows.map((row) => (
              <li
                key={row.id}
                data-slot="folded-row"
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-(--space-3) py-(--space-1)"
              >
                <span className="flex min-w-0 flex-col gap-px">
                  <span className="truncate text-row leading-(--lead-snug) text-fg1">
                    {row.pin}
                  </span>
                  <span className="truncate text-assist leading-(--lead-snug) text-fg3">
                    {row.merged}
                  </span>
                </span>
                {onAsk !== undefined && (
                  <Button
                    size="xs"
                    aria-label={FOLD_WORDS.unmergeLabel(row.pin)}
                    onClick={() => onAsk(row)}
                  >
                    {FOLD_WORDS.unmerge}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function SeasonBar({
  season,
  currentSeason,
  onSeasonChange,
}: Pick<HazardsTabViewProps, 'season' | 'currentSeason' | 'onSeasonChange'>) {
  const { bar, earlier } = seasonChoices(currentSeason);
  const inEarlier = earlier.includes(season);
  return (
    <div
      data-slot="hazards-seasons"
      className="-mx-gutter -mt-(--space-5_5) flex items-center border-0 border-b border-solid border-line p-(--space-2_5)"
    >
      <ToggleGroup
        aria-label="Winter"
        value={inEarlier ? '' : String(season)}
        onValueChange={(v) => onSeasonChange(Number(v))}
      >
        {bar.map((s) => (
          <ToggleGroupItem key={s} value={String(s)}>
            {seasonWord(s)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="sm" className="ms-auto" />}>
          {inEarlier ? seasonWord(season) : 'Earlier'}
          <DropdownMenuCaret />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {earlier.map((s) => (
            <DropdownMenuItem key={s} onClick={() => onSeasonChange(s)}>
              {seasonWord(s)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const STATE_WORD = {
  fresh: 'fresh',
  aging: 'aging',
  stale: 'stale',
  unconfirmed: 'unconfirmed',
} as const;

/** The hazards: what and where, its state in words, how long since anyone looked, the gone votes. */
function HazardList({
  rows,
  lit,
  onLitChange,
  litOf,
  cleared,
  folded,
}: {
  rows: readonly HazardRow[];
  lit: string | null;
  onLitChange: (lit: string | null) => void;
  /** A row's lit address, in the winter on screen. */
  litOf: (id: string) => string;
  /** What the lit address becomes when the lit row is pressed again. */
  cleared: string | null;
  /** The lit row's merged reports (GR47), drawn under it. */
  folded: ReactNode;
}) {
  return (
    <div data-slot="hazard-list" className="flex flex-col">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-(--space-3) border-0 border-b border-solid border-line2 pb-(--space-2) text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
        {/* A row may be a reported crossing, which is not a hazard: the column names reports. */}
        <span>Report</span>
        <span className="text-right">Seen</span>
        {/* The vote's name, the one place "gone" is said: a count of skaters' votes on a report. */}
        <span data-slot="gone-votes-head" className="text-right">
          {VOTE_WORDS.column}
        </span>
      </div>
      <ul aria-label="Reports on the lake" className="m-0 flex list-none flex-col p-0">
        {rows.map((h) => {
          const id = litOf(h.id);
          const on = lit === id;
          return (
            <li key={h.id}>
              <button
                type="button"
                data-slot="hazard-row"
                data-state={h.state}
                aria-pressed={on}
                onClick={() => onLitChange(on ? cleared : id)}
                className={cn(
                  '-mx-gutter grid w-[calc(100%+2*var(--gap-gutter))] cursor-pointer grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-(--space-3) border-0 border-b border-dotted border-line bg-transparent px-gutter py-(--space-1_5) text-left outline-none',
                  'transition-[background-color] duration-(--duration-fast) ease-standard lit:bg-lift-05 focus-visible:shadow-focus',
                  'aria-pressed:bg-lift-08 aria-pressed:shadow-select-rule',
                )}
              >
                <span className="flex min-w-0 flex-col gap-px">
                  <span
                    data-slot="hazard-kicker"
                    data-kind={h.kind}
                    className={cn(
                      'text-kick leading-(--lead-snug) font-semibold tracking-kick uppercase',
                      // A reported crossing is neither a danger nor a recommendation: neutral ink.
                      h.kind === 'crossing' ? 'text-fg2' : h.healing ? 'text-warn' : 'text-bad',
                    )}
                  >
                    {/* A crossing says what it is and nothing about its state: "fresh" would read
                        as good; its age stands in the Seen column. */}
                    {h.kind === 'crossing' ? h.type : `${h.type} · ${STATE_WORD[h.state]}`}
                  </span>
                  <span
                    className={cn(
                      'truncate text-row leading-(--lead-snug)',
                      h.state === 'stale' ? 'text-fg2' : 'text-fg1',
                      on && 'text-fg',
                    )}
                  >
                    {h.place ?? h.type}
                  </span>
                  <span className="truncate text-assist leading-(--lead-snug) text-fg3">
                    {h.sub}
                  </span>
                </span>
                <span className="text-right font-(family-name:--family-mono) text-mono-sm leading-none whitespace-nowrap text-fg2">
                  {h.age}
                </span>
                <GoneSlots n={h.gone} of={h.goneOf} />
              </button>
              {on && folded}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A gone vote's square: 7 px (the mock's `.slots i`), a size the token library lacks. */
const GONE_SLOT = '0.4375rem';

/** Two squares: the "it's gone" votes that archive a hazard. */
function GoneSlots({ n, of }: { n: number; of: number }) {
  return (
    <span
      data-slot="gone-slots"
      className="inline-flex justify-end gap-(--space-0_5)"
      style={{ '--gone-slot': GONE_SLOT } as CSSProperties}
      role="img"
      aria-label={VOTE_WORDS.goneVotes(n, of)}
    >
      {Array.from({ length: of }, (_, i) => (
        <i
          // A slot is its index.
          // biome-ignore lint/suspicious/noArrayIndexKey: a slot is its index
          key={i}
          data-on={i < n ? '' : undefined}
          className="block size-(--gone-slot) border border-solid border-fg3 data-on:border-fg1 data-on:bg-fg1"
        />
      ))}
    </span>
  );
}

/** The archived rows. A failed read is said outside the group (above), never only in it. */
function ArchivedList({ rows }: { rows: Read<readonly ArchivedRow[]> }) {
  if (rows === undefined) return <LoadingSection lines={2} />;
  if (rows === 'error') return null;
  if (rows.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rows.map((a) => (
        <li
          key={a.id}
          data-slot="archived-row"
          className="flex items-baseline justify-between gap-(--space-3) border-0 border-b border-dotted border-line py-(--space-1_5) last:border-b-0"
        >
          <span className="truncate text-row text-fg2">
            {a.place ?? a.type}
            {a.place !== null && <span className="text-fg3"> · {a.type}</span>}
          </span>
          <span className="font-(family-name:--family-mono) text-kick whitespace-nowrap text-fg3">
            Last seen {a.lastSeen}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * **The pins taken down** (Bo45): a group of its own under the lake's reports, collapsed, its count a
 * floor when the read stopped short. Each row says what and where, who reported it, how it came down
 * (a moderator's decision, with its reason; or its author's withdrawal, with its erasure), and that
 * it is not on the map; *Restore* where the server offers it. Drawn once the read holds rows, or
 * failed (its note outside the group, as the archived one's); nothing while it loads or holds none.
 */
function TakenDownGroup({
  rows,
  current,
  season,
  onRetry,
  onRestore,
}: {
  rows: Read<TakenDownRows>;
  current: boolean;
  season: Season;
  onRetry: (() => void) | undefined;
  onRestore: ((pinId: string) => Promise<boolean>) | undefined;
}) {
  // Per row: one Restore in flight never holds back another pin's.
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const listed = rows !== undefined && rows !== 'error' && rows.rows.length > 0;
  const group = useRef<HTMLDivElement | null>(null);
  // **A restored row leaves; focus doesn't fall to the page with it.** The pins as last drawn, and
  // the one whose Restore was pressed: once its row has gone and focus with it, the next row's
  // Restore takes focus, else the one before, else the group's head.
  const shown = useRef<readonly string[]>([]);
  const refocus = useRef<string | null>(null);
  const ids = listed ? rows.rows.map((r) => r.id) : [];
  useEffect(() => {
    const before = shown.current;
    shown.current = ids;
    const gone = refocus.current;
    if (gone === null || ids.includes(gone)) return;
    refocus.current = null;
    const active = document.activeElement;
    const root = group.current;
    const lost =
      active === null || active === document.body || (root !== null && active.contains(root));
    if (!lost || root === null) return;
    const at = before.indexOf(gone);
    const near = [...before.slice(at + 1), ...before.slice(0, Math.max(0, at)).reverse()];
    const target =
      near
        .map((id) =>
          root.querySelector<HTMLElement>(
            `[data-pin-id="${CSS.escape(id)}"] [data-slot="taken-down-restore"]`,
          ),
        )
        .find((el) => el !== null) ??
      root.querySelector<HTMLElement>('[data-slot="taken-down-restore"]') ??
      root.querySelector<HTMLElement>('[data-slot="collapsible-trigger"]') ??
      // The last pin restored: the group has gone, and focus stays where it was.
      root;
    target.focus();
  });
  return (
    <div ref={group} data-slot="taken-down" tabIndex={-1} className="flex flex-col outline-none">
      <TabRetryNote data-slot="taken-down-failed" onRetry={onRetry}>
        {rows === 'error' ? TAKEDOWN_WORDS.failed : null}
      </TabRetryNote>
      {listed && (
        <Collapsible>
          <CollapsibleTrigger count={TAKEDOWN_WORDS.count(rows.rows.length, rows.capped)}>
            {TAKEDOWN_WORDS.group(current, season)}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p
              data-slot="taken-down-note"
              className="m-0 py-(--space-1_5) text-assist leading-(--lead-list) text-fg3"
            >
              {TAKEDOWN_WORDS.offMap}
            </p>
            <ul aria-label="Pins taken down" className="m-0 flex list-none flex-col p-0">
              {rows.rows.map((r) => {
                const what = r.place === null ? r.type : `${r.type}, ${r.place}`;
                return (
                  <li
                    key={r.id}
                    data-pin-id={r.id}
                    data-slot="taken-down-row"
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-(--space-3) border-0 border-b border-dotted border-line py-(--space-1_5) last:border-b-0"
                  >
                    <span className="flex min-w-0 flex-col gap-px">
                      {/* The kicker a report on the lake wears, in the quiet ink, its state the
                          one fact that matters here: it is not on the map. */}
                      <span
                        data-slot="taken-down-kicker"
                        className="text-kick leading-(--lead-snug) font-semibold tracking-kick text-fg3 uppercase"
                      >
                        {r.type} · <span data-slot="taken-down-tag">{TAKEDOWN_WORDS.notOnMap}</span>
                      </span>
                      <span className="truncate text-row leading-(--lead-snug) text-fg2">
                        {r.place ?? r.type}
                      </span>
                      <span className="text-assist leading-(--lead-snug) text-fg3">
                        {r.reported}
                      </span>
                      <span
                        data-slot="taken-down-how"
                        className="text-assist leading-(--lead-snug) text-fg2"
                      >
                        {r.down}
                        {r.reason !== null && <span className="text-fg3"> · {r.reason}</span>}
                      </span>
                      {r.note !== null && (
                        <span className="text-assist leading-(--lead-snug) text-fg3">{r.note}</span>
                      )}
                    </span>
                    {onRestore !== undefined && r.restorable && (
                      <Button
                        size="xs"
                        data-slot="taken-down-restore"
                        aria-label={TAKEDOWN_WORDS.restoreLabel(what)}
                        loading={busy.has(r.id)}
                        onClick={() => {
                          if (busy.has(r.id)) return;
                          setBusy((b) => new Set(b).add(r.id));
                          refocus.current = r.id;
                          // Refused: said in its toast; landed: the read moves the row on its own.
                          void onRestore(r.id)
                            .catch(() => false)
                            .then((landed) => {
                              // Refused: the row stays, and its button keeps focus.
                              if (!landed && refocus.current === r.id) refocus.current = null;
                            })
                            .finally(() =>
                              setBusy((b) => {
                                const next = new Set(b);
                                next.delete(r.id);
                                return next;
                              }),
                            );
                        }}
                      >
                        {TAKEDOWN_WORDS.restore}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
            {rows.capped && (
              <p
                data-slot="taken-down-capped"
                className="m-0 pt-(--space-1_5) text-assist leading-(--lead-list) text-fg3"
              >
                {TAKEDOWN_WORDS.capped(rows.rows.length, current)}
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

function FeatureList(props: Parameters<typeof FeatureListBody>[0]) {
  return (
    <>
      <TabRetryNote data-slot="features-failed" onRetry={props.onRetry}>
        {props.features === 'error' ? 'The known features couldn’t be read' : null}
      </TabRetryNote>
      <FeatureListBody {...props} />
    </>
  );
}

function FeatureListBody({
  features,
  lit,
  onLitChange,
  litOf,
  cleared,
  demote,
  edit,
  onAsk,
}: {
  features: Read<readonly FeatureRowWithGlyph[]>;
  onRetry: (() => void) | undefined;
  lit: string | null;
  onLitChange: (lit: string | null) => void;
  /** A feature's lit address, in the winter on screen. */
  litOf: (id: string) => string;
  /** What the lit address becomes when the lit feature is pressed again. */
  cleared: string | null;
  demote: HazardsTabViewProps['onDemote'];
  edit: HazardsTabViewProps['onEditShape'];
  onAsk: (f: FeatureRowWithGlyph) => void;
}) {
  if (features === undefined) return <LoadingSection lines={2} />;
  if (features === 'error') return null;
  if (features.length === 0) return null;
  return (
    <ul aria-label="Known features" className="m-0 flex list-none flex-col p-0">
      {features.map((f) => {
        const id = litOf(f.id);
        return (
          <li
            key={f.id}
            data-slot="feature-row"
            data-lit={lit === id ? '' : undefined}
            className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-start gap-x-(--space-3) border-0 border-b border-dotted border-line py-(--space-2) last:border-b-0"
          >
            <button
              type="button"
              aria-label={`Show ${f.type} on the map`}
              aria-pressed={lit === id}
              onClick={() => onLitChange(lit === id ? cleared : id)}
              className="cursor-pointer border-0 bg-transparent p-0 outline-none focus-visible:shadow-focus"
            >
              <Glyph glyph={f.glyph} />
            </button>
            <span className="flex min-w-0 flex-col gap-(--space-1)">
              <span className="text-kick leading-none font-semibold tracking-kick text-bad uppercase">
                {f.type}
              </span>
              <span className="truncate text-body leading-(--lead-snug) text-fg1">
                {f.place ?? f.type}
              </span>
              <span className="text-assist leading-(--lead-snug) text-fg3">{f.sub}</span>
            </span>
            <span className="flex flex-col items-stretch gap-(--space-1_5)">
              {edit !== undefined && (
                <Button size="xs" onClick={() => edit(f.id)}>
                  Edit shape
                </Button>
              )}
              {demote !== undefined && (
                <Button size="xs" onClick={() => onAsk(f)}>
                  Demote
                </Button>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** The feature's own shape as square cells, brightest deepest inside (`featureGlyph`). */
function Glyph({ glyph }: { glyph: FeatureRowWithGlyph['glyph'] }) {
  if (glyph === null) return <span className="block size-9" />;
  const S = 36;
  const px = Math.floor(S / Math.max(glyph.cols, glyph.rows));
  const ox = (S - glyph.cols * px) / 2;
  const oy = (S - glyph.rows * px) / 2;
  const gap = Math.max(1, Math.round(px * 0.18));
  return (
    <svg
      data-slot="feature-glyph"
      aria-hidden="true"
      viewBox={`0 0 ${S} ${S}`}
      className="block size-9"
    >
      {glyph.cells.map((c) => (
        <rect
          key={`${c.col}.${c.row}`}
          x={ox + c.col * px + gap / 2}
          y={oy + c.row * px + gap / 2}
          width={px - gap}
          height={px - gap}
          className="fill-bad"
          fillOpacity={c.level}
        />
      ))}
    </svg>
  );
}

function DemoteDialog({
  feature,
  onClose,
  onDemote,
}: {
  feature: FeatureRowWithGlyph | null;
  onClose: () => void;
  onDemote: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // This opening (one feature asked about): a demote's answer closes only the opening that sent it.
  const opening = useRef(0);
  const openFor = useRef<string | null>(null);
  if ((feature?.id ?? null) !== openFor.current) {
    openFor.current = feature?.id ?? null;
    opening.current++;
  }
  return (
    <AlertDialog
      open={feature !== null}
      onOpenChange={(open) => {
        if (!open && !busy) {
          setReason('');
          onClose();
        }
      }}
    >
      <AlertDialogContent data-slot="demote-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Demote this known feature?</AlertDialogTitle>
          <AlertDialogDescription>
            {feature?.type}
            {feature?.place != null ? `, ${feature.place}` : ''}. It stops drawing on the map every
            winter; the sightings behind it stay. It can be added again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          {/* A sent reason is held while its one-shot write is out: the demotion can't be sent
              again, so words typed then could never be recorded — the field takes none. */}
          <AlertDialogReason
            value={reason}
            // The demotion's reason is its audit row's (D261).
            maxLength={AUDIT_REASON_MAX}
            readOnly={busy}
            onChange={(e) => setReason(e.target.value)}
          />
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            destructive
            waiting={reason.trim().length === 0 || busy}
            onClick={() => {
              setBusy(true);
              const mine = opening.current;
              // Refused: said in its toast, and the dialog stays open over the reason.
              void onDemote(reason.trim())
                .then((landed) => {
                  if (!landed || opening.current !== mine) return;
                  setReason('');
                  onClose();
                })
                .catch(() => {})
                .finally(() => setBusy(false));
            }}
          >
            Demote
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** *Unmerge*'s reason dialog (GR47): one merged report back on the lake as its own. */
function UnmergeDialog({
  pin,
  onClose,
  onUnmerge,
}: {
  pin: FoldedRow | null;
  onClose: () => void;
  onUnmerge: (reason: string) => Promise<boolean>;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  // This opening (one report asked about): an unmerge's answer closes only the opening that sent it.
  const opening = useRef(0);
  const openFor = useRef<string | null>(null);
  if ((pin?.id ?? null) !== openFor.current) {
    openFor.current = pin?.id ?? null;
    opening.current++;
  }
  return (
    <AlertDialog
      open={pin !== null}
      onOpenChange={(open) => {
        if (!open && !busy) {
          setReason('');
          onClose();
        }
      }}
    >
      <AlertDialogContent data-slot="unmerge-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{FOLD_WORDS.dialogTitle}</AlertDialogTitle>
          <AlertDialogDescription>
            {pin?.pin}. {FOLD_WORDS.dialogBody}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogReason
            value={reason}
            // The unmerge's reason is its audit row's (D261).
            maxLength={AUDIT_REASON_MAX}
            readOnly={busy}
            onChange={(e) => setReason(e.target.value)}
          />
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            waiting={reason.trim().length === 0 || busy}
            onClick={() => {
              setBusy(true);
              const mine = opening.current;
              // Refused: said in its toast, and the dialog stays open over the reason.
              void onUnmerge(reason.trim())
                .then((landed) => {
                  if (!landed || opening.current !== mine) return;
                  setReason('');
                  onClose();
                })
                .catch(() => {})
                .finally(() => setBusy(false));
            }}
          >
            {FOLD_WORDS.unmerge}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
