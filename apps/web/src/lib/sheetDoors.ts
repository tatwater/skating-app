/**
 * The doors onto the console (A10-5 / §10.1) as the route's search params: a lake (`?body=`), a
 * published Report to edit (`?edit=`), or nothing (a blank Post, the lake picked in the console).
 *
 * Web has fewer doors than the phone and that is the right answer, not a gap: there is no GPS fix
 * worth trusting at a desk, no local recording, and no draft queue (§10.3). What web has instead
 * is the **restore** — a reload lands back on the Post that was being written.
 *
 * Every door builds the same `PostSheet` through the pure model, as mobile's `sheetDoors` does;
 * this is only where the browser's facts are read.
 */

import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  accidentInputOf,
  openPostSheet,
  type PostSheet,
  postSheetForEdit,
  type ReportSheetState,
  resolveShowPutInDefault,
  sheetReducer,
  withoutPinnedEnd,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { type AccidentSpot, withSpot } from './accidentSpot';

export interface WebDoorParams {
  body?: string;
  edit?: string;
  /** A held skate from the person's watch (`?postSkate=`); opened by `openSkateDoor`, not here. */
  skate?: string;
}

/** Ids are minted here so the pure model never has to guess one. */
const mint = () => crypto.randomUUID();

/**
 * Build the sheet for the door. `null` when a door names something that is gone — a Report that was
 * deleted, or one that is not the viewer's to edit — which the route turns into a message rather
 * than a blank console.
 */
export async function openWebDoor(
  convex: ConvexReactClient,
  params: WebDoorParams,
  showPutInDefault: boolean | undefined,
  now: number,
): Promise<PostSheet | null> {
  const showPutIn = resolveShowPutInDefault(showPutInDefault);

  if (params.edit) {
    const reportId = params.edit as Id<'reports'>;
    const report = await convex.query(api.reports.get, { reportId }).catch(() => null);
    if (!report) return null;
    const { thinIceContext } = report;
    const words = await convex.query(api.posts.getForReport, { reportId }).catch(() => null);
    const body = await convex
      .query(api.waterBodies.get, { waterBodyId: report.waterBodyId })
      .catch(() => null);
    // Left out when it can't be read: the sheet then shows what was filed, and an edit leaves it alone.
    const access = await convex
      .query(api.accessAlerts.forReportEdit, { reportId })
      .catch(() => null);
    const spot = report.accident !== undefined ? await pinOf(convex, report) : null;
    const edit = postSheetForEdit(
      {
        reportId: report._id,
        waterBodyId: report.waterBodyId,
        ...(body?.available ? { bodyName: body.body.name } : {}),
        skateEndTime: report.skateEndTime,
        ...(report.skateStartTime !== undefined ? { skateStartTime: report.skateStartTime } : {}),
        ...(report.skateEndPrecision !== undefined
          ? { skateEndPrecision: report.skateEndPrecision }
          : {}),
        ...(report.observedFrom !== undefined ? { observedFrom: report.observedFrom } : {}),
        ...(report.sightings !== undefined ? { sightings: report.sightings } : {}),
        iceTypes: report.iceTypes,
        surfaceTags: report.surfaceTags,
        ...(report.skateQuality !== undefined ? { skateQuality: report.skateQuality } : {}),
        ...(report.suitability !== undefined ? { suitability: report.suitability } : {}),
        ...(report.iceThickness !== undefined ? { iceThickness: report.iceThickness } : {}),
        ...(thinIceContext !== undefined ? { thinIceContext } : {}),
        ...(report.accident !== undefined ? { accident: accidentInputOf(report.accident) } : {}),
        ...(report.snow !== undefined ? { snow: report.snow } : {}),
        ...(report.conditions !== undefined ? { conditions: report.conditions } : {}),
        ...(report.notes !== undefined ? { notes: report.notes } : {}),
        // Only one the author placed. A report without one stores its lake's middle, which the sheet drew as
        // a put-in out on the ice that nobody had set.
        ...(report.pointPlaced === true ? { point: report.point } : {}),
        ...(report.putInId !== undefined ? { putInId: report.putInId } : {}),
        ...(report.parkingAreaId !== undefined ? { parkingAreaId: report.parkingAreaId } : {}),
        ...(report.gettingOnNote !== undefined ? { gettingOnNote: report.gettingOnNote } : {}),
        ...(report.showPutIn !== undefined ? { showPutIn: report.showPutIn } : {}),
        photoIds: report.photoIds,
        hazardIds: report.hazardIdsCreated,
        ...(access ? { access } : {}),
      },
      words ? { postId: words.postId, title: words.title, body: words.body } : null,
      now,
      mint,
    );
    // Its spot is on the map already, so the section says so rather than asking for it again.
    return spot === null ? edit : { ...edit, reports: edit.reports.map((r) => withSpot(r, spot)) };
  }

  if (params.body) {
    // The id is whatever the address says, so only one the server knows as a lake goes on the sheet:
    // the rest open the blank Post, where a lake can be searched for. A read that fails was answered
    // (Convex refuses an id that isn't one). With no connection it doesn't fail, it waits, so a good
    // lake is never dropped for a bad network.
    const body = await convex
      .query(api.waterBodies.get, { waterBodyId: params.body as Id<'waterBodies'> })
      .catch(() => null);
    if (body?.available) {
      return openPostSheet(
        'body',
        { waterBodyId: params.body, bodyName: body.body.name, showPutIn },
        now,
        mint,
      );
    }
  }

  // The blank Post: the words lead and the lake is picked in the console (§4.3's picker, web's).
  return openPostSheet('page', { showPutIn }, now, mint);
}

