/**
 * Where the New report sheet sits over the page, and the hazard sheet that opens the same way: a
 * window with one gap above and below it, so it covers the top bar, and one at each side. A phone has
 * no room to inset it, so it takes the screen.
 */
export const SHEET_FRAME = 'inset-x-8 inset-y-5 max-md:inset-0';

/**
 * A frame's own box never scrolls: what's in it does. `overflow-hidden` only hides the scrollbar, and
 * a `scrollIntoView` or a focus inside still slid the whole sheet up, its title and Close off the top
 * with nothing a finger could drag to bring them back.
 */
export const SHEET_CLIP = 'overflow-clip';

/**
 * What scrolls inside a frame holds everything drawn in it (`relative`). Words kept for a screen
 * reader are placed absolutely, so in a scroller that isn't positioned they stay behind, measured
 * against the frame, and stretch it.
 */
export const SHEET_COLUMN =
  'relative flex min-h-0 flex-1 in-data-phone:scroll-pb-30 in-data-phone:flex-col in-data-phone:overflow-y-auto';

/**
 * The questions, which scroll by themselves beside the lake and with everything else on a phone. The room over
 * the first of them is a thing in the box and scrolls away: as the box's own padding it stayed, and an open
 * question's head stuck below it, over the first of its answers, with rows going by above it (D749).
 */
export const SHEET_QUESTIONS =
  "relative flex min-h-0 flex-1 flex-col gap-(--space-5_5) overflow-y-auto px-(--space-6) before:-mb-(--space-5_5) before:h-(--space-5) before:shrink-0 before:content-[''] in-data-phone:overflow-visible in-data-phone:px-(--space-4)";
