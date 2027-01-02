import { expectedQuietMs } from '@skating/core';
import type { ReactElement } from 'react';

import { Tag } from '@/components/kit/badge';
import { Lanes } from '@/components/kit/lanes';
import type { FamilyLaneTail } from './family/familyModel';
import type { HealthLaneTail } from './frame/healthFrame';
import type { LedgerLaneTail } from './frame/ledgerFrame';
import { type ImageryLaneTail, worstCron } from './imagery/imageryModel';
import { CONVEX_TAG, IMAGERY, imageryTailWords } from './imagery/imageryWords';
import { foldLaneHealth, healthLaneWords } from './laneHealth';
import type { AerialLaneTailView, LaneTailView } from './machineryTypes';
import { type WeatherLaneTail, weatherTailState } from './weather/weatherModel';
import { SEASON_NOT_OPEN_TAIL, WEATHER } from './weather/weatherWords';
import {
  ANALYTICS_LANE,
  CORPUS,
  ENRICHMENT,
  GEOMETRY_LANE,
  HEALTH_LANE,
  LAKE_CAMS_LANE,
  LANES_LABEL,
  LEDGER_LANE,
  LISTS_LANE,
  LOCAL_TAG,
  laneTailWords,
  MACHINERY_GROUP,
  NOTIFICATIONS_LANE,
  PEOPLE_LANE,
  PIPELINES_GROUP,
  PRIVACY_LANE,
  RETENTION_LANE,
  ROLLOVERS_LANE,
  STATE_WORDS,
  SUMMER_AERIAL,
} from './words/machineryWords';

/**
 * **Machinery's sidebar** (board 6.0's lanes), on the kit's `Lanes` as Corpus's is: two groups,
 * *Machinery* (B01-8e-2: **Health**, its tail the needs-a-hand count in red — the rail badge's
 * number — else the retrying count in amber, else a quiet *ok*, from the console's one summary
 * read) and *Pipelines*, and in them only the pages that are built (ruling 6):
 *
 * - **Corpus**, with its *Local* tag (it runs on the operator's machine, not on Convex) and its
 *   tail, the newest run's word: *stalled* or *failed* in red, *late*, *waiting* or *no heartbeat*
 *   in amber, *running* lit, else *ok* and how long ago.
 * - **Enrichment** (B01-8d-2), *Local* too (its loaders run on the operator's machine): its newest
 *   listed run's word, as Corpus's.
 * - **Summer aerial** (B05-3), *Local* (a build is orchestrated from the laptop), beside Imagery:
 *   its newest build's word, judged whole as its page judges it, so a late or stalled build stage reads as a
 *   corpus run's does.
 * - **Imagery** (B01-8b-2), *Convex*: *not started* (amber once the line has crossed: a start waits
 *   on a person), *paused* amber, *ended*; while it runs, the worst of its three crons by the one
 *   state rule (core's `healthState`, D356) at the clock, *not recorded yet* for a cron with no tick
 *   (Ma28), else *ok* and the newest tick's age.
 * - **Weather** (B01-8c-2), *Convex*: the worst of its seven crons by the same rule at the clock (a
 *   chain gone quiet reads *late*, one that stopped *stalled*; parked work *parked*, from the
 *   server's `health`, which counted it), *not recorded yet* for a cron with no tick, else *ok* and
 *   the newest tick's age; *off season*, quiet, while the archive's gate is shut (unless a cron is
 *   red or amber).
 *
 * - **Notifications** (B01-8g-2), *Convex*: the flush, the retry and the prompt sweep — the worst
 *   of the three crons' verdicts by the same rule, from the same summary, as Retention's.
 * - **Rollovers** (B01-8h-2), *Convex*: the standing and recurrence checks — the worst of the two
 *   crons' verdicts by the same rule, from the same summary (D356's word and age, never *Early Jul*).
 * - **Analytics** (B01-8h-1), *Convex*: the rollup, the two sweeps and the two prunes — the worst of
 *   the five crons' verdicts by the same rule, from the same summary.
 * - **Retention** (B01-8g-1), *Convex*: a cron family on the scaffold — the worst of its thirteen
 *   crons' verdicts by the one rule at the clock, from the console's one Health summary (no read of
 *   its own), else *ok* and the newest tick's age.
 * - **Privacy**, **Lists**, **People**, **Geometry** (B01-8i), *Convex*: the four last families on
 *   the scaffold, each tail as Retention's.
 *
 * - **Lake cams**, *Convex*, after Weather: a page of cameras, its tail its two crons' as Retention's.
 *
 * - **Cost ledger** (B01-8f-2), in the *Machinery* group under Health: its tail the season's dollars
 *   so far from the tab's one `ledger.totals` read (`frame/ledgerFrame`'s words), quiet; nothing
 *   while that read isn't held, and no dollar for anyone without `machinery.read` (the mode isn't
 *   drawn for them at all).
 *
 * A tail no read gives is absent, never a guess. No other pipeline until each page lands; no
 * tooltips (this is navigation).
 *
 * Routing is the caller's: `link` returns the router's link for a lane.
 */

