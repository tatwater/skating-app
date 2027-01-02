import fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import {
  ACCESS_ALERT_REASONS,
  ACCESS_ALERT_RESOLVE_VOTES,
  ACCESS_ALERT_STATUSES,
  ACCESS_ALERT_TTL_MS,
  ACCESS_CONDITION_CHOICES,
  ACCESS_CONDITION_REASONS,
  ACCESS_FINDING_CLASSES,
  ACCESS_PROBLEM_CHOICE_LABELS,
  ACCESS_READ_CHOICES,
  ACCESS_REASON_LABELS,
  ACCESS_REASONS,
  ACCESS_REPORT_CHOICES,
  ACCESS_REPORT_PROBLEMS,
  type AccessAlertRecord,
  type AccessAlertVote,
  type AccessReportReason,
  accessAlertAnswers,
  accessAlertExpiryFor,
  accessAlertIsLive,
  accessAlertKindOf,
  accessAlertVoteControls,
  accessConditionTarget,
  accessFindingClass,
  accessOppositeOf,
  accessReasonNeedsNote,
  deriveAccessAlertLifecycle,
  groupFindings,
  isAccessCondition,
  isAccessReportChoice,
  isAccessReportReason,
  noteIsOfSpot,
  withoutSpotLine,
} from './accessAlert';
import { seasonEndMs, seasonOf } from './season';

const JAN = Date.UTC(2027, 0, 15);
const SEASON_END = seasonEndMs(seasonOf(JAN));

function alert(over: Partial<AccessAlertRecord> = {}): AccessAlertRecord {
  return { status: 'active', createdAt: JAN, expiresAt: JAN + ACCESS_ALERT_TTL_MS, ...over };
}

function vote(
  userId: string,
  verdict: 'still_blocked' | 'open',
  observedAt: number,
): AccessAlertVote {
  return { userId, verdict, observedAt };
}

describe('withoutSpotLine', () => {
  test('takes off a line that is one of the spot’s, and the condition that’s nothing without it', () => {
    const lines = [undefined, 'I parked at the bend.'];
    const offers: AccessReportReason[] = ['icy_lot'];
    expect(
      withoutSpotLine(
        { conditions: ['icy_lot', 'other_condition'], note: ' I parked  at the bend. ', offers },
        lines,
      ),
    ).toEqual({ conditions: ['icy_lot'], offers });
    for (const access of [
      { conditions: offers, note: 'Two cars fit.' },
      { conditions: offers },
      { conditions: offers, note: ' ' },
    ])
      expect(withoutSpotLine(access, [...lines, ' '])).toBe(access);
  });
});

describe('noteIsOfSpot', () => {
  const spot = { lines: ['I parked at the bend.', undefined], unsaid: false };
  test('goes by the report’s own line first, then by what the sheet says, then by the report', () => {
    expect(noteIsOfSpot(' I parked  at the bend. ', 'place', spot)).toBe(true);
    expect(noteIsOfSpot('Two cars fit.', 'spot', spot)).toBe(true);
    expect(noteIsOfSpot('Two cars fit.', 'place', { ...spot, unsaid: true })).toBe(false);
    for (const unsaid of [true, false])
      expect(noteIsOfSpot('Two cars fit.', undefined, { ...spot, unsaid })).toBe(unsaid);
  });
  test('nothing written is about nothing', () => {
    for (const note of [undefined, '  '])
      expect(noteIsOfSpot(note, 'spot', { lines: [note], unsaid: true })).toBe(false);
  });
});

describe('accessAlertExpiryFor', () => {
  test('a mid-winter alert lapses on the plain TTL', () => {
    expect(accessAlertExpiryFor(JAN, SEASON_END)).toBe(JAN + ACCESS_ALERT_TTL_MS);
  });

  /**
   * The seasonal rule is not negotiable: a closure asserted in June with thirty days on the clock
   * would otherwise reach into a season nobody has looked at yet.
   */
  test('an alert late in the season is cut off at the season boundary, not the TTL', () => {
    const lateSpring = SEASON_END - 3 * 24 * 60 * 60 * 1000;
    expect(accessAlertExpiryFor(lateSpring, SEASON_END)).toBe(SEASON_END);
    expect(accessAlertExpiryFor(lateSpring, SEASON_END)).toBeLessThan(
      lateSpring + ACCESS_ALERT_TTL_MS,
    );
  });

  test('the earlier of the two bounds always wins, whichever it is', () => {
    for (const offsetDays of [0, 5, 20, 29, 31, 90]) {
      const at = SEASON_END - offsetDays * 24 * 60 * 60 * 1000;
      expect(accessAlertExpiryFor(at, SEASON_END)).toBe(
        Math.min(at + ACCESS_ALERT_TTL_MS, SEASON_END),
      );
    }
  });
});

