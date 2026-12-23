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
  accidentSheet,
  openPostSheet,
  type PostSheet,
  postSheetForEdit,
  type ReportSheetState,
  resolveShowPutInDefault,
  sheetReducer,
  updateReport,
  withoutPinnedEnd,
} from '@skating/core';
import type { ConvexReactClient } from 'convex/react';
import { type AccidentSpot, withSpot } from './accidentSpot';

export interface WebDoorParams {
  body?: string;
  name?: string;
  edit?: string;
  /** *Someone went through the ice* opened it: a new report that starts on that section (D503). */
  accident?: true;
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
        point: report.point,
        ...(report.putInId !== undefined ? { putInId: report.putInId } : {}),
        ...(report.showPutIn !== undefined ? { showPutIn: report.showPutIn } : {}),
        photoIds: report.photoIds,
        hazardIds: report.hazardIdsCreated,
      },
      words ? { postId: words.postId, title: words.title, body: words.body } : null,
      now,
      mint,
    );
    // Its spot is on the map already, so the section says so rather than asking for it again.
    return spot === null ? edit : { ...edit, reports: edit.reports.map((r) => withSpot(r, spot)) };
  }

  if (params.body) {
    let bodyName = params.name;
    if (bodyName === undefined) {
      const body = await convex
        .query(api.waterBodies.get, { waterBodyId: params.body as Id<'waterBodies'> })
        .catch(() => null);
      if (body?.available) bodyName = body.body.name;
    }
    const post = openPostSheet(
      'body',
      { waterBodyId: params.body, ...(bodyName !== undefined ? { bodyName } : {}), showPutIn },
      now,
      mint,
    );
    return params.accident ? startedOnAccident(post) : post;
  }

  // The blank Post: the words lead and the lake is picked in the console (§4.3's picker, web's).
  const post = openPostSheet('page', { showPutIn }, now, mint);
  return params.accident ? startedOnAccident(post) : post;
}

/** A fresh Post whose Report opens as core's accident sheet: that section, and the rest folded. */
function startedOnAccident(post: PostSheet): PostSheet {
  return {
    ...post,
    reports: post.reports.map((r) => {
      const { showPutIn } = r.sheet.scalars;
      return {
        ...r,
        sheet: accidentSheet(
          r.sheet.openedAtMs,
          r.sheet.waterBodyId,
          showPutIn !== undefined ? { showPutIn } : {},
        ),
      };
    }),
  };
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

/**
 * *Someone went through the ice* pressed on a lake while a report is already being written: the
 * draft keeps everything it has and gains the section, on that lake's Report when it has one and on
 * a new one after the rest when it doesn't. `opened` is what the door would have opened on its own.
 * Answers the Report to show, and whether the section is new to it.
 */
export function joinAccident(
  kept: PostSheet,
  opened: PostSheet,
): { post: PostSheet; reportId: string; added: boolean } {
  const incoming = opened.reports[0] as PostSheet['reports'][number];
  const lake = incoming.sheet.waterBodyId;
  const there =
    lake === undefined
      ? kept.reports[0]
      : (kept.reports.find((r) => r.sheet.waterBodyId === lake) ??
        // The only Report, with no lake yet, takes this one: nothing was said about another.
        (kept.reports.length === 1 &&
        kept.reports[0]?.sheet.waterBodyId === undefined &&
        kept.reports[0]?.coord === undefined
          ? kept.reports[0]
          : undefined));
  if (there === undefined) {
    return {
      post: { ...kept, reports: [...kept.reports, incoming], dirty: true },
      reportId: incoming.id,
      added: true,
    };
  }
  if (there.sheet.scalars.accident !== undefined) {
    return { post: kept, reportId: there.id, added: false };
  }
  const post = updateReport(kept, there.id, (r) => ({
    ...r,
    ...(r.sheet.waterBodyId === undefined && incoming.bodyName !== undefined
      ? { bodyName: incoming.bodyName }
      : {}),
    sheet: addAccident(
      lake !== undefined && r.sheet.waterBodyId === undefined
        ? sheetReducer(r.sheet, { type: 'setBody', waterBodyId: lake })
        : r.sheet,
    ),
  }));
  return { post, reportId: there.id, added: true };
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
  // *Someone went through the ice* joins the draft already going (`joinAccident`), if it's anyone's work.
  if (params.accident) return restored.dirty;
  if (params.body === undefined) return true;
  if (restored.dirty) return true;
  return restored.reports.some((r) => r.sheet.waterBodyId === params.body);
}