/** The pin a published accident report put on the map, when it's still there to be read. */
async function pinOf(
  convex: ConvexReactClient,
  report: { hazardIdsCreated: Id<'hazards'>[] },
): Promise<AccidentSpot | null> {
  for (const hazardId of report.hazardIdsCreated) {
    const pin = await convex.query(api.hazards.get, { hazardId }).catch(() => null);
    if (pin?.wentThroughAt === undefined) continue;
    const { bbox } = pin;
    return {
      coord: { lat: (bbox.minLat + bbox.maxLat) / 2, lng: (bbox.minLng + bbox.maxLng) / 2 },
      key: hazardId,
      hazardId,
    };
  }
  return null;
}

/** The section added to a sheet, empty. An end time nobody chose goes (`withoutPinnedEnd`). */
export function addAccident(sheet: ReportSheetState): ReportSheetState {
  if (sheet.scalars.accident !== undefined) return sheet;
  return sheetReducer(withoutPinnedEnd(sheet), {
    type: 'setScalar',
    key: 'accident',
    value: { who: [] },
  });
}

/**
 * Does a restored sheet still answer this door? A `?body=` or `?edit=` the restore disagrees with
 * wins — **unless the author has touched it**. A URL is a door, not a command, and a door must
 * never destroy work: change the lake in the console, hand off to the map to draw a hazard, come
 * back, and the `?body=` in the address bar now names a lake the Post is no longer about. Rebuilding
 * there would throw away everything typed. A `dirty` create sheet therefore answers every create
 * door; only an untouched one is replaced.
 *
 * An edit is exempt from the leniency: a different `?edit=` is a different published Report, and
 * serving one Report's half-written edit under another's id would save it over the wrong row.
 */
export function restoreMatchesDoor(restored: PostSheet, params: WebDoorParams): boolean {
  if (params.edit !== undefined) {
    return restored.mode.kind === 'edit' && restored.mode.reportId === params.edit;
  }
  if (restored.mode.kind === 'edit') return false;
  // A skate: the draft already on it, or any touched one (the skate waits in *Which lake?*).
  if (params.skate !== undefined) {
    return restored.dirty || restored.reports.some((r) => r.activityId === params.skate);
  }
  if (restored.dirty) return true;
  // A blank door is answered by any draft but an untouched one its page filled a lake in on: opened
  // from no lake, the report starts on none.
  if (params.body === undefined) return restored.door !== 'body';
  return restored.reports.some((r) => r.sheet.waterBodyId === params.body);
}