/** The *Machinery* group's lanes: Health (B01-8e-2), then the Cost ledger (B01-8f-2). */
export const MACHINERY_GROUP_LANES = [
  { id: 'health', label: HEALTH_LANE },
  { id: 'ledger', label: LEDGER_LANE },
] as const;

/** The pipelines built so far, in the sidebar's order. */
export const MACHINERY_LANES = [
  { id: 'corpus', label: CORPUS, where: LOCAL_TAG },
  { id: 'enrichment', label: ENRICHMENT, where: LOCAL_TAG },
  { id: 'imagery', label: IMAGERY, where: CONVEX_TAG },
  // Summer aerial (B05-3, D365): a build orchestrated from the laptop, so Local; beside Imagery.
  { id: 'aerial', label: SUMMER_AERIAL, where: LOCAL_TAG },
  { id: 'weather', label: WEATHER, where: CONVEX_TAG },
  { id: 'lakeCams', label: LAKE_CAMS_LANE, where: CONVEX_TAG },
  // The cron families (B01-8g, D375), after the pipelines, in Health's family order:
  // Notifications (B01-8g-2, its own page), Rollovers (B01-8h-2, its own page), Analytics
  // (B01-8h-1, its own list on the scaffold's pieces), Retention (B01-8g-1, on the scaffold).
  { id: 'notifications', label: NOTIFICATIONS_LANE, where: CONVEX_TAG },
  { id: 'rollovers', label: ROLLOVERS_LANE, where: CONVEX_TAG },
  { id: 'analytics', label: ANALYTICS_LANE, where: CONVEX_TAG },
  { id: 'retention', label: RETENTION_LANE, where: CONVEX_TAG },
  // The four last families (B01-8i), on the scaffold, after Retention in Health's family order.
  { id: 'privacy', label: PRIVACY_LANE, where: CONVEX_TAG },
  { id: 'lists', label: LISTS_LANE, where: CONVEX_TAG },
  { id: 'people', label: PEOPLE_LANE, where: CONVEX_TAG },
  { id: 'geometry', label: GEOMETRY_LANE, where: CONVEX_TAG },
] as const;
export type MachineryLaneId =
  | (typeof MACHINERY_GROUP_LANES)[number]['id']
  | (typeof MACHINERY_LANES)[number]['id'];

/** The lanes that are a cron family's page, by family (their tails from Health's summary). */
export const MACHINERY_FAMILY_LANES = [
  'notifications',
  'rollovers',
  'analytics',
  'retention',
  'privacy',
  'lists',
  'people',
  'geometry',
  'lakeCams',
] as const satisfies readonly MachineryLaneId[];
export type MachineryFamilyLaneId = (typeof MACHINERY_FAMILY_LANES)[number];

/** A family's lane, when it has one (a scaffold page lands with its lane, D375); else Health's. */
export function laneOfFamily(family: string): MachineryLaneId {
  return (MACHINERY_FAMILY_LANES as readonly string[]).includes(family)
    ? (family as MachineryFamilyLaneId)
    : 'health';
}