describe('accessAlertIsLive', () => {
  /** The founder's exemption, stated as a test so it cannot be tidied away. */
  test('an official pin is live regardless of the clock or a missing expiry', () => {
    const pinned = alert({ status: 'official', expiresAt: undefined });
    expect(accessAlertIsLive(pinned, JAN)).toBe(true);
    expect(accessAlertIsLive(pinned, JAN + 10 * ACCESS_ALERT_TTL_MS)).toBe(true);
    expect(accessAlertIsLive(pinned, SEASON_END + ACCESS_ALERT_TTL_MS)).toBe(true);
  });

  test('an active alert is live until its expiry passes', () => {
    const live = alert();
    expect(accessAlertIsLive(live, JAN + 1)).toBe(true);
    expect(accessAlertIsLive(live, JAN + ACCESS_ALERT_TTL_MS - 1)).toBe(true);
  });

  /**
   * The sweep's schedule must never be a visible behavior: a row past its expiry stops annotating
   * the moment it is past, not the moment a cron happens to run.
   */
  test('an active row past its expiry is already dead before the sweep reaches it', () => {
    expect(accessAlertIsLive(alert(), JAN + ACCESS_ALERT_TTL_MS + 1)).toBe(false);
  });

  test.each(['expired', 'resolved', 'retracted'] as const)('a %s alert is never live', (status) => {
    expect(accessAlertIsLive(alert({ status, expiresAt: JAN + ACCESS_ALERT_TTL_MS }), JAN)).toBe(
      false,
    );
  });

  test('every status is covered by the liveness rule', () => {
    for (const status of ACCESS_ALERT_STATUSES) {
      expect(typeof accessAlertIsLive(alert({ status }), JAN)).toBe('boolean');
    }
  });
});

