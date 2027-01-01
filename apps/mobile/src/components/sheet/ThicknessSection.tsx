import {
  lakeAxis,
  RANGE_BACKWARD,
  rangeBackward,
  sectionSummary,
  THICKNESS_BAND_HINT,
  THICKNESS_BAND_LABELS,
  THICKNESS_BANDS,
  THICKNESS_BOX_UNIT,
  THICKNESS_METHOD_LABELS,
  THICKNESS_METHODS,
  type ThicknessReadingInput,
  type ThicknessScope,
  thicknessBandOfKey,
  thicknessTyped,
  thicknessUnitBeside,
  type Where,
} from '@skating/core';
import { type ReactNode, useRef, useState } from 'react';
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
  readingFromDraft,
  saysSomething,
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

const SCOPE_LABELS: Record<ThicknessScope, string> = {
  everywhere_tested: 'Everywhere I tested',
  at_spot: 'At this spot',
};

/**
 * *Thickness* (A10 / D195). The quick path first — *under 2 / 2–3 / 3–4 / 4–6 / 6+* — with whether
 * it held and a scope; the precise path underneath: a number or a range in inches, measured or
 * estimated or a poke count, a lower bound alone ("at least 4"), or a spot that only held or didn't
 * (D502), with a where per reading. *Held* is what happened to the skater, never ours (D3). Under 2″
 * the optional questions follow.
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
  // The place outlives a cleared number: the chip goes while the field is empty, and this doesn't.
  const addingWhere = useRef<Where | undefined>(undefined);
  const [whereFor, setWhereFor] = useState<string | null>(null);
  const scope = sheet.scalars.thicknessScope;
  const nextKey = () => {
    let n = 1;
    while (chips.some((c) => c.key === `reading:${n}`)) n++;
    return `reading:${n}`;
  };
  const adding = addingKey === null ? null : (precise.find((c) => c.key === addingKey) ?? null);
  if (adding) addingWhere.current = adding.value.where;
  const unreadId = (key: string) => `${report.id}:${key}`;
  const add = (as: ReadingMode) => {
    const key = nextKey();
    forgetUnread(unreadId(key));
    addingWhere.current = undefined;
    setAddingAs(as);
    setAddingKey(key);
  };
  const placeProps = (key: string, where: Where | undefined) => {
    const onChange = (next: Where | undefined) =>
      dispatch({ type: 'setWhere', field: 'thickness', key, where: next });
    return {
      where,
      body,
      measures: true,
      onChange,
      onOpenMap: () =>
        toMap({
          field: 'thickness',
          key,
          question: 'Where did you check it?',
          where,
          keep: onChange,
        }),
    };
  };
  const remove = (key: string) => {
    forgetUnread(unreadId(key));
    dispatch({ type: 'deselect', field: 'thickness', key });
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
      {band !== null || precise.length > 0 ? (
        <XStack gap={6} flexWrap="wrap" alignItems="center">
          {(Object.keys(SCOPE_LABELS) as ThicknessScope[]).map((s) => (
            <SheetChip
              key={s}
              compact
              label={SCOPE_LABELS[s]}
              tier={scope === s ? 'solid' : undefined}
              onPress={() =>
                dispatch({
                  type: 'setScalar',
                  key: 'thicknessScope',
                  value: scope === s ? undefined : s,
                })
              }
            />
          ))}
        </XStack>
      ) : null}
      {picked ? (
        <HeldRow
          held={picked.held}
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
        return (
          <ReadingCard key={chip.key}>
            <ReadingEditor
              key={units}
              unreadId={unreadId(chip.key)}
              reading={r}
              onChange={(next) => {
                if (next)
                  dispatch({ type: 'select', field: 'thickness', key: chip.key, value: next });
              }}
            />
            <ReadingFoot
              where={r.where}
              onWhere={() => setWhereFor(whereFor === chip.key ? null : chip.key)}
              onRemove={() => remove(chip.key)}
            />
            {whereFor === chip.key ? <WherePicker {...placeProps(chip.key, r.where)} /> : null}
          </ReadingCard>
        );
      })}

      {addingKey !== null ? (
        <ReadingCard>
          <ReadingEditor
            key={`${addingKey}:${addingAs}:${units}`}
            unreadId={unreadId(addingKey)}
            // The stored chip once there is one, so a `where` set beside it rides the next keystroke.
            reading={
              adding?.value ?? {
                method: 'measured',
                ...(addingWhere.current !== undefined ? { where: addingWhere.current } : {}),
              }
            }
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
            {...(adding
              ? { onWhere: () => setWhereFor(whereFor === addingKey ? null : addingKey) }
              : {})}
            onRemove={() => {
              if (adding) remove(addingKey);
              setAddingKey(null);
            }}
          />
          {adding && whereFor === addingKey ? (
            <WherePicker {...placeProps(addingKey, adding.value.where)} />
          ) : null}
        </ReadingCard>
      ) : null}
      <XStack gap="2" flexWrap="wrap">
        <Button size="sm" variant="quiet" onPress={() => add('single')}>
          + A measurement
        </Button>
        <Button size="sm" variant="quiet" onPress={() => add('spot')}>
          + A spot that held or didn't
        </Button>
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

/**
 * One reading, as the skater enters it: in their own units (a number or a range, either end optional — a lower
 * bound is "at least"), the method, a poke count, or no number at all, and whether it held. Emits a
 * whole reading on every change so the chip's value is always what is on screen; a fresh editor
 * emits `null` while there is nothing in it, so a cleared number never stays behind in the report.
 */
function ReadingEditor({
  unreadId,
  reading,
  onChange,
  fresh,
}: {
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
  const edit = (over: Partial<ReadingDraft>) => {
    const next = { ...draft, ...over };
    setDraft(next);
    keepUnread(unreadId, next);
    const built = readingFromDraft(next, reading);
    const nothing = !saysSomething(built) && !draftUnread(next);
    onChange(fresh !== undefined && nothing ? null : built);
  };

  return (
    <YStack gap="2">
      <XStack gap={6} flexWrap="wrap" alignItems="center">
        {(Object.keys(MODE_LABELS) as ReadingMode[]).map((m) => (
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
        required={mode === 'spot'}
        theirs={mode !== 'poke' && draft.method === 'told'}
      />
      {mode === 'spot' && reading.where === undefined ? (
        <SheetHint>Say where it was too, so people know which spot you mean.</SheetHint>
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
