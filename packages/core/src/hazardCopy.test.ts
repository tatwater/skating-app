import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ALSO_A_KNOWN_FEATURE,
  answeredAgainWords,
  BODY_FEATURE_CAVEAT,
  CROSSING_PAST_MESSAGE,
  confirmerClause,
  confirmerSummary,
  confirmRequestPrompt,
  consensusSummary,
  crossingOffMapBadge,
  crossingOffMapNote,
  disputedNote,
  duplicateNudge,
  earlierAnswerLine,
  evidenceClause,
  expiredCrossingNote,
  FOOTPRINT_IS_APPROXIMATE,
  FUTURE_HAZARD_MESSAGE,
  freshnessLabel,
  givenAnswerNote,
  hazardDayRefusal,
  hazardReportedBy,
  hazardReporter,
  hazardTags,
  hazardTypeLabel,
  healingBadge,
  healingNote,
  healingTag,
  holdingAnswers,
  indefiniteArticle,
  lastSeenClause,
  NO_ALERT_IS_NOT_ALL_CLEAR,
  NO_KNOWN_HAZARDS,
  NO_KNOWN_HAZARDS_SHORT,
  nobodyElseClause,
  ownAnswerLine,
  passedVerdictLabel,
  relativeWhen,
  reportAnswerWords,
  STALE_HAZARD_MESSAGE,
  STAYS_UP,
  saysLastSeen,
  stalenessCaveat,
  staysUpLine,
  UNREPORTED_HAZARDS_POSSIBLE,
  verdictHelp,
  verdictLabel,
  warningHeadline,
} from './hazardCopy';
import type { HazardFreshness } from './hazardDecay';
import {
  confirmThresholdFor,
  HAZARD_LIFECYCLE_PHASES,
  HAZARD_VERDICTS,
  type HazardLifecyclePhase,
  type HazardVerdict,
  isUnconfirmed,
} from './hazardLifecycle';
import { describeNotification } from './notifications';
import { PASSED_VERDICTS } from './reportSheet';
import { HAZARD_TYPES, type HazardType, isPassageMarker } from './types';

const FRESHNESSES: HazardFreshness[] = ['fresh', 'aging', 'stale'];
/**
 * **Iterated from the vocabulary, never hand-listed.** This array used to be a hand-written copy that
 * stopped at three while `HazardVerdict` grew a fourth, so the tests below claimed to cover "every
 * verdict" and covered all but the newest one — the one that most needed checking. Reading
 * `HAZARD_VERDICTS` means the next addition is covered the day it lands.
 */
const VERDICTS: readonly HazardVerdict[] = HAZARD_VERDICTS;

describe('coverage', () => {
  it('labels every hazard type without falling back to the raw key', () => {
    for (const type of HAZARD_TYPES) {
      const label = hazardTypeLabel(type);
      expect(label.length, type).toBeGreaterThan(0);
      expect(label, type).not.toContain('_');
    }
  });

  it('has a staleness caveat for every type', () => {
    for (const type of HAZARD_TYPES) {
      expect(stalenessCaveat(type).length, type).toBeGreaterThan(20);
    }
  });

  it('labels every verdict for every type', () => {
    for (const type of HAZARD_TYPES) {
      for (const verdict of VERDICTS) {
        expect(verdictLabel(verdict, type).length, `${type}/${verdict}`).toBeGreaterThan(0);
        expect(verdictHelp(verdict, type).length, `${type}/${verdict}`).toBeGreaterThan(0);
      }
    }
  });

  it('preserves the collapsed slash-pair vocabulary in labels', () => {
    expect(hazardTypeLabel('open_water')).toContain('lead');
    expect(hazardTypeLabel('ice_heave')).toContain('buckling');
    expect(hazardTypeLabel('spring_current')).toContain('current');
  });
});

/**
 * The core D3 guard. Descriptive copy — the sentences *we* write about the state of a hazard — must
 * never contain a reassurance. (Verdict button labels are excluded on purpose: "Fully healed" is
 * the *skater's* assertion that they are making, not ours about the ice.)
 */
describe('never asserts safety (D3)', () => {
  const REASSURING = [
    /\bsafe\b/i,
    /\ball[- ]clear\b/i,
    /\bskateable\b/i,
    /\bgone\b/i,
    /\bfine\b/i,
    /\bno longer a hazard\b/i,
  ];

  function assertNoReassurance(text: string, context: string) {
    for (const pattern of REASSURING) {
      expect(pattern.test(text), `${context}: "${text}" matched ${pattern}`).toBe(false);
    }
  }

  it('holds for every freshness label', () => {
    for (const freshness of FRESHNESSES) {
      assertNoReassurance(freshnessLabel(freshness), `freshnessLabel(${freshness})`);
    }
  });

  it('holds for every staleness caveat — including the types that genuinely refreeze', () => {
    for (const type of HAZARD_TYPES) {
      assertNoReassurance(stalenessCaveat(type), `stalenessCaveat(${type})`);
    }
  });

  it('holds for healing notes — "healed" must never read as "safe"', () => {
    for (const type of HAZARD_TYPES) {
      assertNoReassurance(healingNote(type), `healingNote(${type})`);
    }
  });

  it('holds for on-ice prompts and warnings', () => {
    for (const type of HAZARD_TYPES) {
      assertNoReassurance(confirmRequestPrompt(type), `confirmRequestPrompt(${type})`);
      assertNoReassurance(warningHeadline(type, 100), `warningHeadline(${type})`);
    }
  });

  it('holds for the standing caveats', () => {
    assertNoReassurance(FOOTPRINT_IS_APPROXIMATE, 'FOOTPRINT_IS_APPROXIMATE');
    assertNoReassurance(BODY_FEATURE_CAVEAT, 'BODY_FEATURE_CAVEAT');
    assertNoReassurance(UNREPORTED_HAZARDS_POSSIBLE, 'UNREPORTED_HAZARDS_POSSIBLE');
  });
});

