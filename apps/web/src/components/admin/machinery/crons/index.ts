/**
 * **The cron pieces** (B01-8b, B01-8c): a cron's card, its tick strip, its runs drawer and the same
 * runs in place, a chained run's progress and a run's failures by cause — what Imagery and Weather
 * mount, and Health reuses. Generic on purpose: nothing here names a pipeline; a page passes its own
 * words (labels, count columns and count labels, headlines, the foot's action).
 */

export { CronCard, type CronCardProps, cronSubLine, whenSlot } from './CronCard';
export {
  ChainProgress,
  type ChainProgressProps,
  CronCauseList,
  type CronCauseListProps,
} from './CronCauseList';
export { CronRunsDrawer, type CronRunsDrawerProps, defaultStripRange } from './CronRunsDrawer';
export { CronRunsPane, type CronRunsPaneProps } from './CronRunsPane';
export {
  type CronRunsColumn,
  type CronRunsFilterView,
  CronRunsPaneView,
  type CronRunsPaneViewProps,
  type CronRunsStatus,
  CronRunsView,
  type CronRunsViewProps,
} from './CronRunsView';
export { CronTickStrip, type CronTickStripProps } from './CronTickStrip';
export {
  type ChainProgress as ChainProgressValue,
  type ChainTone,
  causesTotal,
  chainProgressOf,
  isOpenChain,
} from './cronChain';
export {
  CRON_STATE_TONE,
  type CronCardState,
  type CronReading,
  type CronTone,
  cronCardState,
  cronLivenessAt,
  cronReading,
} from './cronModel';
export type {
  CronCauseName,
  CronCauseTallyView,
  CronJobView,
  CronRunRow,
  CronRunView,
  CronTickView,
  RunChainView,
  WeatherRunView,
} from './cronViews';
export {
  CHAIN_WORDS,
  CRON_STATE_WORDS,
  causeWords,
  countLabel,
  countValueWords,
  DEFAULT_COUNT_LABELS,
} from './cronWords';
