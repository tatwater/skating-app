import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { HAZARD_TYPE_LABELS, type HazardType, type Season, seasonOf } from '@skating/core';
import { useNavigate } from '@tanstack/react-router';
import { useMutation } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  isFailed,
  type Loadable,
  type ReadState,
  read,
  readState,
  useConsoleReadSet,
} from '@/components/admin/reads/consoleReads';
import { ReadNote } from '@/components/admin/reads/ReadNote';
import { useFailureToast } from '@/components/admin/reads/useFailureToast';
import { useMinuteNow } from '@/components/admin/shell/presence';
import { useUndo } from '@/components/admin/shell/undo';
import { useRole } from '@/lib/useRole';
import { viewerZone } from '@/lib/viewerZone';
import { firstName, statusDate } from '../../frame/bodyModel';
import { sendFor, useBodyHold } from '../../frame/currentBody';
import type { BodyTabProps, BodyTabRegistration } from '../../frame/tabRegistry';
import { LoadingSection, TabBody } from '../tabParts';
import { featureGlyphOf } from './featureGlyph';
import {
  type FeatureRowWithGlyph,
  type FoldedReports,
  HazardsTabView,
  type PatternsWaiting,
  type Read,
} from './HazardsTabView';
import {
  featureLit,
  type HazardsMapData,
  hazardsMapScene,
  litHazardOf,
  seasonOfLit,
  winterLit,
} from './hazardsMap';
import {
  archivedRows,
  type DailyHazards,
  dailyClock,
  type FeatureInput,
  featureRows,
  hazardRows,
  takenDownRows,
  type Winters,
  wintersFrom,
} from './hazardsModel';
import { FOLD_WORDS, TAKEDOWN_WORDS } from './hazardsWords';
import { type FeatureToolRow, useFeatureTask } from './useFeatureTask';

/** `hazards.foldedInto`'s answer: the lit hazard's merged reports (GR47). */
type FoldedAnswer = FunctionReturnType<typeof api.hazards.foldedInto>;
/** What a feature's or a report's decision answers: its audit row and the undo offer. */
type DecisionAnswer = { actionId: string; undoable: boolean; undoNeedsReason?: boolean };

/**
 * Body › Hazards, wired:
 *
 * - **the season's hazards** (`hazards.listForBody`, the map layer's own read, so the list and the
 *   map can't disagree — stale ones included, annotated, never filtered) and the archived ones (the
 *   same read with `includeArchived`);
 * - **the winters, a day at a time** (`bodyConsole.dailyHazards`): the season on screen, and last
 *   winter beside an empty current one. Each day's known count, and the archived hazards that may
 *   have been on the lake — said as *at least*, never as a smaller count or as clear — with the
 *   watch's opening day. A hazard whose end isn't recorded is one mark on the day it was first
 *   reported, and one whose end is recorded is bars for its days on the lake — both from the read's
 *   own `hazards`. The window is the season (1 July on), through the whole of today, counted in
 *   the viewer's own days (the read is asked in their zone);
 * - **the known features** (`bodyFeatures.listForBody`) and the recurrence patterns still waiting
 *   (`recurrence.listForBodyAdmin`, `body.read`);
 * - **the pins taken down** that winter (`hazardTakedowns.listForBody`, `content.read`, Bo45): hidden
 *   or removed by a moderator, or withdrawn by their author — drawn apart from the lake's reports,
 *   never counted among them, each with *Restore* where the server offers it (the record sheet's own
 *   write, `moderation.setModerationStatus` to `visible`, `content.moderate`; this winter only), its
 *   receipt's Undo the takedown again.
 *
 * Demote writes `bodyFeatures.demote` (`corpus.preIce`) with its reason, announced to the shell's
 * Undo on the write's own row. The lit hazard's merged reports (`hazards.foldedInto`, read only while
 * one is lit, B01-7d GR47) draw under its row, each with *Unmerge* this winter (`hazards.unmerge`,
 * `corpus.preIce`, a reason asked), its receipt's Undo the re-merge. The Promotion section's counts
 * say where the lake's patterns wait (GR49) and *Recurrence* opens that lane on this lake. *Add a feature* and *Edit shape* open the feature task on
 * the console map (`useFeatureTask`, B01-6b): a feature drawn as an outline, a point with a radius
 * or a line with a band, saved by `bodyFeatures.create` or `updateShape` (`corpus.preIce`). A hazard
 * is never marked here: hazards come from the skater apps alone (D299).
 *
 * Every read is keyed on its values and comes back as a value, a wait or a failure, which the view
 * draws in its own place with *Try again*; the tab opens on the current winter, empty or not, and
 * a past one only by choosing it (the lit address carries the choice, so the map follows).
 */