describe('staleness caveats say what the hazard probably became', () => {
  // The single most important sentence in the app: a decayed open-water pin must read as "probably
  // thin ice now", not as "probably gone".
  it('tells the skater a refrozen lead is thin ice', () => {
    expect(stalenessCaveat('open_water')).toMatch(/thin ice/i);
  });

  // Research §5, sign-flip 1 — the "overnight-ice trap" that killed people in 2013.
  it('warns that cold does not fix thawed/rotten ice', () => {
    const caveat = stalenessCaveat('thawed_rotten');
    expect(caveat).toMatch(/cold/i);
    expect(caveat).toMatch(/does not fix|overnight|gives way/i);
  });

  // Research §5, sign-flip 2 — ridges escalate in a thaw rather than quietly persisting.
  it('warns that a warm spell can open a ridge into water', () => {
    expect(stalenessCaveat('pressure_ridge')).toMatch(/warm|open/i);
  });

  it('describes permanent features as permanent, not as old news', () => {
    for (const type of ['spring_current', 'gas_hole', 'reef_hole'] as const) {
      expect(stalenessCaveat(type), type).toMatch(/permanent|every season/i);
    }
  });
});

/**
 * The two kinds share four stored answers, and one of them means opposite things: `healing_unsafe` is a danger
 * that has healed some, or a crossing that has gotten worse. A crossing somebody warned about once read
 * "Reported healing" to every other skater.
 */
describe('a crossing never speaks a danger’s words, nor a danger a crossing’s', () => {
  const STATES = ['none', 'healing_unsafe', 'disputed'] as const;
  /** Only a crossing can be disputed. */
  const phasesOf = (type: HazardType) =>
    HAZARD_LIFECYCLE_PHASES.filter((phase) => isPassageMarker(type) || phase !== 'disputed');
  const title = (type: HazardType, phase: HazardLifecyclePhase) =>
    describeNotification({
      id: 'n1',
      createdAt: 0,
      type: 'hazard_confirmation',
      target: { id: 'h', available: true },
      body: { id: 'b', name: 'Lake Morey' },
      phase,
      ...(isPassageMarker(type) ? { crossing: true } : {}),
    }).title;
  /** Everything that can be said of one, whatever has been answered about it. */
  const said = (type: HazardType) => [
    ...STATES.map((state) => stalenessCaveat(type, state)),
    healingNote(type),
    healingBadge(type),
    healingTag(type),
    ...VERDICTS.map((v) => verdictHelp(v, type)),
    ...VERDICTS.map((v) => verdictLabel(v, type)),
    ...PASSED_VERDICTS.map((v) => passedVerdictLabel(v, type)),
    ...phasesOf(type).map((phase) => title(type, phase)),
    ...VERDICTS.map((v) => ownAnswerLine(v, type, { day: 'today', isAuthor: false, more: 2 })),
  ];

  it('no word of getting better for a crossing, and none that somebody can still get over', () => {
    for (const words of said('ridge_crossing')) {
      expect(words).not.toMatch(/\bheal|better|improv|not safe|still there/i);
      expect(words).not.toMatch(/passable|crossable|\bcan (still )?(cross|get across)/i);
    }
    expect(healingNote('ridge_crossing')).toBe(
      'Reported dicey: the last skater who looked says this crossing has gotten worse.',
    );
    expect(healingBadge('ridge_crossing')).toBe('Reported dicey');
    expect(healingTag('ridge_crossing')).toBe('Dicey');
    const type = 'ridge_crossing';
    expect(hazardTags({ type, healingState: 'healing_unsafe', provisional: true })).toEqual([
      'Dicey',
      'Unconfirmed',
    ]);
    expect(hazardTags({ type, healingState: 'disputed' })).toEqual(['Disputed']);
    expect(hazardTags({ type, healingState: 'none', provisional: false })).toEqual([]);
    expect(title('ridge_crossing', 'healing_unsafe')).toBe(
      'A skater says the crossing you marked on Lake Morey looks dicey now',
    );
    expect(title('ridge_crossing', 'archived')).toBe(
      'Skaters say there’s no crossing where you marked one on Lake Morey, so it’s off the map',
    );
  });

  it('a danger keeps the words it had', () => {
    for (const type of HAZARD_TYPES.filter((t) => !isPassageMarker(t))) {
      for (const words of said(type)) expect(words).not.toMatch(/dicey|you marked/i);
      expect(healingBadge(type)).toBe('Reported healing');
      expect(healingTag(type)).toBe('Healing');
      expect(healingNote(type)).toMatch(/^Reported healing/);
      expect(PASSED_VERDICTS.map((v) => passedVerdictLabel(v, type))).toEqual([
        'Still there',
        'Healing, not safe',
        'Fully healed',
        "Didn't look",
      ]);
      // What was last said of it changes nothing about what an old one may have become.
      for (const state of STATES) expect(stalenessCaveat(type, state)).toBe(stalenessCaveat(type));
      expect(title(type, 'healing_unsafe')).toBe(
        'Skaters say your hazard on Lake Morey is healing but not safe yet',
      );
    }
  });

  it('an aged crossing isn’t said to have been gotten across by somebody who said it looked worse', () => {
    expect(stalenessCaveat('ridge_crossing')).toContain('Someone got across when this was seen');
    expect(stalenessCaveat('ridge_crossing', 'healing_unsafe')).not.toContain('got across');
    expect(stalenessCaveat('ridge_crossing', 'disputed')).not.toContain('got across');
  });
});

