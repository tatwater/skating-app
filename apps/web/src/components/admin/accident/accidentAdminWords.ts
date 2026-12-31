/** The console's words around an accident report (D503). The section's own are core's. */
export const ACCIDENT_ADMIN_WORDS = {
  who: 'Who went in',
  /** The sheet's own answers say *me* and *my group*, which are the author's to say. */
  author: 'The author',
  companion: 'Someone in their group',
  both: 'The author and someone in their group',
  when: 'When',
  /** The author moved it after it went on the map. */
  spotMoved: 'Spot moved',
  /** Said outright, so nobody repeats it to a reader. */
  outcomeStaffOnly: 'Readers don’t see this answer.',
  outcomeShown: 'Readers see this on the report.',
  notSaid: 'Not said',
  failed: 'What happened couldn’t be read.',
  reason: 'Reason, if there is one · kept in the audit log',
  clear: 'Clear the rescue words',
  clearBody:
    'What the author wrote under Who helped comes off the report. The rest of the report stays up, and the author can write something new there.',
  clearDone: 'Rescue words cleared',
  clearRefused: 'Rescue words not cleared',
  strip: 'Take it out of the strip',
  stripBody:
    'It stops leading Latest, and the lake’s page stops mentioning it. The report stays up, still marked, in its own place in the list.',
  stripDone: 'Taken out of the strip',
  stripRefused: 'Not taken out of the strip',
  show: 'Show how everyone is',
  /** What readers will read, in the words they'll read it in. */
  showBody: (words: string) =>
    `Anyone reading the report will see “${words}” under What happened. No alert or email goes out. If the author changes their answer, it comes off again.`,
  showGrave: 'Make sure the family already knows.',
  showReason: 'How it helps the community · kept in the audit log',
  showDone: 'Showing how everyone is',
  showRefused: 'Not showing how everyone is',
  hide: 'Stop showing how everyone is',
  hideBody: 'It comes off the report. Anyone who has read it already has read it.',
  hideDone: 'Stopped showing how everyone is',
  hideRefused: 'Still showing how everyone is',
} as const;
