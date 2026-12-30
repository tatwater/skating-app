import { ACCIDENT_OUTCOME_LABELS, type Accident } from '@skating/core';
import { describe, expect, it } from 'vitest';
import { accidentStory, rescueToSave } from './accidentView';

const NOW = Date.UTC(2027, 0, 11, 15);
const NOON = Date.UTC(2027, 0, 9, 17);
const args = { authorName: 'Pat Example', timeZone: 'America/New_York', now: NOW };
const accident: Accident = {
  who: ['companion'],
  at: NOON,
  whyWeak: ['snow_cover'],
  gotOutNote: 'The rope.',
  rescue: { text: 'The Example Pond fire department', updatedAt: NOW },
};

describe('what happened, as it is read', () => {
  it('is who by the author’s first name, when, what they said, and when the rescue was added', () => {
    const story = accidentStory({ skateEndTime: NOON, accident }, args);
    expect(story).toMatchObject({
      lead: 'Someone in Pat’s group went through the ice.',
      when: 'Around noon on Saturday',
      rescueLine: 'Rescue details added Jan 11',
    });
    expect(story?.rows.map((r) => r.value ?? r.note)).toEqual([
      'Snow was hiding it',
      'The rope.',
      'The Example Pond fire department',
    ]);
  });

  it('says what they had with them, when they said', () => {
    const story = accidentStory(
      { skateEndTime: NOON, accident: { who: ['me'] }, thinIceContext: { gear: ['ice_claws'] } },
      args,
    );
    expect(story?.rows).toEqual([{ label: 'What they had with them', value: 'Ice claws' }]);
  });

  it('is nothing at all on a report without one', () => {
    expect(accidentStory({ skateEndTime: NOON }, args)).toBeNull();
  });

  it('reads the same whatever was said of how everyone is, on the author’s own page too', () => {
    const plain = accidentStory({ skateEndTime: NOON, accident }, args);
    for (const outcome of ['okay', 'hurt', 'serious'] as const) {
      const told = accidentStory(
        { skateEndTime: NOON, accident: { ...accident, outcome } as Accident },
        args,
      );
      expect(told).toEqual(plain);
      expect(JSON.stringify(told)).not.toContain(ACCIDENT_OUTCOME_LABELS[outcome]);
    }
  });

  it('says how everyone is first, once a moderator shows it', () => {
    const shown: Accident = { ...accident, outcome: 'hurt', outcomeShown: true };
    expect(accidentStory({ skateEndTime: NOON, accident: shown }, args)?.rows[0]).toEqual({
      label: 'How everyone is',
      value: ACCIDENT_OUTCOME_LABELS.hurt,
    });
  });

  it('says only the day without a time, and stands without a name yet', () => {
    const story = accidentStory(
      { skateEndTime: NOON, accident: { who: ['me'] } },
      { ...args, authorName: undefined },
    );
    expect(story).toEqual({
      lead: 'The author went through the ice.',
      when: 'On Saturday',
      rows: [],
    });
    expect(
      accidentStory({ skateEndTime: NOON, accident }, { ...args, authorName: undefined })?.lead,
    ).toBe('Someone in the author’s group went through the ice.');
  });
});

describe('who helped, saved later', () => {
  it('is the words, or nothing once they are cleared', () => {
    expect(rescueToSave('  A neighbor with a canoe ')).toBe('A neighbor with a canoe');
    expect(rescueToSave('  ')).toBeNull();
  });
});