describe('an answer quoted in the report sheet', () => {
  it('is in the words of the sheet’s own button, for every answer it has one for', () => {
    for (const type of HAZARD_TYPES)
      for (const v of PASSED_VERDICTS.filter((said) => said !== 'didnt_look'))
        expect(earlierAnswerLine(v, type, 'today')).toBe(
          `You answered “${passedVerdictLabel(v, type)}” today.`,
        );
  });

  it('and one the sheet has no button for, in the words of the page that has', () => {
    expect(earlierAnswerLine('never_existed', 'thin_ice', 'Thursday')).toBe(
      `You answered “${verdictLabel('never_existed', 'thin_ice')}” on Thursday.`,
    );
  });

  it('a hazard’s own page keeps the words of its own', () => {
    for (const type of HAZARD_TYPES)
      for (const v of VERDICTS)
        expect(ownAnswerLine(v, type, { day: 'today', isAuthor: false, more: 1 })).toContain(
          `“${verdictLabel(v, type)}”`,
        );
  });
});

describe('ridge_crossing relabeling (research §4)', () => {
  it('relabels all three verdicts as passage language', () => {
    expect(verdictLabel('still_there', 'ridge_crossing')).toBe('I got across here');
    expect(verdictLabel('healing_unsafe', 'ridge_crossing')).toBe('Crossing looks dicey now');
    expect(verdictLabel('fully_healed', 'ridge_crossing')).toBe('Ridge closed here');
  });

  it('never says anyone can cross: only what somebody did, and when (D3)', () => {
    const said = [
      ...VERDICTS.flatMap((v) => [
        verdictLabel(v, 'ridge_crossing'),
        verdictHelp(v, 'ridge_crossing'),
      ]),
      verdictLabel('never_existed', 'ridge_crossing'),
      stalenessCaveat('ridge_crossing'),
      disputedNote(),
      expiredCrossingNote(),
      crossingOffMapNote({ ridgeGone: true }),
    ];
    for (const words of said)
      expect(words).not.toMatch(
        /passable|crossable|(?<!(that|says) anyone )\bcan (still )?(cross|get across)/i,
      );
  });

  it('leaves danger types on the danger labels', () => {
    expect(verdictLabel('still_there', 'open_water')).toBe('Still here');
    expect(verdictLabel('healing_unsafe', 'pressure_ridge')).toBe('Healing — still unsafe');
  });

  it('is the only type that gets relabeled', () => {
    for (const type of HAZARD_TYPES) {
      const relabeled = verdictLabel('still_there', type) !== 'Still here';
      expect(relabeled, type).toBe(type === 'ridge_crossing');
    }
  });

  // The help text has to invert with the label. Its `fully_healed` verdict means "the crossing is
  // gone", so it must NOT fall through to the danger copy ("only if what was reported is truly gone"),
  // which on a passage marker would tell someone at a closed crossing to leave the stale marker up.
  it('gives the help text its own passage-marker wording for all three verdicts', () => {
    const danger = new Set([
      verdictHelp('still_there', 'open_water'),
      verdictHelp('healing_unsafe', 'open_water'),
      verdictHelp('fully_healed', 'open_water'),
    ]);
    for (const verdict of VERDICTS) {
      expect(danger.has(verdictHelp(verdict, 'ridge_crossing')), verdict).toBe(false);
    }
  });

  it('help text for retiring a crossing describes it closing, not the ice being sound', () => {
    const help = verdictHelp('fully_healed', 'ridge_crossing');
    expect(help).toMatch(/closed|no longer a way across/i);
    expect(help).not.toMatch(/sound/i);
    expect(help).toMatch(/two|retire/i);
  });
});

describe('the destructive verdict names its consequence', () => {
  // "Fully healed" is the only verdict that retires a pin for everyone, so its help text has to
  // make that cost visible before the tap, not after.
  it('tells the skater that two of these retire the marker', () => {
    expect(verdictHelp('fully_healed', 'open_water')).toMatch(/two|retire/i);
  });

  // D3: retiring a hazard is a claim about the hazard, never about the ice. The copy says the
  // reported thing is gone (and warns that snow can hide it), never that the ice is sound or safe.
  it('says the hazard is gone, never that the ice is sound', () => {
    for (const type of HAZARD_TYPES) {
      const help = verdictHelp('fully_healed', type);
      expect(help, type).not.toMatch(/\b(sound|safe|solid|good to go)\b/i);
    }
    expect(verdictHelp('fully_healed', 'open_water')).toMatch(
      /truly gone, not just hidden under snow/,
    );
  });

  it('explains that a healing verdict keeps the pin up', () => {
    expect(verdictHelp('healing_unsafe', 'open_water')).toMatch(/stays|next skater/i);
  });
});

