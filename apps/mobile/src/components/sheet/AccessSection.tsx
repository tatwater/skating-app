import {
  ACCESS_CONDITION_CHOICES,
  ACCESS_LINE_MAX_CHARS,
  ACCESS_LINE_NEEDS_PLACE,
  ACCESS_REASON_LABELS,
  type AccessConditionChoice,
  type LatLng,
  PUT_IN_OFF_SHORE_WORDS,
  putInOnShore,
  putInsByDistance,
  roomLeft,
  SHOW_PUT_IN_LABEL,
  SHOW_PUT_IN_OFF_NOTE,
  sectionSummary,
  selectedValues,
  showPutInExplainer,
} from '@skating/core';
import * as Location from 'expo-location';
import { useMemo, useState } from 'react';
import { Text, XStack, YStack } from 'tamagui';
import { Input } from '../ThemedInputs';
import { LakeMap, type LakeMapPin } from './LakeMap';
import { SheetChip } from './SheetChip';
import { QuestionBlock, SheetHint, SheetSection, SubLabel } from './SheetSection';
import type { SectionProps } from './sectionProps';

/** How many known launches the chip row names before the rest are "on the map" only. */
const NAMED_PUT_INS = 4;

/**
 * *Access* (A10 §7 / D197, D198): the put-in and the lot, then what the skater found there.
 *
 * The picker is the lake itself — the known launches drawn on the silhouette with their names,
 * the nearest few as chips too — and a tap on a dot chooses it. *Somewhere else* takes the shore
 * nearest a tap (D508) as the report's `point`, with no `putInId`, which is also how a
 * launch the corpus lacks gets proposed: every such point is a candidate for the moderator
 * (`putIns.listForBody` already clusters them). *Use my location* is the offline path. A track
 * door snaps its start to a launch inside `PUT_IN_SNAP_METERS` before the sheet opens.
 *
 * Then the conditions — a plank, a muddy launch, an icy lot — as chips against the chosen put-in
 * or lot, riding A06d's decaying, corroborated alerts with this Report as provenance (D197), and a
 * one-line note, which is enough by itself when no chip fits (D620). Never blockers: what is said here
 * is what to bring or expect, not that the launch is closed.
 */
