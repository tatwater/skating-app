import {
  BODY_FEATURE_TYPE_LABELS,
  HAZARD_TYPE_LABELS,
  WATER_BODY_CLASS_LABELS,
} from '@skating/core';
import type { ReactNode } from 'react';

import { ageInWords } from '@/lib/ages';

import {
  InspectorFrame,
  InspectorHeadAge,
  InspectorHeadEnd,
  InspectorHeadTitle,
} from '../../inspector/InspectorFrame';
import { useInspectorContext } from '../../inspector/inspectorContext';
import {
  type CorpusItemOf,
  type CorpusTaskItemView,
  type CorpusTaskLaneItemView,
  isTaskView,
} from '../corpusTypes';
import {
  acresText,
  FACT_ACRES,
  FACT_BAY,
  FACT_BODY,
  FACT_CLAIMS,
  FACT_CLASS,
  FACT_FAMILY,
  FACT_FILED,
  FACT_LAKE,
  FACT_LANE,
  FACT_MENTIONS,
  FACT_NAMES,
  FACT_PINS,
  FACT_STATE,
  FACT_STATES,
  FACT_TYPE,
  FACT_WHERE,
  FACT_WINTERS,
  FEATURE_DEMOTED,
  FEATURE_ON_MAP,
  LANE_LABELS,
  mentionsText,
  NOT_RECORDED,
  PLACEHOLDER_LINE,
  PLACEHOLDER_NAME_LINE,
  TASK_HEAD,
  wintersSeen,
} from '../words/corpusWords';
import { BodyLink } from './BodyLink';
import type { CorpusHandlerProps } from './handlerRegistry';

/**
 * **The handler for a lane whose handler hasn't landed** — the task's facts, read only, with no
 * actions: the lane, when it was filed, the body (where, its class, its acres), and the lane's own
 * few facts (the names in conflict, the catalogs' classes). One line says the decisions aren't drawn
 * here yet, and the head's *Open in Body →* is the way on, so a task is never a dead end. Never a
 * note about the build. A place name (B01-7c) has no body and no filing time: its name, its states
 * and its mentions, with no way on until its handler lands. A known feature and a pattern in no pass
 * (B01-7d) are their own rows too: the feature's lake, type and state; the pattern's lake, family,
 * winters and pins.
 */
export function PlaceholderHandler({ item, locked, now }: CorpusHandlerProps) {
  if (isTaskView(item)) return <TaskPlaceholder item={item} locked={locked} now={now} />;
  switch (item.lane) {
    case 'placeNames':
      return <PlaceNamePlaceholder item={item} locked={locked} />;
    case 'knownFeatures':
      return (
        <OwnPlaceholder
          lane={item.lane}
          locked={locked}
          facts={[
            [FACT_LAKE, item.lake],
            [FACT_TYPE, BODY_FEATURE_TYPE_LABELS[item.type]],
            [FACT_STATE, item.active ? FEATURE_ON_MAP : FEATURE_DEMOTED],
          ]}
        />
      );
    case 'recurrence':
      return <OwnPlaceholder lane={item.lane} locked={locked} facts={patternFacts(item)} />;
  }
}

/** A pattern's few facts, task or not: its lake, family, winters seen and pins (never a forecast). */
function patternFacts(
  item: Pick<CorpusItemOf<'recurrence'>, 'lake' | 'family' | 'seen' | 'window' | 'pins'>,
): [string, ReactNode][] {
  return [
    [FACT_LAKE, item.lake],
    [FACT_FAMILY, item.family],
    [FACT_WINTERS, wintersSeen(item.seen, item.window)],
    [FACT_PINS, item.pins.toLocaleString('en-US')],
  ];
}

/** A row with no task read only (B01-7d): its lane, then its own facts; no way on until its handler. */
function OwnPlaceholder({
  lane,
  locked,
  facts,
}: Pick<CorpusHandlerProps, 'locked'> & {
  lane: 'knownFeatures' | 'recurrence';
  facts: [string, ReactNode][];
}) {
  return (
    <InspectorFrame
      locked={locked}
      head={<InspectorHeadTitle>{TASK_HEAD[lane]}</InspectorHeadTitle>}
    >
      <PlaceholderFacts
        line={PLACEHOLDER_NAME_LINE}
        facts={[[FACT_LANE, LANE_LABELS[lane]], ...facts]}
      />
    </InspectorFrame>
  );
}