describe('healing notes name what a healed hazard becomes', () => {
  it('warns that a healed ridge is refrozen blocks ("ice sharks")', () => {
    expect(healingNote('pressure_ridge')).toMatch(/ice sharks/i);
    expect(healingNote('ice_heave')).toMatch(/ice sharks/i);
  });
});

describe('warningHeadline', () => {
  it('rounds distance to avoid implying GPS precision we do not have', () => {
    expect(warningHeadline('open_water', 117)).toContain('~120 m away');
    expect(warningHeadline('open_water', 94)).toContain('~90 m away');
  });

  it('says "right here" rather than a misleading small number when very close', () => {
    expect(warningHeadline('open_water', 3)).toContain('right here');
  });

  it('names the hazard type', () => {
    expect(warningHeadline('pressure_ridge', 100)).toContain('Pressure ridge');
  });
});

describe("a lake's hazard list (no standing caveat)", () => {
  it('carries the founder-approved (i) wording exactly', () => {
    expect(UNREPORTED_HAZARDS_POSSIBLE).toBe(
      "It's possible there are unreported hazards on this ice.",
    );
  });

  // The empty state is the one place "safe" may appear, and only negated: an empty list must say
  // outright that it is not an all-clear.
  it('says in its empty state that no marker does not mean safe ice', () => {
    expect(NO_KNOWN_HAZARDS).toMatch(/does not mean the ice is safe/);
    expect(NO_KNOWN_HAZARDS).toMatch(/nobody has reported/);
    expect(NO_KNOWN_HAZARDS_SHORT).toBe(
      'No known hazards on this lake. That does not mean the ice is safe.',
    );
    expect(NO_KNOWN_HAZARDS.replace('does not mean the ice is safe', '')).not.toMatch(/\bsafe\b/i);
  });
});

describe('NO_ALERT_IS_NOT_ALL_CLEAR', () => {
  // Non-negotiable (D54 amendment): silence from a foreground-only proximity system is the most
  // dangerous signal the app can emit, so it must be stated wherever alerting is surfaced.
  it('states plainly that silence is not safety', () => {
    expect(NO_ALERT_IS_NOT_ALL_CLEAR).toMatch(/does not mean/i);
    expect(NO_ALERT_IS_NOT_ALL_CLEAR).toMatch(/reported/i);
  });
});

/**
 * D65 — a confirmation from someone you can look up carries weight a bare count doesn't, but it is a
 * sharper disclosure than a report: a named person, at a point, at a time. So the name follows the
 * privacy flag the skater already set, and the count stays honest either way.
 */
describe('confirmerSummary', () => {
  it('names everyone when everyone is public', () => {
    expect(confirmerSummary(['Alex R.', 'Sam K.'], 2)).toBe('Confirmed by Alex R. and Sam K.');
    // No trailing full stop: a display name can end in one, and "Sam K.." looks broken.
  });

  it('counts the private confirmers without naming them', () => {
    expect(confirmerSummary(['Alex R.'], 4)).toBe('Confirmed by Alex R. and 3 others');
  });

  it('says one other, not 1 others', () => {
    expect(confirmerSummary(['Alex R.'], 2)).toBe('Confirmed by Alex R. and 1 other');
  });

  it('falls back to a bare count when nobody is public', () => {
    expect(confirmerSummary([], 3)).toBe('Confirmed by 3 skaters');
    expect(confirmerSummary([], 1)).toBe('Confirmed by 1 skater');
  });

  it('says nothing at all when nobody has confirmed — silence is not an all-clear (D3)', () => {
    expect(confirmerSummary([], 0)).toBeNull();
  });
});

/**
 * The mid-sentence form, and the regression it exists for: both drawers render this inside
 * "reported 3 days ago by Alex · …", and the obvious way to write that is
 * `confirmerSummary(...).toLowerCase()` — which was shipped, and which lowercases the *names*.
 */
describe('confirmerClause', () => {
  it('lowers only the leading word, leaving the names alone', () => {
    expect(confirmerClause(['Alex R.', 'Sam K.'], 2)).toBe('confirmed by Alex R. and Sam K.');
  });

  it('never mangles a name — the whole point of D65 is that the names are readable', () => {
    const clause = confirmerClause(['Alex R.', 'McTavish', 'Ó Briain'], 3);
    expect(clause).toContain('Alex R.');
    expect(clause).toContain('McTavish');
    expect(clause).toContain('Ó Briain');
  });

  it('lowers the count fallback too', () => {
    expect(confirmerClause([], 3)).toBe('confirmed by 3 skaters');
  });

  it('is null exactly when the summary is', () => {
    expect(confirmerClause([], 0)).toBeNull();
  });
});

/**
 * The one pin allowed to leave the map on time alone (D64) needs to say so when a permalink reaches
 * it — and must not overclaim, because *nobody* reported the crossing closed. Silence retired it.
 */
const HOUR = 60 * 60 * 1000;

/**
 * How old a hazard is, in the phrasing the nudge and the cluster list read in. Deliberately coarse:
 * a hazard's age is a confidence signal, not a measurement, and printing it to the minute implies a
 * precision the observation never had (D3).
 */