export function AccessSection({ report, body, dispatch, gaps, editing, timeZone }: SectionProps) {
  const sheet = report.sheet;
  const { putInId, parkingAreaId, point } = sheet.scalars;
  const [asking, setAsking] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const from = point ?? body?.frame?.origin;
  const nearest = useMemo(
    () => (body && from ? putInsByDistance(body.putIns, from) : (body?.putIns ?? [])),
    [body, from],
  );
  const pins: LakeMapPin[] = useMemo(
    () => [
      ...(body?.putIns ?? []).map((p) => ({
        id: p.id,
        ...p.coord,
        label: p.name,
        kind: 'putIn' as const,
      })),
      ...(body?.parking ?? []).map((p) => ({
        id: p.id,
        ...p.coord,
        label: p.name,
        kind: 'parking' as const,
      })),
    ],
    [body],
  );
  const choosePutIn = (id: string | undefined) => {
    if (id === undefined) {
      // Un-choosing the launch un-places the pin with it: the point *was* the launch's coordinate,
      // and left behind it would read as *Somewhere else · set* and post as a nameless proposal
      // for a launch the corpus already has.
      const chosen = body?.putIns.find((p) => p.id === putInId)?.coord;
      const atLaunch =
        point !== undefined &&
        chosen !== undefined &&
        point.lat === chosen.lat &&
        point.lng === chosen.lng;
      dispatch({ type: 'setScalar', key: 'putInId', value: undefined });
      if (atLaunch) dispatch({ type: 'setScalar', key: 'point', value: undefined });
      return;
    }
    dispatch({ type: 'setScalar', key: 'putInId', value: id });
    const coord = body?.putIns.find((p) => p.id === id)?.coord;
    dispatch({ type: 'setScalar', key: 'point', value: coord });
    setPlacing(false);
  };
  const chooseLot = (id: string | undefined) =>
    dispatch({ type: 'setScalar', key: 'parkingAreaId', value: id });

  /** *Somewhere else*, on the shore; one well away from the lake says so and changes nothing. */
  const chooseShore = (coord: LatLng) => {
    const shore = body?.polygon ? putInOnShore(coord, body.polygon) : coord;
    if (shore === null) {
      setError(PUT_IN_OFF_SHORE_WORDS);
      return;
    }
    setError(null);
    dispatch({ type: 'setScalar', key: 'putInId', value: undefined });
    dispatch({ type: 'setScalar', key: 'point', value: shore });
    setPlacing(false);
  };
  const locateMe = async () => {
    setError(null);
    setLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError('Location permission is needed to set the put-in from where you are.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({});
      chooseShore({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch {
      setError("Couldn't get your current location.");
    } finally {
      setLocating(false);
    }
  };

  const conditions = selectedValues(sheet, 'accessConditions');
  const room = roomLeft(sheet.scalars.accessNote, ACCESS_LINE_MAX_CHARS);
  const target = putInId !== undefined || parkingAreaId !== undefined;
  const chosenName =
    putInId !== undefined
      ? body?.putIns.find((p) => p.id === putInId)?.name
      : point !== undefined
        ? 'Somewhere else'
        : undefined;

  return (
    <SheetSection
      label="Access"
      summary={sectionSummary(sheet, 'access', timeZone)}
      collapsed={sheet.collapsed.access}
      onToggle={() =>
        dispatch({ type: 'setCollapsed', section: 'access', collapsed: !sheet.collapsed.access })
      }
      gap={gaps.has('access')}
    >
      {asking ? (
        <QuestionBlock title="Where did you get on?" onDone={() => setAsking(false)}>
          <XStack gap={6} flexWrap="wrap">
            {nearest.slice(0, NAMED_PUT_INS).map((p) => (
              <SheetChip
                key={p.id}
                compact
                label={p.name}
                tier={putInId === p.id ? 'solid' : undefined}
                onPress={() => choosePutIn(putInId === p.id ? undefined : p.id)}
              />
            ))}
            <SheetChip
              compact
              label={
                putInId === undefined && point !== undefined
                  ? 'Somewhere else · set'
                  : placing
                    ? 'Tap the shore…'
                    : 'Somewhere else'
              }
              tier={(putInId === undefined && point !== undefined) || placing ? 'solid' : undefined}
              onPress={() => {
                if (putInId === undefined && point !== undefined) {
                  dispatch({ type: 'setScalar', key: 'point', value: undefined });
                  setPlacing(false);
                } else setPlacing((p) => !p);
              }}
            />
            <SheetChip
              compact
              label={locating ? 'Locating…' : 'Use my location'}
              onPress={() => void locateMe()}
            />
          </XStack>
          {body?.silhouette ? (
            <LakeMap
              data={body.silhouette}
              pins={pins}
              chosenPinId={putInId ?? parkingAreaId}
              point={putInId === undefined && point ? point : undefined}
              height={200}
              litPins
              onTapPin={(pin) => (pin.kind === 'putIn' ? choosePutIn(pin.id) : chooseLot(pin.id))}
              onTap={placing ? chooseShore : undefined}
            />
          ) : null}
          <SheetHint>
            {placing
              ? 'Tap the shore where you got on.'
              : 'The launches are lit on the lake. Tap one, or tap the shore for somewhere else.'}
          </SheetHint>
        </QuestionBlock>
      ) : (
        <XStack gap="2" alignItems="center" flexWrap="wrap">
          <SubLabel>Where did you get on?</SubLabel>
          <SheetChip
            compact
            label={chosenName ?? 'Choose on the lake'}
            tier={chosenName !== undefined ? 'solid' : undefined}
            onPress={() => setAsking(true)}
          />
        </XStack>
      )}
      {error ? (
        <Text color="danger" fontSize={12}>
          {error}
        </Text>
      ) : null}
      {body && body.parking.length > 0 ? (
        <YStack gap="1-5">
          <SubLabel>Where did you park?</SubLabel>
          <XStack gap={6} flexWrap="wrap">
            {body.parking.map((lot) => (
              <SheetChip
                key={lot.id}
                compact
                label={lot.name}
                tier={parkingAreaId === lot.id ? 'solid' : undefined}
                onPress={() => chooseLot(parkingAreaId === lot.id ? undefined : lot.id)}
              />
            ))}
          </XStack>
        </YStack>
      ) : null}

      <YStack gap="1-5">
        <SubLabel>What did you find there?</SubLabel>
        {editing ? (
          // The chips file alerts when a Post creates (D197, the flush's step 7, with the new Report
          // as provenance); an edit has no such step, so offering them here would take a plank the
          // author tapped and quietly file nothing. The alerts already filed stand on their own.
          <SheetHint>
            Conditions at the launch are filed when a report posts. They move with the report’s day,
            and the rest stays as it is.
          </SheetHint>
        ) : target ? (
          <>
            <XStack gap={6} flexWrap="wrap">
              {ACCESS_CONDITION_CHOICES.map((reason) => {
                const selected = conditions.includes(reason);
                return (
                  <SheetChip
                    key={reason}
                    label={ACCESS_REASON_LABELS[reason]}
                    tier={selected ? 'solid' : undefined}
                    onPress={() =>
                      dispatch(
                        selected
                          ? { type: 'deselect', field: 'accessConditions', key: reason }
                          : {
                              type: 'select',
                              field: 'accessConditions',
                              key: reason,
                              value: reason as AccessConditionChoice,
                            },
                      )
                    }
                  />
                );
              })}
            </XStack>
            <Input
              placeholder="One line for the next skater — where the plank is, where to park"
              accessibilityLabel="A line about what you found at the launch"
              value={sheet.scalars.accessNote ?? ''}
              onChangeText={(text) =>
                dispatch({ type: 'setScalar', key: 'accessNote', value: text })
              }
            />
            {room !== null ? <SheetHint>{room.words}</SheetHint> : null}
          </>
        ) : (
          <SheetHint>
            {sheet.scalars.accessNote?.trim()
              ? ACCESS_LINE_NEEDS_PLACE
              : 'Pick your put-in or lot to say what you found there.'}
          </SheetHint>
        )}
      </YStack>

      <YStack gap="1">
        <XStack>
          <SheetChip
            label={SHOW_PUT_IN_LABEL}
            tier={sheet.scalars.showPutIn !== false ? 'solid' : undefined}
            onPress={() =>
              dispatch({
                type: 'setScalar',
                key: 'showPutIn',
                value: sheet.scalars.showPutIn === false,
              })
            }
          />
        </XStack>
        <SheetHint>{showPutInExplainer(editing)}</SheetHint>
        {sheet.scalars.showPutIn === false ? <SheetHint>{SHOW_PUT_IN_OFF_NOTE}</SheetHint> : null}
      </YStack>
    </SheetSection>
  );
}
