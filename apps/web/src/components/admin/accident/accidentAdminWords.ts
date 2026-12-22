/** The console's words around an accident report (D501). The section's own are core's. */
export const ACCIDENT_ADMIN_WORDS = {
  who: 'Who went in',
  /** The sheet's own answers say *me* and *my group*, which are the author's to say. */
  author: 'The author',
  companion: 'Someone in their group',
  both: 'The author and someone in their group',
  when: 'When',
  outcome: 'How everyone is',
  /** Said outright, so nobody repeats it to a reader. */
  outcomeStaffOnly: 'Readers never see this answer.',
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
} as const;
