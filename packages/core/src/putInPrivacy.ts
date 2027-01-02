/**
 * The per-report put-in opt-out (Phase 04 decision #7) and the profile default it remembers.
 *
 * A report always names its water body; what this governs is the **precise spot** — the pin the map
 * draws from `reports.point`, and, for a report published from a recorded track, whether the ends of
 * that path are clipped near the shore (D58's put-in-gated clipping reads the same flag), and whether
 * a photo nobody picked a spot for, taken near there, keeps its place for other people (D746). All are
 * "hide a marker, never scrub a location" (the schema note on `reports.showPutIn`): the coarse place
 * label stays, the report stays public, only the launch stops being pinpointed.
 *
 * The opt-out shipped server-side in Phase 04 with no client control, so until 2026-09-20 no skater
 * could set it and the clipping never fired — the deferred-register audit's one privacy finding.
 * The switch lives on the report form (the choice is per report), and the profile remembers the
 * last choice as the default for the next one (`profiles.showPutInDefault`), the way the other
 * privacy switches persist rather than asking every time.
 *
 * Copy lives here, not in either app, for the same reason as `trackPrivacy.ts`: one promise, two
 * surfaces, and they must not describe it differently.
 */

/** Section heading on the settings surfaces. */
export const SHOW_PUT_IN_HEADING = 'Put-ins on your reports';

/** The switch's label — on the report form and on settings. "On" means shown, matching the field. */
export const SHOW_PUT_IN_LABEL = 'Display where I got on the ice';

/**
 * What the switch does and doesn't do, on the report form. More can be hidden than it says (with no launch
 * or path, a lot or not, every spot the app placed; a photo near a place since taken off; a spot picked before
 * the app kept who picked it), never less. The privacy notice has the rest.
 */
export const SHOW_PUT_IN_EXPLAINER =
  "Turn this off for private property, or a launch you'd rather not advertise. Your report still names the lake, but other people won't see where you got on or parked, the ends of your path, or where photos near those were taken. A spot you pick yourself for a photo still shows.";

/** Posting a new report remembers the switch. Changing one that's up is about that report alone. */
export const SHOW_PUT_IN_REMEMBERED = 'We’ll remember this for your next report.';

/** The words by the switch on a new report, or on one being changed. */
export const showPutInExplainer = (editing: boolean): string =>
  editing ? SHOW_PUT_IN_EXPLAINER : `${SHOW_PUT_IN_EXPLAINER} ${SHOW_PUT_IN_REMEMBERED}`;

/** Under the switch while it's off, where the words above are only a tip: a tip is easy to miss. */
export const SHOW_PUT_IN_OFF_LINE =
  "Other people won't see where you got on, or where photos near there were taken.";

/**
 * Under the switch while it's off: what they found at the launch is still filed under that launch, for the
 * next skater, with its day and the part of it, and without their name or the hour.
 */
export const SHOW_PUT_IN_OFF_NOTE =
  'If you say what you found at the launch, that part still goes on the lake’s page, under that launch. It says the day and the part of it, like “Tuesday morning”, not the exact time or your name.';

/** The settings-page framing of the same default. */
export const SHOW_PUT_IN_SETTING_EXPLAINER =
  'The starting position of the switch on your next report. Each report keeps its own setting; changing this never touches reports you have already posted.';

/**
 * The remembered default, from the profile field. Unset means shown — the same default the stored
 * report field has, so a profile from before the setting existed behaves as it always did.
 */
export function resolveShowPutInDefault(stored: boolean | undefined): boolean {
  return stored !== false;
}
