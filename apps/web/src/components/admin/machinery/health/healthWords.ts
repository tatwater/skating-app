/**
 * **Health's words** (board 6.0), as this design keeps them: the head, the five sections' titles and
 * the read failures' toasts. No decision number, section or phase token, no dollars, and nothing that
 * says or implies the ice is safe (D3): every reading here is about a job.
 *
 * PLACEHOLDER (B01-8e-2 seams): the titles only. W8 owns this file and adds the sub-lines, the
 * callouts and every row's words.
 */

export const HEALTH = 'Health';

/** The five sections, in the page's order (the board's titles; *Quotas & spend* loses its spend). */
export const HEALTH_SECTIONS = {
  needsALook: 'Needs a look',
  failures: 'Failures · last 7 days',
  heartbeats: 'Heartbeats',
  quotas: 'Quotas',
  everyJob: 'Every job',
} as const;
export type HealthSectionId = keyof typeof HEALTH_SECTIONS;

/** The page's reads, failed: each a toast with *Try again*. */
export const WEEK_FAILED = 'Couldn’t load the last seven days';
export const METERS_FAILED = 'Couldn’t load the quotas';