export function HazardsTab(props: BodyTabProps) {
  return <HazardsReads {...props} />;
}

function HazardsReads({ bodyId: id, lit: framed = null, onLitChange }: BodyTabProps) {
  const waterBodyId = id as Id<'waterBodies'>;
  // The reads hold their arguments for the day; ages read the minute, so none looks a day fresher.
  const now = useQuarterClock();
  // Since anyone last looked, to the minute: an age lags by a minute at most, never by an hour.
  const ageNow = useMinuteNow();
  const current = seasonOf(now);
  // The strips count the viewer's own days: the read is asked in their zone.
  const timeZone = viewerZone();
  // The lit address is the frame's when it has one (the URL keeps it), else the tab's own.
  const [own, setOwn] = useState<string | null>(null);
  const lit = onLitChange === undefined ? own : framed;
  const setLit = onLitChange ?? setOwn;
  // The winter on screen is the lit address's: the current one unless a past one was chosen.
  const season: Season = seasonOfLit(lit, current);
  const setSeason = (next: Season) => setLit(winterLit(next, current));
  const litHazard = litHazardOf(lit);
  const { can } = useRole();
  const {
    reads: got,
    retry,
    pending,
  } = useConsoleReadSet({
    body: read(api.waterBodies.get, { waterBodyId }),
    hazards: read(api.hazards.listForBody, { waterBodyId, season }),
    withArchived: read(api.hazards.listForBody, { waterBodyId, season, includeArchived: true }),
    features: read(api.bodyFeatures.listForBody, { waterBodyId }),
    // Where the lake's patterns wait (GR49): in this season's pass and for next July's.
    waiting: can('body.read') ? read(api.recurrence.waitingCountForBody, { waterBodyId }) : null,
    // The pins taken down this winter (Bo45): hidden content, for staff who read it in full.
    takenDown: can('content.read')
      ? read(api.hazardTakedowns.listForBody, { waterBodyId, season })
      : null,
    // The lit hazard's merged reports (GR47): read only while one is lit.
    folded:
      can('body.read') && litHazard !== null
        ? read(api.hazards.foldedInto, { hazardId: litHazard as Id<'hazards'> })
        : null,
    daily: read(api.bodyConsole.dailyHazards, {
      waterBodyId,
      season,
      now: dailyClock(season, now, timeZone),
      timeZone,
    }),
    // Last winter's record sits beside the current one; a past winter is drawn alone.
    lastWinter:
      season === current
        ? read(api.bodyConsole.dailyHazards, {
            waterBodyId,
            season: season - 1,
            now: dailyClock(season - 1, now, timeZone),
            timeZone,
          })
        : null,
  });
  const demote = useMutation(api.bodyFeatures.demote);
  const unmerge = useMutation(api.hazards.unmerge);
  const setStatus = useMutation(api.moderation.setModerationStatus);
  const { announce } = useUndo();
  const hold = useBodyHold();
  const navigate = useNavigate();

  const features = got.features;
  // The feature task (B01-6b): drawn on the console map, saved from the task block.
  const featureTask = useFeatureTask({
    bodyId: id,
    rows: Array.isArray(features) ? (features as readonly FeatureToolRow[]) : undefined,
    onSaved: (featureId) => setLit(featureLit(featureId)),
  });
  const featureView = useMemo(() => readOf(features, (f) => withGlyphs(f)), [features]);
  const { hazards, withArchived, waiting, folded, takenDown } = got;
  // A failed read is a toast too (D268), with its words in place, as Corpus's Hazard merges says one.
  useFailureToast(
    isFailed(takenDown) ? takenDown : null,
    TAKEDOWN_WORDS.failed,
    `hazards-taken-down:${id}:${season}`,
  );
  // The day-by-day reads take the day's start: a new day is a new read, which keeps the winter it had
  // until its fresh answer lands rather than going back to a skeleton once an hour.
  // Held for its zone too: an answer counted on another zone's days is never drawn on this one's.
  const heldDaily = useHeldThroughClock(got.daily, `daily:${id}:${season}:${timeZone}`, now);
  const daily = heldDaily.value;
  const lastWinter = useHeldThroughClock(
    got.lastWinter,
    `daily:${id}:${season - 1}:${timeZone}`,
    now,
  ).value;
  // Last winter is drawn only beside an empty current one (the view's rule): over a list it is
  // neither waited on nor a failure of the strip that is drawn.
  const beside = season === current && !(Array.isArray(hazards) && hazards.length > 0);
  // Drawn against the clock the winter on screen was read for: a held answer read before the day
  // turned has no entry for the new day, which this clock would draw as *No hazard reports*.
  const drawnAt = heldDaily.at;
  const winters = useMemo(
    (): Read<Winters> => wintersOf(daily, beside ? lastWinter : null, drawnAt, timeZone),
    [daily, lastWinter, beside, drawnAt, timeZone],
  );

  const body = got.body;
  if (body === undefined) {
    return (
      <TabBody aria-busy="true">
        {/* The tab's note, mounted from the first state, so a failure's words are announced. */}
        <ReadNote reads={[body]}>This body couldn’t be read</ReadNote>
        <LoadingSection lines={3} />
        <LoadingSection lines={2} />
      </TabBody>
    );
  }
  if (isFailed(body)) {
    return (
      <TabBody>
        <ReadNote reads={[body]}>This body couldn’t be read</ReadNote>
      </TabBody>
    );
  }
  if (body === null || !body.available) return null;
  const name = body.body.name ?? 'this body';
  const featureTools = can('corpus.preIce');
  const opened = isFailed(daily) || daily === undefined ? null : daily.watchOpensOn;
  return (
    <HazardsTabView
      season={season}
      currentSeason={current}
      onSeasonChange={setSeason}
      bodyName={name.replace(/ (Lake|Pond|Reservoir)$/, '')}
      watchOpenedAt={season === current ? opened : null}
      hazards={readOf(hazards, (h) => hazardRows(h, ageNow))}
      archived={readOf(withArchived, archivedRows)}
      features={featureView}
      winters={winters}
      patternsWaiting={can('body.read') ? patternsWaitingOf(readState(waiting)) : null}
      folded={litHazard === null ? null : foldedOf(folded as Loadable<FoldedAnswer> | undefined)}
      takenDown={
        takenDown === null
          ? null
          : readOf(takenDown, (page) => takenDownRows(page, ageNow, timeZone))
      }
      {...(can('content.moderate')
        ? {
            onRestore: (pinId: string) => {
              let answer: DecisionAnswer | null = null;
              return sendFor(hold, {
                body: waterBodyId,
                write: async () => {
                  // A give-back: no reason asked (the record sheet's Restore, D226).
                  answer = await setStatus({
                    targetType: 'hazard',
                    targetId: pinId,
                    status: 'visible',
                  });
                  return answer;
                },
                receipt: (subject) =>
                  announce({
                    title: TAKEDOWN_WORDS.receipt,
                    target: { targetType: 'hazard', targetId: pinId },
                    subject,
                    ...undoOfAnswer(answer),
                  }),
                what: TAKEDOWN_WORDS.what,
              });
            },
          }
        : {})}
      onRetry={retry}
      retryPending={pending}
      // The lake's patterns in the Recurrence lane, found by its id (GR49).
      onOpenRecurrence={() =>
        void navigate({ to: '/admin/corpus', search: { lane: 'recurrence', q: id } as never })
      }
      task={featureTask.task}
      {...(featureTools
        ? {
            onAddFeature: featureTask.startNew,
            onEditShape: featureTask.redraw,
            onDemote: (featureId: string, reason: string) => {
              let answer: DecisionAnswer | null = null;
              return sendFor(hold, {
                body: waterBodyId,
                write: async () => {
                  answer = await demote({ bodyFeatureId: featureId as Id<'bodyFeatures'>, reason });
                  return answer;
                },
                receipt: (subject) =>
                  announce({
                    title: 'Known feature demoted',
                    target: { targetType: 'bodyFeature', targetId: featureId },
                    subject,
                    ...undoOfAnswer(answer),
                  }),
                what: 'The demotion',
              });
            },
            onUnmerge: (pinId: string, reason: string) => {
              let answer: DecisionAnswer | null = null;
              return sendFor(hold, {
                body: waterBodyId,
                write: async () => {
                  answer = await unmerge({ hazardId: pinId as Id<'hazards'>, reason });
                  return answer;
                },
                receipt: (subject) =>
                  announce({
                    title: FOLD_WORDS.receipt,
                    target: { targetType: 'hazard', targetId: pinId },
                    subject,
                    ...undoOfAnswer(answer),
                    action: 'unmerge_hazards',
                  }),
                what: FOLD_WORDS.what,
              });
            },
          }
        : {})}
      lit={lit}
      onLitChange={setLit}
    />
  );
}