describe('relativeWhen', () => {
  // `now` is passed rather than read, per the clock-pinning convention A05a's season work established —
  // a fixture that reads the wall clock is a fixture that changes meaning overnight.
  const NOW = Date.UTC(2027, 0, 15, 12);

  it('never claims minutes it does not have', () => {
    expect(relativeWhen(NOW - 20 * 60 * 1000, NOW)).toBe('less than an hour ago');
    expect(relativeWhen(NOW, NOW)).toBe('less than an hour ago');
  });

  it('counts hours through the first day, then days', () => {
    expect(relativeWhen(NOW - 3 * HOUR, NOW)).toBe('3 h ago');
    expect(relativeWhen(NOW - 23 * HOUR, NOW)).toBe('23 h ago');
    expect(relativeWhen(NOW - 30 * HOUR, NOW)).toBe('yesterday');
    expect(relativeWhen(NOW - 3 * 24 * HOUR, NOW)).toBe('3 days ago');
  });

  it('says "yesterday" once and only once — never "1 days ago"', () => {
    for (let hours = 24; hours <= 35; hours++) {
      const phrase = relativeWhen(NOW - hours * HOUR, NOW);
      expect(phrase, `${hours}h`).not.toMatch(/^1 days?/);
    }
  });

  // A clock-skewed device, or a hazard whose `firstReportedAt` was clamped forward: the phrasing must
  // not read as a hazard reported in the future.
  it('does not invent a tense for a future timestamp', () => {
    expect(relativeWhen(NOW + 5 * HOUR, NOW)).toBe('less than an hour ago');
  });
});

/**
 * The draw-time nudge (D80, layer 1). It offers an observation, never an accusation: the app does not
 * know which of the two people is right, and the one standing on the ice knows more about this moment
 * than the map does.
 */
describe('ownAnswerLine', () => {
  const line = (over = {}) => ({ day: 'today', isAuthor: false, more: 1, ...over });

  it('says an answer that it’s gone was heard, and that the marker stays till others agree', () => {
    expect(ownAnswerLine('fully_healed', 'open_water', line())).toBe(
      'You answered “Fully healed” today. It stays on the map until another skater says the same.',
    );
    expect(
      ownAnswerLine('never_existed', 'open_water', line({ day: 'Thursday', more: 2 })),
    ).toMatch(/ on Thursday\. It stays on the map until 2 other skaters say the same\.$/);
    expect(ownAnswerLine('fully_healed', 'thin_ice', line({ isAuthor: true, more: 2 }))).toContain(
      'yours isn’t counted. It stays on the map until 2 other skaters',
    );
  });

  it('says no more than the answer when it’s still there', () => {
    expect(ownAnswerLine('still_there', 'open_water', line({ day: 'Jan 4' }))).toBe(
      'You answered “Still here” on Jan 4.',
    );
    expect(ownAnswerLine('healing_unsafe', 'ridge_crossing', line())).toBe(
      'You answered “Crossing looks dicey now” today.',
    );
  });
});

describe('reportAnswerWords', () => {
  it('says what the report said, in that kind’s own words', () => {
    const theirs = { own: false };
    expect(reportAnswerWords('still_there', 'open_water', theirs)).toBe(
      'They said it was still there',
    );
    expect(reportAnswerWords('healing_unsafe', 'open_water', theirs)).toBe(
      'They said it was healing but still unsafe',
    );
    expect(reportAnswerWords('still_there', 'ridge_crossing', theirs)).toBe('They got across here');
    expect(reportAnswerWords('healing_unsafe', 'ridge_crossing', { own: true })).toBe(
      'You said the crossing looked dicey',
    );
    expect(reportAnswerWords('never_existed', 'open_water', { own: true })).toBe(
      'You said there was nothing there. Only you see that here.',
    );
  });
  it('never calls a crossing healed, and says one that’s gone is told to its author alone', () => {
    for (const type of HAZARD_TYPES) {
      const gone = reportAnswerWords('fully_healed', type, { own: true });
      expect(gone).toMatch(/Only you see that here\.$/);
      if (type === 'ridge_crossing') expect(gone).not.toMatch(/heal/i);
    }
  });
});

describe('answeredAgainWords', () => {
  it('says when, and never what either answer was', () => {
    expect(answeredAgainWords('Thursday', { own: false })).toBe(
      'They answered about this one again on Thursday',
    );
    expect(answeredAgainWords('yesterday', { own: true })).toBe(
      'You answered about this one again yesterday, and that answer is the one that stands',
    );
  });
});

describe('duplicateNudge', () => {
  it('names the type and when it was reported, so the skater can judge it', () => {
    const line = duplicateNudge('pressure_ridge', { reportedAgo: '2 days ago' });
    expect(line).toMatch(/pressure ridge/i);
    expect(line).toMatch(/2 days ago/);
  });

  it('names the reporter when we have one, and omits the clause when we do not', () => {
    expect(
      duplicateNudge('open_water', { reportedAgo: 'yesterday', reporterName: 'Alex R.' }),
    ).toMatch(/by Alex R\./);
    // No invented attribution — a withheld or departed author leaves the sentence shorter (D62).
    expect(duplicateNudge('open_water', { reportedAgo: 'yesterday' })).not.toMatch(/ by /);
  });

  it('never tells the skater they are wrong, or asks if they are sure', () => {
    for (const type of HAZARD_TYPES) {
      const line = duplicateNudge(type, { reportedAgo: 'an hour ago' });
      expect(line, type).not.toMatch(/are you sure|duplicat|already reported this|instead/i);
      // And it never falls back to a raw enum key in front of a skater.
      expect(line, type).not.toMatch(/_/);
    }
  });
});

