import {
  addSpotWords,
  answersElsewhere,
  heldChoices,
  heldStays,
  heldTheirs,
  lakeAxis,
  MEASUREMENT_UNSAID_WORDS,
  type ObservedFrom,
  onlyPlaced,
  onlySaysFirst,
  placeBefore,
  RANGE_BACKWARD,
  rangeBackward,
  readingLabel,
  saidFrom,
  samePlaceAs,
  sectionSummary,
  selectedValues,
  sheetScopeChoices,
  sheetThicknessScope,
  spotSaysFirst,
  spotUnsaidWords,
  THICKNESS_BAND_HINT,
  THICKNESS_BAND_LABELS,
  THICKNESS_BANDS,
  THICKNESS_BOX_UNIT,
  THICKNESS_METHOD_LABELS,
  THICKNESS_METHODS,
  THICKNESS_SCOPE_LABELS,
  type ThicknessReadingInput,
  thicknessBandOfKey,
  thicknessTyped,
  thicknessUnitBeside,
  thicknessWhereQuestion,
  type Where,
} from '@skating/core';
import { type ReactNode, useState } from 'react';
import { Button, Text, XStack, YStack } from 'tamagui';
import {
  bandActions,
  draftGuess,
  draftInMode,
  draftUnread,
  forgetUnread,
  keepUnread,
  openDraft,
  pickedBand,
  type ReadingDraft,
  type ReadingMode,
  readingToKeep,
  saysMore,
} from '../../lib/thinIceSheet';
import { useUnits } from '../../lib/unitsStore';
import { Input } from '../ThemedInputs';
import { HeldRow } from './HeldRow';
import { SheetChip } from './SheetChip';
import { SheetHint, SheetSection } from './SheetSection';
import type { SectionProps } from './sectionProps';
import { ThinIceQuestions } from './ThinIceQuestions';
import { useWhereMap } from './useWhereMap';
import { WherePicker } from './WherePicker';

/**
 * *Thickness* (A10 / D195). The quick path first — *under 2 / 2–3 / 3–4 / 4–6 / 6+* — with whether
 * it held and a scope; the precise path underneath: a number or a range in inches, measured or
 * estimated or a poke count, a lower bound alone ("at least 4"), or a spot that only held or didn't
 * (D502), with a where per reading. *Held* is what happened to the skater, never ours (D3). Under 2″
 * the optional questions follow. From off the ice nobody is asked whether it held them, nor offered everywhere
 * they tested (D728); what was said before they said so waits, and is back with *On the ice*.
 */