/** A write's own row as the receipt's Undo takes it: no answer, the shell looks it up. */
function undoOfAnswer(
  answer: DecisionAnswer | null,
): { actionId: string; undoNeedsReason: boolean } | { undoable: false } | Record<string, never> {
  if (answer === null) return {};
  return answer.undoable
    ? { actionId: answer.actionId, undoNeedsReason: answer.undoNeedsReason === true }
    : { undoable: false };
}

/**
 * The lit hazard's merged reports as the view draws them (GR47): on its way, failed, or each report's
 * words — its kind, who reported it and when, how it was merged — in the console's zone.
 */
export function foldedOf(
  answer: Loadable<FoldedAnswer> | undefined,
  timeZone?: string,
): Read<FoldedReports> {
  if (answer === undefined) return undefined;
  if (isFailed(answer)) return 'error';
  const found = answer as FoldedAnswer;
  return {
    capped: found.capped,
    rows: found.pins.map((p) => ({
      id: p.hazard,
      pin: FOLD_WORDS.pin(
        HAZARD_TYPE_LABELS[p.type as HazardType],
        statusDate(p.reportedAt, timeZone),
        p.reportedBy === null ? null : firstName(p.reportedBy.displayName),
      ),
      merged:
        p.merge === null
          ? FOLD_WORDS.mergeNotRecorded
          : FOLD_WORDS.merged(
              statusDate(p.merge.at, timeZone),
              p.merge.by === null ? null : firstName(p.merge.by.displayName),
            ),
    })),
  };
}