export type MachineryLanesProps = {
  /**
   * Each lane's tail: the pipelines' as `machineryRuns.lanes` answers, Health's from the console's
   * summary; absent while it loads or failed.
   */
  tails: Readonly<{
    /** The summary's callout counts (`frame/healthFrame`'s `healthLaneTail`). */
    health?: HealthLaneTail;
    /** The season's dollars, as words (`frame/ledgerFrame`'s `ledgerLaneTail`). */
    ledger?: LedgerLaneTail;
    corpus?: LaneTailView;
    enrichment?: LaneTailView;
    /** The newest summer aerial build's lead row's (`machineryRuns.lanes`' `aerial`), as Enrichment's. */
    aerial?: AerialLaneTailView;
    imagery?: ImageryLaneTail;
    weather?: WeatherLaneTail;
    /** A family's worst verdict from the console's one summary (`familyLaneTailOf`). */
    notifications?: FamilyLaneTail;
    rollovers?: FamilyLaneTail;
    analytics?: FamilyLaneTail;
    retention?: FamilyLaneTail;
    privacy?: FamilyLaneTail;
    lists?: FamilyLaneTail;
    people?: FamilyLaneTail;
    geometry?: FamilyLaneTail;
    lakeCams?: FamilyLaneTail;
  }>;
  selected: MachineryLaneId;
  /** The tails' clock (an *ok* lane says how long ago). */
  now: number;
  /**
   * When the Imagery and Weather tails' crons are judged late or stalled, where it isn't `now`: a
   * held answer resting on its pace is judged as of when it arrived, since its ticks can't move until
   * the next answer (`MachinerySidebarProvider`). Ages still read `now`.
   */
  judgeAt?: Readonly<{ imagery?: number; weather?: number }>;
  /** The router's link for a lane. */
  link?: (id: MachineryLaneId) => ReactElement;
  onSelect?: (id: MachineryLaneId) => void;
};

export function MachineryLanes({
  tails,
  selected,
  now,
  judgeAt,
  link,
  onSelect,
}: MachineryLanesProps) {
  return (
    <Lanes
      label={LANES_LABEL}
      selected={selected}
      {...(onSelect !== undefined && {
        onSelect: (id: string) => onSelect(id as MachineryLaneId),
      })}
      {...(link !== undefined && { link: (lane) => link(lane.id as MachineryLaneId) })}
      groups={[
        {
          label: MACHINERY_GROUP,
          // Health's tail: the needs-a-hand count in red (the rail badge's figure), else the
          // retrying count in amber, else a quiet *ok*; nothing while the summary isn't read.
          lanes: MACHINERY_GROUP_LANES.map((l) => {
            const words =
              l.id === 'ledger'
                ? (tails.ledger ?? null)
                : tails.health === undefined
                  ? null
                  : healthLaneWords(tails.health);
            return {
              id: l.id,
              label: l.label,
              ...(words !== null && { count: words.word, countTone: words.tone }),
            };
          }),
        },
        {
          label: PIPELINES_GROUP,
          lanes: MACHINERY_LANES.map((l) => {
            const words = tailWords(l.id, tails, now, judgeAt);
            return {
              id: l.id,
              label: l.label,
              tail: <Tag>{l.where}</Tag>,
              ...(words !== null && { count: words.word, countTone: words.tone }),
            };
          }),
        },
      ]}
    />
  );
}

/** A pipeline lane's tail words at `now`, or `null` when no read gave it one. */
function tailWords(
  id: (typeof MACHINERY_LANES)[number]['id'],
  tails: MachineryLanesProps['tails'],
  now: number,
  judgeAt: MachineryLanesProps['judgeAt'] = {},
): { word: string; tone: 'default' | 'lit' | 'warn' | 'bad' } | null {
  if (id === 'corpus' || id === 'enrichment' || id === 'aerial') {
    const tail = tails[id];
    if (tail === undefined) return null;
    // A run of a kind held to no pace (elevation, wind) is open, never lit as on time.
    const kind = tail.livenessInputs?.self.kind;
    if (tail.state === 'running' && kind !== undefined && expectedQuietMs(kind) === null) {
      return { word: STATE_WORDS.unpaced, tone: 'default' };
    }
    return laneTailWords(tail.state, tail.at, now);
  }
  if ((MACHINERY_FAMILY_LANES as readonly string[]).includes(id)) {
    const tail = tails[id as MachineryFamilyLaneId];
    return tail === undefined ? null : imageryTailWords(tail, now);
  }
  if (id === 'weather') {
    const weather = tails.weather;
    if (weather === undefined) return null;
    const worst = weatherTailState(weather, judgeAt.weather ?? now);
    return worst.state === 'seasonShut'
      ? { word: SEASON_NOT_OPEN_TAIL, tone: 'default' }
      : imageryTailWords({ state: worst.state, at: worst.at }, now);
  }
  const tail = tails.imagery;
  if (tail === undefined) return null;
  return tail.state === 'running'
    ? imageryTailWords(
        foldLaneHealth(worstCron(tail.crons, judgeAt.imagery ?? now), tail.health),
        now,
      )
    : imageryTailWords(tail, now);
}