describe('deriveAccessAlertLifecycle', () => {
  test('with no votes the alert keeps its original clock', () => {
    const out = deriveAccessAlertLifecycle(alert(), [], SEASON_END);
    expect(out.status).toBe('active');
    expect(out.expiresAt).toBe(accessAlertExpiryFor(JAN, SEASON_END));
    expect(out.confirmCount).toBe(0);
    expect(out.denyCount).toBe(0);
  });

  test('a confirmation resets the clock from the observation, not the assertion', () => {
    const later = JAN + 20 * 24 * 60 * 60 * 1000;
    const out = deriveAccessAlertLifecycle(
      alert(),
      [vote('a', 'still_blocked', later)],
      SEASON_END,
    );
    expect(out.expiresAt).toBe(accessAlertExpiryFor(later, SEASON_END));
    expect(out.lastConfirmedAt).toBe(later);
    expect(out.confirmCount).toBe(1);
  });

  test('a confirmation from before the author saw it counts, and doesn’t shorten the clock', () => {
    const out = deriveAccessAlertLifecycle(
      alert(),
      [vote('a', 'still_blocked', JAN - 10 * 24 * 60 * 60 * 1000)],
      SEASON_END,
    );
    expect(out.confirmCount).toBe(1);
    expect(out.expiresAt).toBe(accessAlertExpiryFor(JAN, SEASON_END));
  });

  test('a long closure stays up all winter on rolling confirmations', () => {
    const day = 24 * 60 * 60 * 1000;
    let row = alert();
    const votes: AccessAlertVote[] = [];
    for (let i = 1; i <= 4; i++) {
      votes.push(vote(`skater-${i}`, 'still_blocked', JAN + i * 25 * day));
      const out = deriveAccessAlertLifecycle(row, votes, SEASON_END);
      row = { status: out.status, createdAt: row.createdAt, expiresAt: out.expiresAt };
      expect(accessAlertIsLive(row, JAN + i * 25 * day)).toBe(true);
    }
  });

  test('enough denials resolve it, and one is not enough', () => {
    const one = deriveAccessAlertLifecycle(alert(), [vote('a', 'open', JAN + 1)], SEASON_END);
    expect(one.status).toBe('active');

    const two = deriveAccessAlertLifecycle(
      alert(),
      [vote('a', 'open', JAN + 1), vote('b', 'open', JAN + 2)],
      SEASON_END,
    );
    expect(two.status).toBe('resolved');
    expect(two.denyCount).toBe(ACCESS_ALERT_RESOLVE_VOTES);
  });

  /** Distinct users' *latest* votes — the invariant that makes an offline replay idempotent. */
  test('one skater voting twice counts once, and the later verdict wins', () => {
    const out = deriveAccessAlertLifecycle(
      alert(),
      [vote('a', 'open', JAN + 1), vote('a', 'still_blocked', JAN + 2), vote('b', 'open', JAN + 3)],
      SEASON_END,
    );
    expect(out.denyCount).toBe(1);
    expect(out.confirmCount).toBe(1);
    expect(out.status).toBe('active');
  });

  test('replaying the same vote set changes nothing', () => {
    const votes = [vote('a', 'still_blocked', JAN + 5)];
    const first = deriveAccessAlertLifecycle(alert(), votes, SEASON_END);
    const second = deriveAccessAlertLifecycle(alert(), [...votes, ...votes], SEASON_END);
    expect(second).toEqual(first);
  });

  test.each(['official', 'retracted'] as const)('votes never move a %s alert', (status) => {
    const out = deriveAccessAlertLifecycle(
      alert({ status, expiresAt: undefined }),
      [vote('a', 'open', JAN + 1), vote('b', 'open', JAN + 2), vote('c', 'open', JAN + 3)],
      SEASON_END,
    );
    expect(out.status).toBe(status);
    expect(out.denyCount).toBe(3);
  });

  test('a confirmation revives an expired alert; silence leaves it expired', () => {
    const expired = alert({ status: 'expired' });
    expect(deriveAccessAlertLifecycle(expired, [], SEASON_END).status).toBe('expired');
    expect(
      deriveAccessAlertLifecycle(expired, [vote('a', 'still_blocked', JAN + 40)], SEASON_END)
        .status,
    ).toBe('active');
  });

  /**
   * The counts are reported for every status, including the settled ones — a moderator looking at a
   * pinned alert should still see that four people confirmed it.
   */
  test('counts are derived even when the status is immovable', () => {
    const out = deriveAccessAlertLifecycle(
      alert({ status: 'official', expiresAt: undefined }),
      [vote('a', 'still_blocked', JAN + 1), vote('b', 'still_blocked', JAN + 2)],
      SEASON_END,
    );
    expect(out.confirmCount).toBe(2);
    expect(out.lastConfirmedAt).toBe(JAN + 2);
    expect(out.expiresAt).toBeUndefined();
  });
  test('the author\'s own "it\'s open" resolves it at once, pinned or not — resolved, never retracted', () => {
    for (const status of ['active', 'official', 'expired'] as const) {
      const row = alert({
        status,
        createdByUserId: 'author',
        ...(status === 'official' ? { expiresAt: undefined } : {}),
      });
      const out = deriveAccessAlertLifecycle(row, [vote('author', 'open', JAN + 1)], SEASON_END);
      expect(out.status).toBe('resolved');
      expect(out.expiresAt).toBe(row.expiresAt);
    }
  });

  test('anyone else\'s "it\'s open" on a pinned alert still does nothing', () => {
    const out = deriveAccessAlertLifecycle(
      alert({ status: 'official', expiresAt: undefined, createdByUserId: 'author' }),
      [vote('a', 'open', JAN + 1)],
      SEASON_END,
    );
    expect(out.status).toBe('official');
  });

  test('a retracted alert stays retracted, whatever its author says after', () => {
    const out = deriveAccessAlertLifecycle(
      alert({ status: 'retracted', createdByUserId: 'author' }),
      [vote('author', 'open', JAN + 1)],
      SEASON_END,
    );
    expect(out.status).toBe('retracted');
  });

  test('the author\'s later "still blocked" takes back their earlier "open"', () => {
    const out = deriveAccessAlertLifecycle(
      alert({ createdByUserId: 'author' }),
      [vote('author', 'open', JAN + 1), vote('author', 'still_blocked', JAN + 2)],
      SEASON_END,
    );
    expect(out.status).toBe('active');
  });
});

