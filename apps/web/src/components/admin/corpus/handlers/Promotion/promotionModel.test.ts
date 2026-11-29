import { describe, expect, it } from 'vitest';

import { STORY_ZONE } from '../CorpusInspectorStory';
import { CRYSTAL_PIN, FAIRLEE_PIN, FAIRLEE_REFUSED, MOREY_PIN, rowOf } from './promotionFixtures';
import {
  lastWinterFacts,
  linePlace,
  offered,
  patternPath,
  pinBodyPath,
  promotionCardView,
  receiptOf,
  refusalsSaid,
  seasonLineView,
  seasonOfReport,
  shapeText,
} from './promotionModel';

describe('the season line (board 4.9)', () => {
  it('places an instant across November to March of its season, clamped (UTC)', () => {
    expect(linePlace(2025, Date.UTC(2025, 10, 1))).toBe(0);
    expect(linePlace(2025, Date.UTC(2026, 2, 31, 23))).toBeCloseTo(1, 1);
    expect(linePlace(2025, Date.UTC(2025, 7, 1))).toBe(0);
    expect(linePlace(2025, Date.UTC(2026, 5, 1))).toBe(1);
  });

  it('knows a report’s season by its July', () => {
    expect(seasonOfReport(Date.UTC(2026, 0, 9))).toBe(2025);
    expect(seasonOfReport(Date.UTC(2025, 11, 9))).toBe(2025);
    expect(seasonOfReport(Date.UTC(2025, 6, 1))).toBe(2025);
  });

  it('runs solid to the last confirmation and dotted to the season’s end', () => {
    const l = seasonLineView(rowOf(CRYSTAL_PIN), STORY_ZONE);
    expect(l.confirmations).toHaveLength(4);
    expect(l.lastConfirmed).toBe(l.confirmations.at(-1));
    expect(l.end).toBe(1);
    expect(l.archived).toBeNull();
    expect(l.aria).toBe('Reported 9 Jan; 4 confirmations');
  });

  it('stops where its votes archived it, and says so — never healed', () => {
    const l = seasonLineView(rowOf(FAIRLEE_PIN), STORY_ZONE);
    expect(l.archived?.words).toBe('Archived by votes · 18 Feb');
    expect(l.end).toBe(l.archived?.place);
    expect(l.aria).toMatch(/archived by votes 18 Feb$/);
  });

  it('starts at the report when nothing confirmed it', () => {
    const l = seasonLineView({
      ...rowOf(MOREY_PIN),
      line: { confirmations: [], healedAt: null, capped: false },
    });
    expect(l.lastConfirmed).toBe(l.reported);
  });
});

describe('a card', () => {
  it('draws the board’s facts, and No one voted it gone for no votes (GR50)', () => {
    const c = promotionCardView(rowOf(CRYSTAL_PIN), STORY_ZONE);
    expect(c).toMatchObject({
      kind: 'Gas hole',
      becomes: 'Gas hole',
      alsoPattern: 'Also a pattern · 2 of 4 winters',
      title: 'Crystal Lake · North cove',
      sub: 'Enfield NH · Point, 8 m radius',
    });
    expect(c.facts.map((f) => f.text)).toEqual([
      'Reported 9 Jan by Kate Donovan',
      '4 confirmed',
      'No one voted it gone',
    ]);
  });

  it('counts gone votes in amber, and drops a missing town and author', () => {
    const c = promotionCardView({
      ...rowOf(FAIRLEE_PIN),
      town: null,
      place: null,
      reported: { ...FAIRLEE_PIN.reported, by: null },
    });
    expect(c.title).toBe('Lake Fairlee');
    expect(c.sub).toBe('Line, 15 m buffer');
    expect(c.facts[0]?.text).toMatch(/^Reported \d+ Jan$/);
    expect(c.facts[2]).toEqual({ text: '1 voted it gone', tone: 'warn' });
  });

  it('words a shape with no size by its kind alone', () => {
    expect(shapeText({ kind: 'polygon', radiusMeters: null, bufferMeters: null })).toBe('Outline');
  });
});

describe('the item', () => {
  it('offers only what can allows, and says each refusal once', () => {
    expect(offered(CRYSTAL_PIN, 'promoteCandidate')).toBe(true);
    expect(offered(FAIRLEE_REFUSED, 'leaveHidden')).toBe(false);
    expect(refusalsSaid(FAIRLEE_REFUSED)).toEqual(['This pin was hidden since the pass opened.']);
  });

  it('says last winter in the console’s zone: when, how often confirmed, the last time', () => {
    expect(lastWinterFacts(CRYSTAL_PIN, STORY_ZONE)).toEqual({
      winter: '2025–26',
      reported: '9 Jan 2026',
      confirmed: '4 times · last 2 Mar',
      by: 'Kate Donovan',
    });
    expect(lastWinterFacts({ ...MOREY_PIN, confirms: 0, confirmations: [] }).confirmed).toBe(
      'Not yet',
    );
  });

  it('links the pattern in its lane and the pin’s lake on its Hazards tab', () => {
    expect(patternPath('hr1')).toBe('/admin/corpus?lane=recurrence&item=pattern%3Ahr1');
    expect(pinBodyPath('wb1')).toBe('/admin/body/wb1?tab=hazards');
  });

  it('raises each decision’s receipt in the present tense', () => {
    expect(
      receiptOf(CRYSTAL_PIN, { verb: 'promoteCandidate', type: 'gas_hole', note: '', reason: 'r' })
        .title,
    ).toBe('Crystal Lake’s pin becomes a known feature: Gas hole');
    expect(receiptOf(CRYSTAL_PIN, { verb: 'leaveHidden', reason: '' }).title).toBe(
      'Crystal Lake’s pin stays off the skater map',
    );
  });
});