function TaskPlaceholder({
  item,
  locked,
  now,
}: Omit<CorpusHandlerProps, 'item'> & { item: CorpusTaskLaneItemView }) {
  const { linkFor } = useInspectorContext();
  const facts: [string, ReactNode][] = [
    [FACT_LANE, LANE_LABELS[item.lane]],
    [FACT_FILED, ageInWords(item.filedAt, now)],
    [FACT_BODY, item.body.name],
    ...(item.body.place === '' ? [] : [[FACT_WHERE, item.body.place] as [string, ReactNode]]),
    [FACT_CLASS, WATER_BODY_CLASS_LABELS[item.body.cls]],
    ...(item.body.acres === null
      ? []
      : [[FACT_ACRES, acresText(item.body.acres)] as [string, ReactNode]]),
    ...laneFacts(item),
  ];
  return (
    <InspectorFrame
      locked={locked}
      head={
        <>
          <InspectorHeadTitle>{TASK_HEAD[item.lane]}</InspectorHeadTitle>
          <InspectorHeadAge>{ageInWords(item.filedAt, now)}</InspectorHeadAge>
          <InspectorHeadEnd>
            <BodyLink bodyId={item.body.id} linkFor={linkFor} />
          </InspectorHeadEnd>
        </>
      }
    >
      <PlaceholderFacts line={PLACEHOLDER_LINE} facts={facts} />
    </InspectorFrame>
  );
}

/** A place name read only (B01-7c): its name, where the emails place it, how often they name it. */
function PlaceNamePlaceholder({
  item,
  locked,
}: Pick<CorpusHandlerProps, 'locked'> & {
  item: Extract<CorpusTaskItemView, { lane: 'placeNames' }>;
}) {
  const facts: [string, ReactNode][] = [
    [FACT_LANE, LANE_LABELS[item.lane]],
    [FACT_NAMES, [item.name, ...item.aliases].map((n) => `“${n}”`).join(' · ')],
    ...(item.states.length === 0
      ? []
      : [[FACT_STATES, item.states.join(', ')] as [string, ReactNode]]),
    [FACT_MENTIONS, mentionsText(item.messages)],
    ...(item.lake === null ? [] : [[FACT_LAKE, item.lake.label] as [string, ReactNode]]),
  ];
  return (
    <InspectorFrame
      locked={locked}
      head={<InspectorHeadTitle>{TASK_HEAD[item.lane]}</InspectorHeadTitle>}
    >
      <PlaceholderFacts line={PLACEHOLDER_NAME_LINE} facts={facts} />
    </InspectorFrame>
  );
}

/** The placeholder's one line, then its facts, a row each. */
function PlaceholderFacts({ line, facts }: { line: string; facts: [string, ReactNode][] }) {
  return (
    <>
      <p
        data-slot="corpus-placeholder-line"
        className="m-0 border-0 border-b border-solid border-line px-gutter py-(--space-4) text-row leading-body text-fg1"
      >
        {line}
      </p>
      <dl
        data-slot="corpus-placeholder-facts"
        className="m-0 grid grid-cols-[minmax(0,6rem)_minmax(0,1fr)] gap-x-(--space-4) px-gutter pt-(--space-4)"
      >
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="flex min-h-(--size-td) items-center border-0 border-b border-dotted border-line text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
              {label}
            </dt>
            <dd className="m-0 flex min-h-(--size-td) min-w-0 flex-wrap items-center gap-(--space-1_5) border-0 border-b border-dotted border-line py-(--space-1_5) text-row leading-list text-fg1">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** Each lane's few facts beyond the body's. */
function laneFacts(item: CorpusTaskLaneItemView): [string, ReactNode][] {
  switch (item.lane) {
    case 'nameConflicts':
      return [[FACT_NAMES, item.names.map((n) => `“${n.value}”`).join(' · ')]];
    case 'classConflicts':
      return [
        [
          FACT_CLAIMS,
          item.claims === null
            ? NOT_RECORDED
            : item.claims
                .map((c) => `${c.source.toUpperCase()} ${WATER_BODY_CLASS_LABELS[c.cls]}`)
                .join(' · '),
        ],
      ];
    // B01-7b's lanes draw the body's facts alone here until their handlers land.
    case 'duplicates':
    case 'orphanBays':
      return [];
    // A re-fit's bay (B01-7c): the lake is the body above.
    case 'chordRefits':
      return [[FACT_BAY, item.bay.name]];
    // B01-7d's: a pattern's record, a pin's type (the lake is the body above).
    case 'recurrence':
      return patternFacts(item).slice(1);
    case 'promotion':
      return [[FACT_TYPE, HAZARD_TYPE_LABELS[item.type]]];
  }
}