describe('the nudge’s articles', () => {
  // Every type, spelled out: a new label whose first letter misleads (a "unit…") fails here.
  const EXPECTED: Record<HazardType, string> = {
    open_water: 'There is already open water or a lead marked here',
    thin_ice: 'There is already thin ice marked here',
    overflow_slush: 'There is already overflow / slush marked here',
    drain_hole: 'There is already a drain hole marked here',
    wind_hole: 'There is already a wind hole marked here',
    slush_hole: 'There is already a slush / mush hole marked here',
    thawed_rotten: 'There is already thawed / rotten ice marked here',
    ridge_crossing: 'There is already a ridge crossing marked here',
    wet_crack: 'There is already a wet / working crack marked here',
    drilled_hole: 'There is already a drilled hole marked here',
    shell_area: 'There is already shell ice marked here',
    air_pockets: 'There are already air pockets marked here',
    pressure_ridge: 'There is already a pressure ridge marked here',
    ice_heave: 'There is already an ice heave / buckling marked here',
    spring_current: 'There is already a spring / inlet-outlet current marked here',
    gas_hole: 'There is already a gas hole marked here',
    reef_hole: 'There is already a reef hole marked here',
  };

  it('says "an" before a vowel sound, "a" before the rest, and no article for a plural', () => {
    for (const type of HAZARD_TYPES) {
      expect(duplicateNudge(type, { reportedAgo: 'yesterday' }), type).toBe(
        `${EXPECTED[type]} — reported yesterday.`,
      );
    }
  });

  it('picks the article from the next word’s first letter', () => {
    expect(indefiniteArticle('open water')).toBe('an');
    expect(indefiniteArticle('  Ice heave')).toBe('an');
    expect(indefiniteArticle('pressure ridge')).toBe('a');
  });
});

describe('whose the last sighting is, where nobody stands behind it', () => {
  it('says one the same day as the first only where somebody else has seen it', () => {
    expect(saysLastSeen({ seenAgainByReporter: true }, 1, 2)).toBe(false);
    expect(saysLastSeen({ seenByAnother: 'last' }, 1, 1)).toBe(true);
    expect(saysLastSeen({ seenByAnother: 'before' }, 1, 2)).toBe(true);
    expect(saysLastSeen({ seenByAnother: 'before' }, 1, 1)).toBe(false);
  });

  it('says it, and never that nobody else has confirmed one somebody else saw', () => {
    expect([lastSeenClause('today', {}), nobodyElseClause({})]).toEqual([
      'last seen today',
      'nobody else has confirmed it yet',
    ]);
    const own = { seenAgainByReporter: true };
    expect([lastSeenClause('today', own), nobodyElseClause(own)]).toEqual([
      'last seen today by the same skater',
      'nobody else has confirmed it yet',
    ]);
    const words = [
      { seenByAnother: 'last' as const },
      { ...own, seenByAnother: 'before' as const },
      // A date nobody's answer holds any more is nobody's.
      { seenByAnother: 'before' as const },
    ].map((whose) => [lastSeenClause('yesterday', whose), nobodyElseClause(whose)]);
    expect(words).toEqual([
      ['last seen yesterday by another skater', null],
      ['last seen yesterday by the same skater', null],
      ['last seen yesterday', null],
    ]);
  });
});

describe('hazardReportedBy', () => {
  const people = { p1: { displayName: 'Noreen' } };
  it('names the reporter, or says it was a skater, and nothing before it’s known which', () => {
    const reader = { _id: 'p9' };
    expect(hazardReportedBy('p1', reader, people)).toBe('Noreen');
    expect(hazardReportedBy('p1', reader, undefined)).toBeUndefined();
    expect(hazardReportedBy('p2', reader, people)).toBe('a skater');
    expect(hazardReportedBy(undefined, reader, undefined)).toBe('a skater');
    expect(hazardReportedBy(undefined, null, undefined)).toBe('a skater');
    expect(hazardReportedBy(undefined, undefined, undefined)).toBeUndefined();
  });

  it('reads to somebody leaving, on their own, as it does to everybody else', () => {
    const left = { p1: { displayName: 'Deleted skater', deleted: true as const } };
    expect(hazardReportedBy('p1', { _id: 'p1' }, left)).toBe('a skater');
    expect(hazardReporter('p1', { _id: 'p1' }, left)).toBeUndefined();
    // Staff are sent what's left of the name, and read it.
    expect(hazardReportedBy('p1', { _id: 'staff' }, left)).toBe('Deleted skater');
    expect(hazardReporter('p1', { _id: 'p1' }, people)).toBe(people.p1);
    expect(hazardReporter(undefined, null, undefined)).toBeUndefined();
  });
});