/**
 * Where the lake's patterns wait, as the view draws them, each of the read's four answers as itself:
 * on its way, failed (the tab's note), settled with nothing (*Not recorded yet*) — and the counts,
 * whose zero is a value ("no patterns wait"), never folded into *not recorded*.
 */
export function patternsWaitingOf(
  state: ReadState<{ inPass: number; waiting: number; capped: boolean }>,
): Read<PatternsWaiting> {
  switch (state.kind) {
    case 'loading':
      return undefined;
    case 'failed':
      return 'error';
    case 'none':
      return 'none';
    case 'value':
      return state.value;
  }
}

/** A read as the view takes it: mapped when it landed, `'error'` when it failed. */
function readOf<T, U>(r: Loadable<T>, map: (value: T) => U): Read<U> {
  if (r === undefined) return undefined;
  if (isFailed(r)) return 'error';
  return map(r as T);
}

/**
 * The winters, once every strip's read has landed; a failure in either fails the block. Each read
 * carries its own first reports, so every strip — last winter's beside this one too — is marked.
 */
export function wintersOf(
  daily: Loadable<DailyHazards>,
  lastWinter: Loadable<DailyHazards> | null,
  now: number,
  timeZone?: string,
): Read<Winters> {
  if (isFailed(daily) || isFailed(lastWinter)) return 'error';
  if (daily === undefined || lastWinter === undefined) return undefined;
  const d = daily as DailyHazards;
  const reads = lastWinter === null ? [d] : [d, lastWinter as DailyHazards];
  return wintersFrom(reads, now, timeZone) ?? undefined;
}

