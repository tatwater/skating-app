import { ACCIDENT_MARK } from '@skating/core';

/**
 * The web's own words around an accident report (D503). What the section asks, the marks and the
 * lines on a card or a page are core's (`accident.ts`); these are the few a screen adds: buttons, a
 * toast, a line about where something went.
 */
export const ACCIDENT_WEB_WORDS = {
  /** The report sheet's row before anything is added, and its button (D784). The phone app has core's. */
  row: 'Did someone fall through the ice?',
  add: 'Incident debrief',
  /** On the spot's own small map, and the button that opens it. */
  pickSpot: 'Pick the spot',
  moveSpot: 'Move it',
  spotDone: 'Done',
  /** Moving one that's on the map already: what that does, before they do it. */
  moveQuiet:
    'No alert goes out when you move it. It keeps the time it happened, and its page will say it was moved.',
  movePicked: 'Got the new spot.',
  moved: 'Saved. The spot is where you put it now.',
  moveFailed: 'That didn’t save. Check your connection and try again.',
  /** A pin outlives the section that made it. */
  pinStays: 'The spot you put on the map stays there.',
  pinFailed: 'That spot didn’t reach the map. Check your connection and try again.',
  /** The report went, and its pin was refused. */
  pinLeftOff:
    'Your report is up, but the spot isn’t on the map. You can add it from the lake’s page with Report a hazard.',
  /** The section joined a report already being written. */
  joined: 'You already had a report going, so this went in with it.',
  /** *Save it for later*, done. */
  saved: 'Saved on this device for up to a week. New report brings it back.',
  /** The dialog's way back when the report is already published, so there's no draft to keep. */
  keepWriting: 'Keep writing',
  /** In a name's place, on a report whose author has left. */
  unnamedAuthor: 'the author',
  /** The author's rescue words, on their own report. */
  rescueChange: 'Change it',
  rescueSave: 'Save',
  rescueCancel: 'Cancel',
  rescueFailed: 'That didn’t save. Try again.',
  /** After the question on a lake's page: the way into the report sheet's section. */
  report: 'Report it',
  /** Where they went through, on the report: its label, and the way to it on the lake's map. */
  where: 'Where',
  seeSpot: 'See the spot on the map',
  /** The strip. */
  hide: 'Hide',
} as const;

/** The mark on a bounty's candidate report, which carries only what its row needs. */
export function accidentMarkOf(report: { _id: string; wentThrough?: true }): string | null {
  return report.wentThrough === true ? ACCIDENT_MARK : null;
}