describe('evidenceClause', () => {
  const type = 'open_water' as const;
  it('is nothing for one person’s report, so the page says nobody else has', () => {
    expect(evidenceClause([], { type, confirmCount: 0 })).toBeNull();
    expect(
      evidenceClause([], {
        type,
        confirmCount: 0,
        clusterReporterCount: 1,
        clusterConfirmCount: 0,
      }),
    ).toBeNull();
  });

  it('counts who marked it and who only confirmed it apart', () => {
    expect(evidenceClause(['Sam K.'], { type, confirmCount: 1 })).toBe('confirmed by Sam K.');
    const two = { type, confirmCount: 1, clusterReporterCount: 2 };
    expect(evidenceClause([], { ...two, clusterConfirmCount: 1 })).toBe('marked by 2 skaters');
    const three = { ...two, clusterConfirmCount: 3 };
    expect(evidenceClause(['Sam K.'], three, ['Alex R.', 'Pat B.'])).toBe(
      'marked by 2 skaters · confirmed by Sam K. and 1 other',
    );
  });

  it('never names someone who marked it as confirming it, nor anyone when that can’t be told', () => {
    const h = { type, confirmCount: 1, clusterReporterCount: 2, clusterConfirmCount: 2 };
    const counted = 'marked by 2 skaters · confirmed by 1 skater';
    expect(evidenceClause(['Alex R.'], h, ['Alex R.', 'Pat B.'])).toBe(counted);
    expect(evidenceClause(['Alex R.', 'Sam K.'], h, ['Alex R.', 'Pat B.'])).toBe(
      'marked by 2 skaters · confirmed by Sam K.',
    );
    expect(evidenceClause(['Alex R.'], h)).toBe(counted);
    // Somebody who marked it isn't named, and so isn't among the confirmers named either (D730).
    expect(evidenceClause(['Sam K.'], h, [undefined, 'Pat B.'])).toBe(
      'marked by 2 skaters · confirmed by Sam K.',
    );
    expect(evidenceClause(['Alex R.', 'Sam K.'], h, ['Jo', 'Pat B.'])).toBe(counted);
  });

  it('never says more people than there are, or none where there are some', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        (marked, answered) => {
          const line = evidenceClause([], {
            type,
            confirmCount: 0,
            clusterReporterCount: marked,
            clusterConfirmCount: marked - 1 + answered,
          });
          const said = [...(line ?? '').matchAll(/(\d+) skater/g)].map((m) => Number(m[1]));
          expect(said.reduce((sum, n) => sum + n, 0)).toBe((marked > 1 ? marked : 0) + answered);
          expect(line === null).toBe(marked === 1 && answered === 0);
        },
      ),
    );
  });

  it('says one other skater across a crossing as that, since its page still says Unconfirmed', () => {
    const crossing = { type: 'ridge_crossing' as const, confirmCount: 1 };
    expect(isUnconfirmed(crossing, confirmThresholdFor(true))).toBe(true);
    expect(evidenceClause([], crossing)).toBe(
      '1 other skater got across too, not yet confirmed by a second skater',
    );
    expect(evidenceClause(['Sam K.'], crossing)).toBe(
      'Sam K. got across too, not yet confirmed by a second skater',
    );
    const two = { ...crossing, confirmCount: 2 };
    expect(isUnconfirmed(two, confirmThresholdFor(true))).toBe(false);
    expect(evidenceClause(['Sam K.'], two)).toBe('confirmed by Sam K. and 1 other');
    expect(evidenceClause([], { ...crossing, confirmCount: 0 })).toBeNull();
  });

  it('never says confirmed of one whose page says Unconfirmed, whatever its kind', () => {
    for (const kind of HAZARD_TYPES) {
      for (let confirmCount = 0; confirmCount < 4; confirmCount++) {
        const h = { type: kind, confirmCount };
        const unconfirmed = isUnconfirmed(h, confirmThresholdFor(isPassageMarker(kind)));
        expect(/^confirmed by/.test(evidenceClause([], h) ?? ''), `${kind} ${confirmCount}`).toBe(
          !unconfirmed,
        );
      }
    }
  });
});

describe('consensusSummary', () => {
  it('counts people, and says the outline is the same claim', () => {
    const line = consensusSummary(3, 4);
    expect(line).toMatch(/^3 skaters have /);
    expect(line).toMatch(/one area/i);
  });

  it('one skater’s two pins are one skater', () => {
    expect(consensusSummary(1, 2)).toMatch(/^1 skater has marked this spot twice /);
    expect(consensusSummary(1, 3)).toMatch(/^1 skater has marked this spot 3 times /);
  });

  it('reports what was observed without asserting the hazard is there (D3)', () => {
    expect(consensusSummary(4, 4)).toMatch(/have marked/i);
    expect(consensusSummary(4, 4)).not.toMatch(/there is|definitely|confirmed hazard/i);
  });
});

describe('ALSO_A_KNOWN_FEATURE (the D53 amendment’s one line)', () => {
  it('keeps the sighting and the standing note as two claims, not one louder one', () => {
    // Promotion stopped hiding the pin, so both render for that season. Without this line they read
    // as two independent warnings about the same ice, which over-counts the evidence.
    expect(ALSO_A_KNOWN_FEATURE).toMatch(/also/i);
    expect(ALSO_A_KNOWN_FEATURE).toMatch(/separate from this sighting/i);
  });

  it('makes no prediction — a feature is what forms here, not what is here now (D3)', () => {
    expect(ALSO_A_KNOWN_FEATURE).not.toMatch(/will be|expect|likely|is currently/i);
  });
});