describe('deriveAccessAlertLifecycle, under any votes', () => {
  const statuses = fc.constantFrom(...ACCESS_ALERT_STATUSES);
  const votes = fc.array(
    fc.record({
      userId: fc.constantFrom('author', 'a', 'b', 'c'),
      verdict: fc.constantFrom('still_blocked' as const, 'open' as const),
      observedAt: fc.integer({ min: JAN, max: JAN + 60 * 24 * 60 * 60 * 1000 }),
    }),
    { maxLength: 8 },
  );
  const latestOf = (vs: readonly AccessAlertVote[], userId: string) =>
    vs.filter((v) => v.userId === userId).sort((x, y) => y.observedAt - x.observedAt)[0];

  test('the author\'s latest "open" resolves any claim not retracted; otherwise the rule is inert', () => {
    fc.assert(
      fc.property(statuses, votes, (status, vs) => {
        const row = alert({ status, createdByUserId: 'author' });
        const out = deriveAccessAlertLifecycle(row, vs, SEASON_END);
        const authors = latestOf(vs, 'author');
        // Ties between two of the author's votes at one instant keep the first seen, as the
        // derivation does; skip them rather than re-implement that order here.
        const tied = vs.filter(
          (v) => v.userId === 'author' && v.observedAt === authors?.observedAt,
        );
        if (tied.length > 1) return;
        if (authors?.verdict === 'open' && status !== 'retracted') {
          expect(out.status).toBe('resolved');
        } else {
          const { createdByUserId: _, ...anonymous } = row;
          expect(out).toEqual(deriveAccessAlertLifecycle(anonymous, vs, SEASON_END));
        }
      }),
    );
  });

  test('without the author, a pin outranks every vote', () => {
    fc.assert(
      fc.property(votes, (vs) => {
        const others = vs.filter((v) => v.userId !== 'author');
        const row = alert({ status: 'official', expiresAt: undefined, createdByUserId: 'author' });
        expect(deriveAccessAlertLifecycle(row, others, SEASON_END).status).toBe('official');
      }),
    );
  });
});

describe('what somebody writes in their own words (D620)', () => {
  test('has a reason of its own among the conditions, with no chip', () => {
    expect(ACCESS_CONDITION_REASONS).toContain('other_condition');
    expect(ACCESS_CONDITION_CHOICES).toEqual(
      ACCESS_CONDITION_REASONS.filter((r) => r !== 'other_condition'),
    );
    expect(isAccessReportChoice('other_condition')).toBe(false);
    expect(isAccessReportReason('other_condition')).toBe(true);
  });

  test('needs the note only where the reason says nothing by itself', () => {
    expect(ACCESS_REASONS.filter(accessReasonNeedsNote)).toEqual(['other', 'other_condition']);
  });

  test('is a plain note that never says blocked, and is about the put-in when there is one', () => {
    expect(accessFindingClass('other_condition')).toBe('note');
    expect(accessAlertAnswers('other_condition').holds).toBe('Still true');
    expect(accessConditionTarget('other_condition', { putInId: 'p', parkingAreaId: 'l' })).toEqual({
      targetType: 'put_in',
      putInId: 'p',
    });
    expect(accessConditionTarget('other_condition', { parkingAreaId: 'l' })).toEqual({
      targetType: 'parking_area',
      parkingAreaId: 'l',
    });
  });

  test('is “Something else” where it’s picked and “Access problem” where it’s posted', () => {
    for (const reason of ACCESS_ALERT_REASONS)
      expect(ACCESS_PROBLEM_CHOICE_LABELS[reason]).toBe(
        reason === 'other' ? 'Something else' : ACCESS_REASON_LABELS[reason],
      );
    expect(ACCESS_REASON_LABELS.other).toBe('Access problem');
  });
});

