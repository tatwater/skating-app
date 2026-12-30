import {
  ACCIDENT_OUTCOME_ROW,
  ACCIDENT_OUTCOME_WORDS,
  ACCIDENT_OUTCOMES,
  type Accident,
  accidentLead,
  accidentRows,
  accidentStoryRows,
  rescueAddedLine,
} from '@skating/core';
import { describe, expect, it } from 'vitest';

import { BOARD_NOW } from '../panels/panelFixtures';
import { ACCIDENT, OFF_ICE, RESCUE, ZONE } from './accidentFixtures';
import { accidentStory } from './accidentStoryModel';

const at = {
  skateEndTime: OFF_ICE,
  authorName: 'Pat Example' as string | null,
  timeZone: ZONE,
  now: BOARD_NOW,
};

describe('what happened, in words', () => {
  it('is core’s lead, time, rows and rescue date, by the author’s first name', () => {
    const { outcome: _staffs, ...shown } = { ...ACCIDENT, rescue: RESCUE };
    const story = accidentStory({ ...ACCIDENT, rescue: RESCUE }, at);
    expect(story).toEqual({
      lead: accidentLead(['companion'], 'Pat'),
      when: expect.stringMatching(/1 PM on Friday/),
      spot: null,
      rows: accidentRows(shown),
      rescueLine: rescueAddedLine(RESCUE.updatedAt, ZONE, RESCUE.updatedAt),
      rescue: RESCUE.text,
    });
  });

  it('leaves out what wasn’t told', () => {
    const story = accidentStory({ who: ['me'] }, at);
    expect(story).toMatchObject({ rows: [], rescueLine: null, rescue: null });
    expect(story.when).not.toBe('');
  });

  it('says where, and what they had with them, when the report does', () => {
    const spot = { hazardId: 'h1', place: 'North Cove' };
    const story = accidentStory({ who: ['me'] }, { ...at, gear: ['flotation'], spot });
    expect(story.spot).toEqual(spot);
    expect(story.rows).toEqual([{ label: 'What they had with them', value: 'Flotation' }]);
  });

  it('starts with a capital whoever wrote it, a deleted account’s report included', () => {
    expect(accidentStory({ who: ['me'] }, { ...at, authorName: null }).lead).toMatch(
      /^The author /,
    );
    expect(accidentStory({ who: ['me'] }, { ...at, authorName: 'pat' }).lead).toMatch(/^Pat /);
  });

  it('reads the same whatever was said about how everyone is, and with nothing said', () => {
    const { outcome: _none, ...unsaid } = { ...ACCIDENT, rescue: RESCUE } as Accident;
    const plain = accidentStory(unsaid, at);
    for (const outcome of ACCIDENT_OUTCOMES) {
      expect(accidentStory({ ...unsaid, outcome }, at)).toEqual(plain);
    }
  });

  it('says how everyone is first, once a moderator shows it', () => {
    const shown: Accident = { ...ACCIDENT, outcome: 'hurt', outcomeShown: true };
    expect(accidentStory(shown, at).rows).toEqual(accidentStoryRows(shown));
    expect(accidentStory(shown, at).rows[0]).toEqual({
      label: ACCIDENT_OUTCOME_ROW,
      value: ACCIDENT_OUTCOME_WORDS.hurt,
    });
  });
});
