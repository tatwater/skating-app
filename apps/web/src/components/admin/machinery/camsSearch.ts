import { ID_SHAPE } from '../reads/readArgs';

/**
 * **Machinery › Lake cams' place in the URL**, validated, never trusted: `cam`, the selected camera;
 * `job`, one of the page's three crons, whose runs are open (Health's rows for them land here). Anything
 * else is dropped.
 */

export const LAKE_CAM_JOBS = [
  'check lake cams',
  'erase old youtube data',
  'erase old camera pictures',
] as const;
export type LakeCamJob = (typeof LAKE_CAM_JOBS)[number];

export type CamsSearch = { cam?: string; job?: LakeCamJob };

/** The route's `validateSearch`. */
export function validateCamsSearch(raw: Record<string, unknown>): CamsSearch {
  const cam = typeof raw.cam === 'string' ? raw.cam.trim() : '';
  const job = LAKE_CAM_JOBS.find((j) => j === raw.job);
  return { ...(ID_SHAPE.test(cam) && { cam }), ...(job !== undefined && { job }) };
}

export const CAMS_PATH = '/admin/machinery/lake-cams';
/** The page opened on one camera: the way back from wherever it's edited. */
export const camsHref = (cam: string): string => `${CAMS_PATH}?${new URLSearchParams({ cam })}`;
