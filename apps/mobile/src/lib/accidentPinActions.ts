/**
 * What the accident section does with its spot (D503): put it on the map now, take it back with the
 * section, or leave it for *Post*. Native glue over `accidentPin.ts` and the hazard queue.
 */

import {
  CAPTURE_OFFLINE_WORDS,
  type CapturedHazardOutcome,
  capturedHazardOutcome,
  type HazardShape,
  type PostSheet,
  updateReport,
} from '@skating/core';
import { randomUUID } from 'expo-crypto';
import {
  accidentPinFor,
  accidentPinState,
  accidentPinsToSave,
  accidentSpotOf,
  drawAccidentSpot,
  markSpotsPlaced,
  withAccidentSpot,
} from './accidentPin';
import { deleteHazardItem, getHazardItem, saveHazardItem } from './draftStore';
import { isHazardSending, resolveQueuedHazard, sendCapturedHazard } from './flushService';
import { getSheet, updateSheet } from './sheetStore';

/**
 * The spot as the map's draw hands it back. Not once it is waiting to send or on the map: that pin is
 * the one people are warned by, and a sheet that said it moved would be wrong about it. One the server
 * refused gives up its row, so *Post* sends where it was moved to and not where it was.
 */
export function keepDrawnSpot(reportId: string, shape: HazardShape): void {
  const report = getSheet()?.reports.find((r) => r.id === reportId);
  const was = report && accidentSpotOf(report.sheet);
  if (was && 'pinId' in was && !isHazardSending(was.pinId)) {
    if (accidentPinState(was, getHazardItem(was.pinId)) === 'refused') deleteHazardItem(was.pinId);
  }
  updateSheet((post) =>
    updateReport(post, reportId, (r) => {
      const spot = accidentSpotOf(r.sheet);
      const row = spot && 'pinId' in spot ? getHazardItem(spot.pinId) : null;
      const state = accidentPinState(spot, row);
      return state === 'waiting' || state === 'onMap' || state === 'refused'
        ? r
        : { ...r, sheet: drawAccidentSpot(r.sheet, shape, randomUUID) };
    }),
  );
}

/**
 * *Put it on the map now*, with signal or without: on the phone before anything goes out, then sent as
 * a hazard capture is. `null` when there is nothing to send. A refusal takes the row back, and the spot
 * stays on the sheet with the button beside it; *Post* won't try it again by itself.
 */
export async function putSpotOnMap(reportId: string): Promise<CapturedHazardOutcome | null> {
  const report = getSheet()?.reports.find((r) => r.id === reportId);
  const spot = report && accidentSpotOf(report.sheet);
  if (!report || spot === undefined || !('pinId' in spot)) return null;
  const state = accidentPinState(spot, getHazardItem(spot.pinId));
  if (state === 'onMap') return { kind: 'posted' };
  if (state === 'waiting') return { kind: 'kept', words: CAPTURE_OFFLINE_WORDS };
  const item = accidentPinFor(report.sheet, spot, Date.now());
  updateSheet((post) => markSpotsPlaced(post, reportId));
  const result = await sendCapturedHazard(item);
  const outcome: CapturedHazardOutcome =
    result === null
      ? { kind: 'kept', words: CAPTURE_OFFLINE_WORDS }
      : capturedHazardOutcome(result);
  if (outcome.kind === 'refused') deleteHazardItem(item.id);
  return outcome;
}

/**
 * Write the spots' rows as the Post goes, and mark them, on the open sheet too: it stays open when the
 * Post is refused, and *Post* pressed again must not bring back a pin its author has deleted since.
 * Synchronous, so no drain comes between the rows and the draft that names them.
 */
export function saveSpotsForPost(post: PostSheet, now: number): PostSheet {
  for (const pin of accidentPinsToSave(post, getHazardItem, isHazardSending, now))
    saveHazardItem(pin);
  updateSheet((open) => (open.draftId === post.draftId ? markSpotsPlaced(open) : open));
  return markSpotsPlaced(post);
}

/**
 * The pins an edit has for its Report to take, the spot sent first: it warns people whatever becomes of
 * the words, and without its Report it links to no story and outlives one taken down. One that can't go
 * now waits in the queue, and is attached if the edit is tried again.
 */
export async function sendSpotsForEdit(post: PostSheet, now: number): Promise<string[]> {
  const pins: string[] = [];
  for (const { sheet } of saveSpotsForPost(post, now).reports) {
    const spot = accidentSpotOf(sheet);
    if (spot === undefined) continue;
    if (!('pinId' in spot)) {
      pins.push(spot.hazardId);
      continue;
    }
    const sent = await resolveQueuedHazard(spot.pinId);
    if (sent.kind === 'sent') pins.push(sent.hazardId);
  }
  return pins;
}

/** Did the report go without a spot the server refused? It is on *Waiting to send*, with why. */
export function spotLeftOff(post: PostSheet): boolean {
  return post.reports.some((r) => {
    const spot = accidentSpotOf(r.sheet);
    const row = spot && 'pinId' in spot ? getHazardItem(spot.pinId) : null;
    return accidentPinState(spot, row) === 'refused';
  });
}

/**
 * *Remove*. A spot still waiting on this phone goes with the section; one going out now or on the map
 * stays there, because someone may be reading it, and the caller says so (`true`).
 */
export function removeAccidentSection(reportId: string): boolean {
  const report = getSheet()?.reports.find((r) => r.id === reportId);
  if (!report) return false;
  const spot = accidentSpotOf(report.sheet);
  let stays = spot !== undefined && !('pinId' in spot);
  if (spot !== undefined && 'pinId' in spot) {
    const row = getHazardItem(spot.pinId);
    const sent = row?.kind === 'hazard' && row.hazardId !== undefined;
    stays = row !== null && (sent || isHazardSending(spot.pinId));
    if (row !== null && !stays) deleteHazardItem(spot.pinId);
  }
  updateSheet((post) =>
    updateReport(post, reportId, (r) => {
      const sheet = withAccidentSpot(r.sheet, undefined);
      return {
        ...r,
        sheet: {
          ...sheet,
          scalars: { ...sheet.scalars, accident: undefined },
          touchedScalars: { ...sheet.touchedScalars, accident: true },
        },
      };
    }),
  );
  return stays;
}