/** Each feature's row with its glyph, by the map's own rule (`featureGlyphOf`). */
function withGlyphs(features: readonly FeatureInput[]): FeatureRowWithGlyph[] {
  const rows = featureRows(features);
  return rows.map((row, i) => ({ ...row, glyph: featureGlyphOf(features[i] as FeatureInput) }));
}

/**
 * The map's data: the hazards of the winter the lit address is in (the one the list shows) and the
 * features, kept until either read changes. A failed read draws nothing of its own on the map; the
 * tab says what failed.
 */
function useHazardsMapData(bodyId: string, lit: string | null): HazardsMapData | undefined {
  const waterBodyId = bodyId as Id<'waterBodies'>;
  const current = seasonOf(useQuarterClock());
  const season = seasonOfLit(lit, current);
  const { reads: got } = useConsoleReadSet({
    hazards: read(api.hazards.listForBody, { waterBodyId, season }),
    features: read(api.bodyFeatures.listForBody, { waterBodyId }),
  });
  const { hazards, features } = got;
  return useMemo(
    () =>
      hazards === undefined || features === undefined || isFailed(hazards) || isFailed(features)
        ? undefined
        : { hazards, features, season, current },
    [hazards, features, season, current],
  );
}

/** The Hazards tab's registration in the frame's registry. */
export const HAZARDS_TAB: BodyTabRegistration<HazardsMapData> = {
  Wiring: HazardsTab,
  map: { useData: useHazardsMapData, describe: hazardsMapScene },
};

/**
 * A read whose argument moves with the clock, held through the clock's turn: while the new read is
 * on its way, the last answer for the same `key` (the body and winter) stands, with `at`, the clock
 * it was read for — so it is drawn against that clock, never a later one it doesn't cover.
 * A failure is never held over (the next load after it is a load), and another key starts clean —
 * the held answer is cleared, not parked for a return to its key.
 */
function useHeldThroughClock<T>(
  value: Loadable<T>,
  key: string,
  clock: number,
): { value: Loadable<T>; at: number } {
  const held = useRef<{ key: string; value: T; at: number } | null>(null);
  // Held for its own key only: a new key (another body or winter) clears it — never parked for the
  // next visit, where it would stand in for a fresh read with an answer hours old.
  if (held.current !== null && held.current.key !== key) held.current = null;
  if (isFailed(value)) held.current = null;
  else if (value !== undefined) held.current = { key, value: value as T, at: clock };
  if (value === undefined && held.current !== null && held.current.key === key) {
    return { value: held.current.value, at: held.current.at };
  }
  return { value, at: clock };
}

/**
 * The reads' clock: on the quarter hour. The day-by-day reads key on the start of the viewer's day,
 * so they turn once a day; a quarter, not an hour, because every zone's midnight falls on a quarter
 * hour of UTC (India's, Nepal's and Newfoundland's on a half or three quarters), so the strip turns
 * to the new day within a minute of the viewer's midnight, wherever they are.
 */
function useQuarterClock(): number {
  const [now, setNow] = useState(() => onTheQuarter(Date.now()));
  useEffect(() => {
    const id = window.setInterval(() => setNow(onTheQuarter(Date.now())), 60_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

const QUARTER_MS = 15 * 60_000;
const onTheQuarter = (at: number) => Math.floor(at / QUARTER_MS) * QUARTER_MS;