describe('what a report may say it found there (D743)', () => {
  test('is every condition with a chip, and the three problems somebody at the lot can see', () => {
    expect([...ACCESS_REPORT_CHOICES].sort()).toEqual(
      [...ACCESS_CONDITION_CHOICES, ...ACCESS_REPORT_PROBLEMS].sort(),
    );
    for (const reason of ACCESS_REPORT_CHOICES) {
      expect(isAccessReportChoice(reason)).toBe(true);
      expect(isAccessReportReason(reason)).toBe(true);
    }
    // The lake page's to say, and no chip here.
    for (const reason of ['road_closed', 'private_no_access', 'other', 'who_knows'])
      expect(isAccessReportReason(reason)).toBe(false);
  });

  test('a problem is the same problem it is from the lake’s page', () => {
    for (const reason of ACCESS_REPORT_PROBLEMS) {
      expect(accessAlertKindOf(reason)).toBe('blocker');
      expect(accessFindingClass(reason)).toBe('blocked');
    }
  });

  test('Lot plowed is a plain note about the lot, and says nothing is open', () => {
    expect(accessAlertKindOf('lot_plowed')).toBe('condition');
    expect(accessFindingClass('lot_plowed')).toBe('note');
    expect(accessAlertAnswers('lot_plowed')).toEqual(accessAlertAnswers('walk_in'));
    expect(ACCESS_REASON_LABELS.lot_plowed).toBe('Lot plowed');
  });

  test('only plowed and not plowed let go of each other', () => {
    expect(accessOppositeOf('lot_plowed')).toBe('not_plowed');
    expect(accessOppositeOf('not_plowed')).toBe('lot_plowed');
    for (const reason of ACCESS_REASONS)
      if (reason !== 'lot_plowed' && reason !== 'not_plowed')
        expect(accessOppositeOf(reason)).toBeUndefined();
  });

  test('what’s the lot’s is filed against the lot, and a gate against the launch', () => {
    const both = { putInId: 'p', parkingAreaId: 'l' };
    for (const reason of ['lot_plowed', 'not_plowed', 'lot_full'])
      expect(accessConditionTarget(reason, both)).toEqual({
        targetType: 'parking_area',
        parkingAreaId: 'l',
      });
    expect(accessConditionTarget('gate_locked', both)).toEqual({
      targetType: 'put_in',
      putInId: 'p',
    });
  });

  test('a reader of prose is offered no problem, and not the lot, which it was never measured on', () => {
    expect(ACCESS_READ_CHOICES).not.toContain('lot_plowed');
    for (const reason of ACCESS_READ_CHOICES) expect(isAccessCondition(reason)).toBe(true);
  });
});

describe('groupFindings (D742)', () => {
  const found = (id: string, note: string | null | undefined, createdAt = JAN) => ({
    id,
    note,
    createdAt,
  });
  const shape = (findings: ReturnType<typeof found>[]) =>
    groupFindings(findings).map((g) => [g.note, ...g.findings.map((f) => f.id)]);

  test('puts one report’s findings together under its line, where the first of them stood', () => {
    expect(
      shape([
        found('a', 'Park on the left.'),
        found('b', 'Gate code is out.', JAN + 1),
        found('c', ' Park on the left. '),
      ]),
    ).toEqual([
      ['Park on the left.', 'a', 'c'],
      ['Gate code is out.', 'b'],
    ]);
  });

  test('never joins two days’, two lines’, or two with no line', () => {
    expect(
      shape([
        found('a', 'Icy.'),
        found('b', 'Icy.', JAN + 1),
        found('c', undefined),
        found('d', null),
        found('e', ' '),
      ]),
    ).toEqual([
      ['Icy.', 'a'],
      ['Icy.', 'b'],
      [undefined, 'c'],
      [undefined, 'd'],
      [undefined, 'e'],
    ]);
  });

  test('keeps every finding once', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            note: fc.constantFrom('a', ' a', 'b', '', undefined, null),
            createdAt: fc.integer({ min: 0, max: 2 }),
          }),
          { maxLength: 12 },
        ),
        (findings) => {
          const out = groupFindings(findings).flatMap((g) => g.findings);
          expect(out).toHaveLength(findings.length);
          expect(new Set(out)).toEqual(new Set(findings));
        },
      ),
    );
  });
});