describe('hazardDayRefusal', () => {
  it('never tells somebody who looked from shore that they got off the ice', () => {
    for (const words of [STALE_HAZARD_MESSAGE, FUTURE_HAZARD_MESSAGE, CROSSING_PAST_MESSAGE]) {
      expect(words).toContain('Check the day and time on your report');
      expect(words).not.toMatch(/off the ice/);
    }
  });

  it('knows its own three, with a lake’s name in front or not, and nothing else', () => {
    for (const words of [STALE_HAZARD_MESSAGE, FUTURE_HAZARD_MESSAGE, CROSSING_PAST_MESSAGE]) {
      expect(hazardDayRefusal(words)).toBe(words);
      expect(hazardDayRefusal(`Mascoma Lake: ${words}`)).toBe(words);
      expect(words).not.toMatch(/§|D\d|safe/);
    }
    expect(hazardDayRefusal('Report not found')).toBeNull();
  });
});

describe('why a hazard stays up though its author would take it back', () => {
  it('gives what the other skater said, in that kind’s own words', () => {
    const danger = { type: 'open_water' } as const;
    const crossing = { type: 'ridge_crossing' } as const;
    expect(staysUpLine('confirmed', { ...danger, said: 'still_there' })).toBe(
      'Another skater has said it’s there, so it stays on the map.',
    );
    expect(staysUpLine('confirmed', { ...danger, said: 'healing_unsafe' })).toBe(
      'Another skater has said it’s healing but still unsafe, so it stays on the map.',
    );
    expect(staysUpLine('confirmed', { ...crossing, said: 'healing_unsafe' })).toBe(
      'Another skater answered “Crossing looks dicey now” on this crossing, so it stays on the map.',
    );
    expect(staysUpLine('confirmed', { ...crossing, said: 'still_there' })).toBe(
      'Another skater answered “I got across here” on this crossing, so it stays on the map.',
    );
    // From a server that doesn't say which, it claims neither.
    expect(staysUpLine('confirmed', danger)).toBe(
      'Another skater has answered on this one, so it stays on the map.',
    );
    expect(staysUpLine('confirmed', crossing)).toBe(
      'Another skater has answered on this crossing, so it stays on the map.',
    );
  });

  it('held by an answer on the crossing its author marked on it, it says which it was on', () => {
    const ridge = { type: 'pressure_ridge' as const };
    expect(staysUpLine('crossing_answered', { ...ridge, said: 'healing_unsafe' })).toBe(
      'Another skater answered “Crossing looks dicey now” on the crossing you marked on this one, so it stays on the map.',
    );
    expect(staysUpLine('crossing_answered', ridge)).toBe(
      'Another skater has answered on the crossing you marked on this one, so it stays on the map.',
    );
  });

  it('where a hazard has both answers, it’s the one to be warier of', () => {
    expect(holdingAnswers('ridge_crossing')[0]).toBe('healing_unsafe');
    expect(holdingAnswers('thin_ice')[0]).toBe('still_there');
  });

  it('every reason says it stays on the map, and nothing of the ice', () => {
    for (const why of STAYS_UP)
      for (const type of HAZARD_TYPES)
        for (const said of [undefined, ...VERDICTS]) {
          const line = staysUpLine(why, { type, said });
          expect(line).toMatch(/, so it stays on the map\.$/);
          expect(line).not.toMatch(/\bsafe\b|skateable|good to go|all clear/i);
        }
  });
});

describe('a crossing off the map', () => {
  it('with what it was on says so, and claims nothing of the ice', () => {
    const note = crossingOffMapNote({ ridgeGone: true });
    expect(note).toMatch(/come off the map/);
    expect(note).toMatch(/doesn’t mean there’s nothing there/);
    expect(note).not.toMatch(/comes back|say so/);
    expect(crossingOffMapBadge({ ridgeGone: true })).toBe('Off the map');
  });

  it('past its time says that nobody has looked', () => {
    expect(crossingOffMapNote({})).toBe(expiredCrossingNote());
    expect(crossingOffMapBadge({})).toBe('Aged off the map');
  });
});

describe('expiredCrossingNote', () => {
  it('says nobody has looked, and explicitly disclaims that the ridge has closed', () => {
    const note = expiredCrossingNote();
    expect(note).toMatch(/nobody has (reported|looked)/i);
    // The distinction the whole D64 inversion rests on: silence retired this pin, not a report.
    expect(note).toMatch(/not a report/i);
  });

  it('tells the skater how to bring it back — a crossing revives on evidence', () => {
    expect(expiredCrossingNote()).toMatch(/comes back/i);
  });
});

describe('givenAnswerNote', () => {
  it.each([
    ['still_there', false, false, 'Goes in with your report. Press it again to take it back.'],
    ['fully_healed', true, false, 'Goes in when you save. Press it again to take it back.'],
    ['didnt_look', false, false, 'Nothing goes in about this one. Press it again to take it back.'],
    ['still_there', true, true, 'Your report says this. Choose another to change it.'],
  ] as const)('%s, editing %s, posted %s', (verdict, editing, posted, words) => {
    expect(givenAnswerNote(verdict, { editing, posted })).toBe(words);
  });
});