export function ThicknessSection({ report, body, dispatch, gaps, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const units = useUnits();
  const toMap = useWhereMap(report, body);
  const chips = sheet.fields.thickness.chips;
  const picked = pickedBand(sheet);
  const band = picked?.band ?? null;
  const precise = chips.filter((c) => thicknessBandOfKey(c.key) === null && c.tier !== 'ghost');
  // The reading being typed, by the key it will be stored under: minted when one of the two *+*
  // buttons is tapped, so the fresh editor stays the same editor from the first digit to the last
  // rather than closing on the first keystroke and reopening as the chip's own (which drops the
  // keyboard).
  const [addingKey, setAddingKey] = useState<string | null>(null);
  const [addingAs, setAddingAs] = useState<ReadingMode>('single');
  const [whereFor, setWhereFor] = useState<string | null>(null);
  /** The place a reading had before the last press, for as long as the one that took it stands. */
  const [took, setTook] = useState<{ key: string; where: Where } | null>(null);
  const scope = sheetThicknessScope(sheet, addingKey ?? undefined);
  const [from] = selectedValues(sheet, 'observedFrom');
  const nextKey = () => {
    let n = 1;
    while (chips.some((c) => c.key === `reading:${n}`)) n++;
    return `reading:${n}`;
  };
  const adding = addingKey === null ? null : (precise.find((c) => c.key === addingKey) ?? null);
  const unreadId = (key: string) => `${report.id}:${key}`;
  const openWhereOf = (key: string | null) => {
    setTook(null);
    setWhereFor(key);
  };
  const openWhere = (key: string) => openWhereOf(whereFor === key ? null : key);
  const add = (as: ReadingMode) => {
    const blank =
      adding !== null && addingAs === 'spot' && onlySaysFirst(from, adding.value)
        ? adding.key
        : null;
    // The same button again adds no second one, nor takes anything off one being typed again.
    if (as === addingAs && (blank !== null || (addingKey !== null && adding === null))) return;
    const key = blank ?? nextKey();
    // Another under a key one had before, or the one that's open as the other kind: nothing's been said of it.
    remove(key);
    setAddingAs(as);
    setAddingKey(key);
    if (blank !== null) openWhereOf(null);
    const value = as === 'spot' ? spotSaysFirst(from) : null;
    if (value === null) return;
    dispatch({ type: 'select', field: 'thickness', key, value });
    openWhereOf(key);
  };
  const placeProps = (key: string, reading: ThicknessReadingInput) => {
    const { where } = reading;
    const earlier = took?.key === key ? took.where : null;
    const onChange = (next: Where | undefined) => {
      const was = placeBefore(where, next, earlier);
      setTook(was && { key, where: was });
      // A new one was kept for its place alone: without that there's nothing in it for *Post* to ask about.
      if (key === addingKey && next === undefined && !saysMore(unreadId(key), reading)) {
        setWhereFor(null);
        return dispatch({ type: 'deselect', field: 'thickness', key });
      }
      dispatch({ type: 'setWhere', field: 'thickness', key, where: next });
    };
    const card = { id: `thickness:${key}`, label: readingLabel(reading, units), where };
    return {
      where,
      body,
      measures: true,
      onChange,
      // It was measured in one place, so there's no having both.
      took: earlier && { where: earlier },
      same: samePlaceAs([card], card.id, body, answersElsewhere(sheet, ['thickness'], body, units)),
      onOpenMap: () =>
        toMap({
          field: 'thickness',
          key,
          question: thicknessWhereQuestion(from, reading),
          where,
          keep: onChange,
        }),
    };
  };
  const remove = (key: string) => {
    forgetUnread(unreadId(key));
    dispatch({ type: 'removeReading', key });
  };

  return (
    <SheetSection
      label="Thickness"
      summary={sectionSummary(sheet, 'thickness', timeZone, units, lakeAxis(body?.silhouette))}
      collapsed={sheet.collapsed.thickness}
      onToggle={() =>
        dispatch({
          type: 'setCollapsed',
          section: 'thickness',
          collapsed: !sheet.collapsed.thickness,
        })
      }
      gap={gaps.has('thickness')}
    >
      <XStack gap={6} flexWrap="wrap">
        {THICKNESS_BANDS.map((b) => (
          <SheetChip
            key={b}
            label={THICKNESS_BAND_LABELS[units][b]}
            tier={band === b ? 'solid' : undefined}
            onPress={() => {
              for (const action of bandActions(sheet, b)) dispatch(action);
            }}
          />
        ))}
        <SheetChip
          label="Didn't check"
          tier={band === null && precise.length === 0 && sheet.didntCheck ? 'solid' : undefined}
          onPress={() => dispatch({ type: 'selectThicknessBand', band: null, didntCheck: true })}
        />
      </XStack>
      {band !== null || precise.some((c) => saidFrom(from, c.value)) ? (
        <XStack gap={6} flexWrap="wrap" alignItems="center">
          {sheetScopeChoices(sheet).map((s) => (
            <SheetChip
              key={s}
              compact
              label={THICKNESS_SCOPE_LABELS[s]}
              tier={scope === s ? 'solid' : undefined}
              onPress={() =>
                dispatch({
                  type: 'sayThicknessScope',
                  ...(scope === s ? {} : { scope: s }),
                  ...(addingKey !== null ? { card: addingKey } : {}),
                })
              }
            />
          ))}
        </XStack>
      ) : null}
      {picked ? (
        <HeldRow
          held={picked.held}
          theirs={heldTheirs(from)}
          choices={heldChoices(from, { supportable: picked.held })}
          onChange={(held) =>
            dispatch({
              type: 'setHeld',
              key: picked.key,
              ...(held !== undefined ? { held } : {}),
            })
          }
        />
      ) : null}
      {picked ? <SheetHint>{THICKNESS_BAND_HINT}</SheetHint> : null}

      {precise.map((chip) => {
        if (chip.key === addingKey) return null; // drawn below, as the editor that is typing it
        const r = chip.value;
        if (!saidFrom(from, r)) return null;
        return (
          <ReadingCard key={chip.key}>
            <ReadingEditor
              key={units}
              from={from}
              unreadId={unreadId(chip.key)}
              reading={r}
              onChange={(next) => {
                if (next)
                  dispatch({ type: 'select', field: 'thickness', key: chip.key, value: next });
              }}
            />
            <ReadingFoot
              where={r.where}
              onWhere={() => openWhere(chip.key)}
              onRemove={() => remove(chip.key)}
            />
            {whereFor === chip.key ? <WherePicker {...placeProps(chip.key, r)} /> : null}
          </ReadingCard>
        );
      })}

      {addingKey !== null && (adding === null || saidFrom(from, adding.value)) ? (
        <ReadingCard>
          <ReadingEditor
            key={`${addingKey}:${addingAs}:${units}`}
            from={from}
            unreadId={unreadId(addingKey)}
            // The stored chip once there is one, so a `where` set beside it rides the next keystroke.
            reading={adding?.value ?? { method: 'measured' }}
            onChange={(next) => {
              if (next)
                dispatch({ type: 'select', field: 'thickness', key: addingKey, value: next });
              else if (adding) dispatch({ type: 'deselect', field: 'thickness', key: addingKey });
              // A spot with no number is its place: the question opens by itself.
              if (next && addingAs === 'spot' && !adding) setWhereFor(addingKey);
            }}
            fresh={addingAs}
          />
          <ReadingFoot
            where={adding?.value.where}
            // Nothing to place until there is a reading.
            {...(adding ? { onWhere: () => openWhere(addingKey) } : {})}
            onRemove={() => {
              remove(addingKey);
              setAddingKey(null);
            }}
          />
          {adding && whereFor === addingKey ? (
            <WherePicker {...placeProps(addingKey, adding.value)} />
          ) : null}
        </ReadingCard>
      ) : null}
      <XStack gap="2" flexWrap="wrap">
        <Button size="sm" variant="quiet" onPress={() => add('single')}>
          + A measurement
        </Button>
        {addSpotWords(from) !== null ? (
          <Button size="sm" variant="quiet" onPress={() => add('spot')}>
            {addSpotWords(from)}
          </Button>
        ) : null}
      </XStack>
      <ThinIceQuestions sheet={sheet} dispatch={dispatch} />
    </SheetSection>
  );
}

/**
 * One reading's card. On the app's backdrop, not `surfaceMuted`: a chip's hairline is that same shade
 * in dark, so on it an unpicked chip had no outline at all.
 */
function ReadingCard({ children }: { children: ReactNode }) {
  return (
    <YStack
      gap="2"
      padding="3"
      borderRadius="xs"
      borderWidth={1}
      borderColor="border"
      backgroundColor="background"
    >
      {children}
    </YStack>
  );
}

/** The foot of a reading's card: where it was, once there is a reading to place, and *Remove*. */
function ReadingFoot({
  where,
  onWhere,
  onRemove,
}: {
  where: Where | undefined;
  onWhere?: () => void;
  onRemove: () => void;
}) {
  return (
    <XStack gap="2" alignItems="center">
      {onWhere ? (
        <SheetChip
          compact
          label={where ? 'Where: set' : 'Where?'}
          tier={where ? 'solid' : undefined}
          onPress={onWhere}
        />
      ) : null}
      <XStack flex={1} />
      <Button size="sm" variant="quiet" onPress={onRemove}>
        Remove
      </Button>
    </XStack>
  );
}

const MODE_LABELS: Record<ReadingMode, string> = {
  single: 'A number',
  range: 'A range',
  poke: 'Pokes',
  spot: 'No number',
};

const MODES: readonly ReadingMode[] = ['single', 'range', 'poke', 'spot'];

/**
 * One reading, as the skater enters it: in their own units (a number or a range, either end optional — a lower
 * bound is "at least"), the method, a poke count, or no number at all, and whether it held. Emits a
 * whole reading on every change so the chip's value is always what is on screen; a fresh editor
 * emits `null` while there is nothing in it, so a cleared number never stays behind in the report.
 */
function ReadingEditor({
  from,
  unreadId,
  reading,
  onChange,
  fresh,
}: {
  /** How they say they saw it. */
  from: ObservedFrom | undefined;
  /** Where text it can't read yet is kept (`keepUnread`): the editor goes when the section folds. */
  unreadId: string;
  reading: ThicknessReadingInput;
  onChange: (next: ThicknessReadingInput | null) => void;
  /** The reading being added, and how it starts. */
  fresh?: ReadingMode;
}) {
  const units = useUnits();
  const [draft, setDraft] = useState<ReadingDraft>(() =>
    openDraft(unreadId, reading, units, fresh),
  );
  const { mode, method } = draft;
  const saidBy = mode === 'poke' ? 'poke' : method;
  const edit = (over: Partial<ReadingDraft>) => {
    const next = { ...draft, ...over };
    setDraft(next);
    keepUnread(unreadId, next);
    onChange(readingToKeep(next, reading, fresh !== undefined));
  };

  return (
    <YStack gap="2">
      <XStack gap={6} flexWrap="wrap" alignItems="center">
        {MODES.filter((m) => m !== 'spot' || mode === m || addSpotWords(from) !== null).map((m) => (
          <SheetChip
            key={m}
            compact
            label={MODE_LABELS[m]}
            tier={mode === m ? 'solid' : undefined}
            onPress={() => edit(draftInMode(draft, m))}
          />
        ))}
      </XStack>
      {mode === 'single' ? (
        <ThicknessInput
          placeholder={THICKNESS_BOX_UNIT[units].name}
          value={draft.value}
          onChange={(value) => edit({ value })}
          ranges
        />
      ) : mode === 'range' ? (
        <RangeInputs
          min={draft.min}
          max={draft.max}
          onChange={(ends) => edit({ ...ends, value: '' })}
        />
      ) : mode === 'poke' ? (
        <XStack gap="2" alignItems="center">
          <Input
            flex={1}
            keyboardType="number-pad"
            inputMode="numeric"
            placeholder="pokes to go through"
            value={draft.pokes}
            onChangeText={(pokes) => edit({ pokes })}
          />
          <ThicknessInput
            beside
            placeholder={`your guess, ${THICKNESS_BOX_UNIT[units].short}`}
            value={draft.value}
            onChange={(value) => edit(draftGuess(value))}
            ranges
          />
        </XStack>
      ) : null}
      {mode === 'single' || mode === 'range' ? (
        <XStack gap={6} flexWrap="wrap">
          {THICKNESS_METHODS.filter((m) => m !== 'poke').map((m) => (
            <SheetChip
              key={m}
              compact
              label={THICKNESS_METHOD_LABELS[m]}
              tier={(method === 'poke' ? 'estimated' : method) === m ? 'solid' : undefined}
              onPress={() => edit({ method: m })}
            />
          ))}
        </XStack>
      ) : mode === 'poke' ? (
        <SheetHint>Pokes are yours and your pole's — the count is kept as a count.</SheetHint>
      ) : null}
      <HeldRow
        held={draft.held}
        onChange={(held) => edit({ held })}
        required={mode === 'spot' && heldStays(from, { method: saidBy })}
        theirs={heldTheirs(from, saidBy)}
        choices={heldChoices(from, { supportable: draft.held, method: saidBy })}
      />
      {mode !== 'spot' ? (
        onlyPlaced(reading) && !draftUnread(draft) ? (
          <SheetHint>{MEASUREMENT_UNSAID_WORDS}</SheetHint>
        ) : null
      ) : reading.where === undefined ? (
        <SheetHint>Say where it was too, so people know which spot you mean.</SheetHint>
      ) : draft.held === undefined ? (
        <SheetHint>{spotUnsaidWords(from, saidBy)}</SheetHint>
      ) : null}
    </YStack>
  );
}

/** A range's two ends, as the website has them: one that runs backward is said to, once they've left a box. */
function RangeInputs({
  min,
  max,
  onChange,
}: {
  min: string;
  max: string;
  onChange: (ends: { min: string; max: string }) => void;
}) {
  const units = useUnits();
  const { short } = THICKNESS_BOX_UNIT[units];
  const backward = rangeBackward({ min, max }, units);
  const [left, setLeft] = useState(backward);
  const change = (ends: { min: string; max: string }) => {
    // Fine until this keystroke: they're typing it now.
    if (!backward) setLeft(false);
    onChange(ends);
  };
  const leave = () => setLeft(true);
  return (
    <YStack gap="1">
      <XStack gap="2" alignItems="center">
        <ThicknessInput
          beside
          placeholder={`at least, ${short}`}
          value={min}
          onChange={(next) => change({ min: next, max })}
          onLeave={leave}
        />
        <Text color="foregroundMuted">–</Text>
        <ThicknessInput
          beside
          placeholder={`at most, ${short}`}
          value={max}
          onChange={(next) => change({ min, max: next })}
          onLeave={leave}
        />
      </XStack>
      {backward && left ? (
        <Text color="danger" fontSize={12}>
          {RANGE_BACKWARD}
        </Text>
      ) : null}
    </YStack>
  );
}

/**
 * A box for a thickness, in the unit it asks for. Under it, what a fraction or a range was taken to mean;
 * and, once they've left the box, that the text in it isn't a thickness.
 */
function ThicknessInput({
  placeholder,
  value,
  onChange,
  ranges = false,
  beside = false,
  onLeave,
}: {
  placeholder: string;
  value: string;
  onChange: (next: string) => void;
  /** The one box for the figure, so a range or a floor may be typed in it. */
  ranges?: boolean;
  /** Sharing its row with another box. */
  beside?: boolean;
  onLeave?: () => void;
}) {
  const units = useUnits();
  const { unread, says } = thicknessTyped(value, ranges, units);
  const unit = thicknessUnitBeside(value, units);
  // Text it opens on was left there already.
  const [left, setLeft] = useState(unread);
  return (
    <YStack gap="1" {...(beside ? { flex: 1 } : {})}>
      <YStack>
        <Input
          keyboardType="decimal-pad"
          inputMode="decimal"
          placeholder={placeholder}
          value={value}
          {...(unit !== null ? { paddingRight: 40 } : {})}
          onChangeText={(next) => {
            if (!thicknessTyped(next, ranges, units).unread) setLeft(false);
            onChange(next);
          }}
          onBlur={() => {
            setLeft(true);
            onLeave?.();
          }}
        />
        {unit !== null ? (
          <YStack
            position="absolute"
            right={12}
            top={0}
            bottom={0}
            justifyContent="center"
            pointerEvents="none"
          >
            <Text color="foregroundMuted">{unit}</Text>
          </YStack>
        ) : null}
      </YStack>
      {says === null || (unread && !left) ? null : unread ? (
        <Text color="danger" fontSize={12}>
          {says}
        </Text>
      ) : (
        <SheetHint>{says}</SheetHint>
      )}
    </YStack>
  );
}