describe('ACCESS_CONDITION_REASONS (D197)', () => {
  test('is disjoint from the blocker reasons — a condition never demotes a launch', () => {
    for (const reason of ACCESS_CONDITION_REASONS) {
      expect(ACCESS_ALERT_REASONS as readonly string[]).not.toContain(reason);
      expect(isAccessCondition(reason)).toBe(true);
    }
    for (const reason of ACCESS_ALERT_REASONS) expect(isAccessCondition(reason)).toBe(false);
  });

  test('every reason has the kind its set says — the kind the row stores', () => {
    for (const reason of ACCESS_CONDITION_REASONS)
      expect(accessAlertKindOf(reason)).toBe('condition');
    for (const reason of ACCESS_ALERT_REASONS) expect(accessAlertKindOf(reason)).toBe('blocker');
  });
});

describe('accessFindingClass (D609)', () => {
  test('gives every finding a class', () => {
    for (const reason of ACCESS_REASONS)
      expect(ACCESS_FINDING_CLASSES).toContain(accessFindingClass(reason));
    // What stops somebody is never less than a warning.
    for (const reason of ACCESS_ALERT_REASONS) expect(accessFindingClass(reason)).toBe('blocked');
  });

  test('reads how you get there as a note, and what to slow down for as a caution', () => {
    const of = (kind: string) => ACCESS_REASONS.filter((r) => accessFindingClass(r) === kind);
    expect(of('note')).toEqual(['walk_in', 'plowed_trail', 'lot_plowed', 'other_condition']);
    expect(of('caution')).toEqual(['icy_lot', 'plank_needed']);
    expect(ACCESS_REASONS.filter((r) => ACCESS_CONDITION_REASONS.includes(r as never))).toEqual(
      expect.arrayContaining([...of('note'), ...of('caution')]),
    );
  });

  test('keeps the warning for a reason it does not know', () => {
    expect(accessFindingClass('who_knows')).toBe('blocked');
    expect(accessFindingClass('toString')).toBe('blocked');
  });
});

describe('accessAlertAnswers (D609, D757)', () => {
  const asking = (holds: string) =>
    ACCESS_REASONS.filter((reason) => accessAlertAnswers(reason).holds === holds).sort();

  test('asks whether a thing is still blocked only of what shuts you out', () => {
    expect(asking('Still blocked')).toEqual(
      ['gate_locked', 'other', 'private_no_access', 'road_closed', 'snowed_in'].sort(),
    );
    for (const reason of asking('Still blocked'))
      expect(accessAlertAnswers(reason).over).toBe('It’s open');
  });

  test('asks whether the rest is still true, mud and an unplowed or full lot among them', () => {
    expect(asking('Still true')).toEqual(
      [
        'icy_lot',
        'lot_full',
        'lot_plowed',
        'mud_at_launch',
        'not_plowed',
        'other_condition',
        'plank_needed',
        'plowed_trail',
        'walk_in',
      ].sort(),
    );
    for (const reason of asking('Still true'))
      expect(accessAlertAnswers(reason).over).toBe('Not any more');
  });

  test('those three are the warnings they were, of the kind they were', () => {
    for (const reason of ['mud_at_launch', 'not_plowed', 'lot_full'] as const)
      expect(accessFindingClass(reason)).toBe('blocked');
    expect(accessAlertKindOf('not_plowed')).toBe('blocker');
    expect(accessAlertKindOf('lot_full')).toBe('blocker');
    expect(accessAlertKindOf('mud_at_launch')).toBe('condition');
  });

  test('a reason it doesn’t know is asked about as a problem', () => {
    expect(accessAlertAnswers('who_knows').holds).toBe('Still blocked');
    expect(accessAlertAnswers('toString').holds).toBe('Still blocked');
  });
});

describe('accessAlertVoteControls', () => {
  test('a live claim takes both votes from anyone; a pin, only its author\'s "it\'s open"', () => {
    expect(accessAlertVoteControls({ official: false })).toEqual({
      stillBlocked: true,
      open: true,
    });
    expect(accessAlertVoteControls({ official: false, isOwn: true })).toEqual({
      stillBlocked: true,
      open: true,
    });
    expect(accessAlertVoteControls({ official: true })).toEqual({
      stillBlocked: false,
      open: false,
    });
    expect(accessAlertVoteControls({ official: true, isOwn: true })).toEqual({
      stillBlocked: false,
      open: true,
    });
  });
});
