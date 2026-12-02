import type { FamilyCronGroupView, FamilyPageSpec } from './familyModel';

/**
 * **The cron-family page scaffold** (B01-8g, D375), as the seams land it: the props each piece takes.
 * W-A builds them (with stories in both modes and tests); W-B mounts them for Retention. Until then
 * each renders nothing, and no route links here (`HEALTH_FAMILY_PAGE.retention` stays `mocked`).
 *
 * - {@link FamilyPage} — the page: head (title, kicker, the family's needs-a-hand and retrying counts),
 *   the spec's `band`, the list pane, the detail, the status bar's lamp (the frame's).
 * - {@link FamilyCronList} — the list pane on the kit's `MiddleList`: the spec's groups as sections,
 *   each row its state square (core's tone), title, schedule and sub-line, a week of bars, and the
 *   right column's age or word. Ordered as the board's groups, never re-sorted by state (the state is
 *   the square's job); a red or amber row is still findable by Health's *Needs a look*.
 * - {@link FamilyCronDetail} — the detail: head (title, schedule with a fixed-time cron's next run in
 *   the viewer's clock, the verdict's badge), the scaffold's stats (*Last run*, *Last clean run*,
 *   *Last 30 days*) then the spec's, the spec's sections, the runs (`CronRunsPane`, filters *All ·
 *   Did something · Failed*), and the action bar (the spec's `FamilyAction`: Retention's dashed *Runs
 *   on schedule only* pill with its reason as a tooltip).
 *
 * Kit candidates W-A proposes, never adds (§12.3): the week of bars (`WeekBars`), the schedule-only
 * pill (`ScheduleOnlyPill`).
 */

export type FamilyPageProps<Job extends string = string> = {
  spec: FamilyPageSpec<Job>;
  /** The selected cron (the URL's `?job=`), or the most urgent when absent. */
  selected: Job | null;
  onSelect: (job: Job) => void;
  now: number;
  timeZone?: string;
};

export function FamilyPage<Job extends string>(_props: FamilyPageProps<Job>) {
  return null;
}

export type FamilyCronListProps = {
  label: string;
  groups: readonly FamilyCronGroupView[];
  selected: string | null;
  onOpen: (job: string) => void;
  className?: string;
};

export function FamilyCronList(_props: FamilyCronListProps) {
  return null;
}

export type FamilyCronDetailProps<Job extends string = string> = {
  spec: FamilyPageSpec<Job>;
  job: Job;
  now: number;
  timeZone?: string;
  className?: string;
};

export function FamilyCronDetail<Job extends string>(_props: FamilyCronDetailProps<Job>) {
  return null;
}
