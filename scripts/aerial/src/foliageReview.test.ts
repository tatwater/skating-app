import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isLeafOnNaipFrame,
  NAIP_CLOUD_KEPT,
  NAIP_EXCLUSIONS,
  NAIP_FOLIAGE_STRIKES,
  NAIP_FOLIAGE_STRIKES_WALK,
  type NaipCandidate,
  type NaipExclusion,
  type NaipFoliageStrike,
  naipCatalogHash,
  naipExclusionsHash,
  quarterQuadCell,
  selectNaipPicks,
} from '@skating/core';
import fc from 'fast-check';
import { afterEach, describe, expect, test } from 'vitest';
import { type FoliageScore, foliageVerdict, greenShare } from './foliage';
import {
  applyFoliageRule,
  costOf,
  FOLIAGE_RULE_APPROVED_ON,
  FOLIAGE_RULE_WORDS,
  FOLIAGE_RULED_OFF_SEASON,
  FOLIAGE_STRIKE_FLOOR,
  FoliageRefusal,
  type FoliageReview,
  type FoliageReviewDeps,
  foliageTargets,
  isYearsBefore,
  olderByLabel,
  proposedStatus,
  REVIEW_STATUS,
  type ReviewCell,
  type ReviewDecision,
  type ReviewFrame,
  readFoliageReviewFile,
  reviewFile,
  reviewFileText,
  runFoliageReview,
  spread,
} from './foliageReview';
import { longDay, shownFrames, writeFoliageSheet } from './foliageSheet';

// ── A small catalog: Vermont cells north of 43.5°N, and one Maine October cell ────────────────────

const f = (
  key: string,
  acquired: string,
  gsd: number,
  state: NaipCandidate['state'] = 'VT',
): NaipCandidate & { thumbnail: string } => ({
  itemId: `${state.toLowerCase()}_${key}_${acquired.replaceAll('-', '')}_${Math.round(gsd * 100)}`,
  key,
  state,
  acquired,
  gsd,
  year: Number(acquired.slice(0, 4)),
  bbox: [0, 0, 0, 0],
  thumbnail: `https://blob.example/${key}-${acquired}.jpg`,
});

/** A score with this share over 1,000 vegetation pixels (`null`: too little vegetation). */
const green = (share: number | null): FoliageScore =>
  share === null
    ? { valid: 1000, veg: 10, turned: 0 }
    : { valid: 1000, veg: 1000, turned: Math.round((1 - share) * 1000) };

// A: the pick scores under the floor → struck, though its replacement is 2.2 years older.
const A = '4407236se';
const aSept25 = f(A, '2025-09-20', 0.3);
const aJune23 = f(A, '2023-06-22', 0.3);
// B: a cheap replacement (as sharp, a year older) → struck.
const B = '4407236sw';
const bSept25 = f(B, '2025-09-20', 0.3);
const bJuly24 = f(B, '2024-07-01', 0.3);
// C: the replacement is 3 years older → kept; its other turned frame is never weighed, never struck.
const C = '4407236ne';
const cSept25 = f(C, '2025-09-20', 0.3);
const cSept23 = f(C, '2023-09-20', 0.3);
const cJune22 = f(C, '2022-06-15', 0.3);
// D: the replacement is coarser → kept.
const D = '4407236nw';
const dSept25 = f(D, '2025-09-20', 0.3);
const dJuly24 = f(D, '2024-07-01', 0.6);
// E: coarser and older → kept.
const E = '4407237se';
const eSept25 = f(E, '2025-09-20', 0.3);
const eJuly21 = f(E, '2021-07-01', 0.6);
// F: nothing green at 0.6 m or better → struck, and it stays the pick (all turned).
const F = '4407237sw';
const fSept23 = f(F, '2023-09-27', 0.3);
const fOct23 = f(F, '2023-10-02', 0.3);
// G: the walk — the pick under the floor is struck; the next, weighed against the same 2020
// replacement, is kept (a single pass against the unstruck pick would have struck both).
const G = '4407237ne';
const gSept25 = f(G, '2025-09-20', 0.3);
const gSept23 = f(G, '2023-09-21', 0.3);
const gJuly20 = f(G, '2020-07-01', 0.3);
// H: a turned frame only in a stack → struck (demoted), no pick changes.
const H = '4407237nw';
const hJuly25 = f(H, '2025-07-01', 0.3);
const hSept24 = f(H, '2024-09-15', 0.3);
// J: kept, its replacement just over two years older (a close call).
const J = '4407238se';
const jSept25 = f(J, '2025-09-20', 0.3);
const jAug23 = f(J, '2023-08-25', 0.3);
// K: a cloud-kept turned pick → never struck.
const K = '4407238sw';
const kSept = f(K, '2025-09-22', 0.6);
const kJuly = f(K, '2019-07-01', 0.6);
// Two borderline picks, one day, with nothing to fall back to; and one with a fallback (L).
const bl1 = f('4407238ne', '2024-09-11', 0.3);
const bl2 = f('4407238nw', '2024-09-11', 0.3);
const L = '4407239se';
const lSept24 = f(L, '2024-09-10', 0.3);
const lJuly22 = f(L, '2022-07-01', 0.6);
// The Maine October cell: no leaf-on frame at all.
const oct = f('4407028ne', '2023-10-02', 0.3, 'ME');
// A frame without a thumbnail: unscored, never turned by default.
const nSept = f('4407239sw', '2025-09-21', 0.3);

const ITEMS = [
  aSept25,
  aJune23,
  bSept25,
  bJuly24,
  cSept25,
  cSept23,
  cJune22,
  dSept25,
  dJuly24,
  eSept25,
  eJuly21,
  fSept23,
  fOct23,
  gSept25,
  gSept23,
  gJuly20,
  hJuly25,
  hSept24,
  jSept25,
  jAug23,
  kSept,
  kJuly,
  bl1,
  bl2,
  lSept24,
  lJuly22,
  oct,
  nSept,
  // Dropped before scoring: coarse, outside its state, and a duplicate.
  f(A, '2025-09-25', 1),
  f('4207239sw', '2025-09-20', 0.6, 'ME'),
  aSept25,
];

const SCORES = new Map<string, FoliageScore | null>([
  [aSept25.itemId, green(0.37)],
  [bSept25.itemId, green(0.5)],
  [cSept25.itemId, green(0.5)],
  [cSept23.itemId, green(0.2)],
  [dSept25.itemId, green(0.42)],
  [eSept25.itemId, green(0.55)],
  [fSept23.itemId, green(0.2)],
  [fOct23.itemId, green(0.1)],
  [gSept25.itemId, green(0.3)],
  [gSept23.itemId, green(0.5)],
  [hSept24.itemId, green(0.05)],
  [jSept25.itemId, green(0.59)],
  [kSept.itemId, green(0.02)],
  [bl1.itemId, green(0.66)],
  [bl2.itemId, green(0.68)],
  [lSept24.itemId, green(0.65)],
  [oct.itemId, green(null)],
]);

const STRUCK = [aSept25, bSept25, fSept23, gSept25, hSept24].map((x) => x.itemId);

function deps(over: Partial<FoliageReviewDeps> = {}) {
  const lines: string[] = [];
  const scored: string[] = [];
  const base: FoliageReviewDeps = {
    walk: async () => ({
      walkedOn: '2026-11-26',
      perState: { VT: ITEMS.length },
      pages: { VT: 1 },
      items: ITEMS,
      walked: false,
    }),
    score: async (targets) => {
      scored.push(...targets.map((t) => t.itemId));
      return new Map(targets.map((t) => [t.itemId, SCORES.get(t.itemId) ?? null]));
    },
    log: (l) => lines.push(l),
    exclusions: [],
    committed: [],
    kept: [kSept.itemId],
    ruledOffSeason: [F, bl1.key, '4407239nw'],
    ...over,
  };
  return { deps: base, lines, scored };
}

const review = async (over: Partial<FoliageReviewDeps> = {}) =>
  runFoliageReview({ campaign: 'naip-20261127' }, deps(over).deps);

const rule = (over: Parameters<typeof applyFoliageRule>[2] = {}) =>
  applyFoliageRule(ITEMS, SCORES, { exclusions: [], kept: [kSept.itemId], ...over });

// ── The parts ────────────────────────────────────────────────────────────────────────────────────

describe('foliageTargets', () => {
  test('every candidate flown from 1 September, once, in its state, sharp enough, not struck', () => {
    const cloud: NaipExclusion = {
      itemId: bl2.itemId,
      reason: 'cloud',
      reviewedBy: 'founder',
      reviewedOn: '2026-11-25',
    };
    const ids = foliageTargets(ITEMS, [cloud]).map((t) => t.itemId);
    expect(ids).toEqual(
      [
        aSept25,
        bSept25,
        cSept25,
        cSept23,
        dSept25,
        eSept25,
        fSept23,
        fOct23,
        gSept25,
        gSept23,
        hSept24,
        jSept25,
        kSept,
        bl1,
        lSept24,
        oct,
        nSept,
      ]
        .map((t) => t.itemId)
        .sort(),
    );
  });
});

describe('isYearsBefore', () => {
  test('calendar years: the same day two years back is two years older; a day after is not', () => {
    expect(isYearsBefore('2025-09-20', '2023-09-20', 2)).toBe(true);
    expect(isYearsBefore('2025-09-20', '2023-09-21', 2)).toBe(false);
    expect(isYearsBefore('2025-09-20', '2019-07-01', 2)).toBe(true);
    expect(isYearsBefore('2024-02-29', '2022-02-28', 2)).toBe(true);
    expect(isYearsBefore('2024-02-29', '2022-03-01', 2)).toBe(false);
  });
});

describe('applyFoliageRule', () => {
  test('strikes under the floor, or for a cheap replacement; keeps a costly one, saying why', () => {
    const r = rule();
    expect(r.strikes.map((s) => s.itemId).sort()).toEqual([...STRUCK].sort());
    const why = Object.fromEntries(
      r.decisions.map((d) => [d.frame.itemId, [d.struck, d.why, d.replacement.itemId]]),
    );
    expect(why).toEqual({
      [aSept25.itemId]: [true, 'underFloor', aJune23.itemId],
      [bSept25.itemId]: [true, 'cheapReplacement', bJuly24.itemId],
      [cSept25.itemId]: [false, 'older', cJune22.itemId],
      [dSept25.itemId]: [false, 'coarser', dJuly24.itemId],
      [eSept25.itemId]: [false, 'coarserAndOlder', eJuly21.itemId],
      [fSept23.itemId]: [true, 'noGreenReplacement', fSept23.itemId],
      [gSept25.itemId]: [true, 'underFloor', gJuly20.itemId],
      [gSept23.itemId]: [false, 'older', gJuly20.itemId],
      [hSept24.itemId]: [true, 'notAPick', hJuly25.itemId],
      [jSept25.itemId]: [false, 'older', jAug23.itemId],
    });
    // Entries are one per frame, reviewed by the founder on the day he approved the rule.
    for (const s of r.strikes) {
      expect(s).toEqual({
        itemId: s.itemId,
        reason: 'turned',
        reviewedBy: 'founder',
        reviewedOn: FOLIAGE_RULE_APPROVED_ON,
      });
    }
    // Sorted by state, day and item id.
    expect(r.strikes.map((s) => s.itemId)).toEqual(
      [fSept23, hSept24, aSept25, bSept25, gSept25].map((x) => x.itemId),
    );
  });

  test('a pick scoring exactly 0.4 is at the floor, not under it: its costly replacement keeps it', () => {
    const at = f(A, '2025-09-20', 0.3);
    const old = f(A, '2021-07-01', 0.3);
    const scores = new Map([[at.itemId, green(FOLIAGE_STRIKE_FLOOR)]]);
    const r = applyFoliageRule([at, old], scores, { exclusions: [], kept: [] });
    expect(r.decisions.map((d) => [d.struck, d.why])).toEqual([[false, 'older']]);
    const under = new Map([[at.itemId, green(0.399)]]);
    expect(applyFoliageRule([at, old], under, { exclusions: [], kept: [] }).strikes).toHaveLength(
      1,
    );
  });

  test('never a cloud-kept frame, an October frame, or a frame a ruling decides', () => {
    const rulings: NaipFoliageStrike[] = [
      {
        flight: { state: 'VT', acquired: '2025-09-20' },
        keep: [cSept25.itemId],
        reason: 'turned',
        reviewedBy: 'founder',
        reviewedOn: '2026-12-01',
      },
    ];
    const ids = rule({ rulings }).strikes.map((s) => s.itemId);
    expect(ids).not.toContain(kSept.itemId);
    expect(ids).not.toContain(fOct23.itemId);
    // The ruled day is the ruling's: the rule leaves every frame of it alone, struck or kept.
    for (const x of [aSept25, bSept25, cSept25, gSept25, jSept25])
      expect(ids).not.toContain(x.itemId);
    // Without the cloud review's list, the cloud-kept frame is struck like any other.
    expect(rule({ kept: [] }).strikes.map((s) => s.itemId)).toContain(kSept.itemId);
  });

  test('a stricter threshold strikes more; the defaults are the committed lists and 0.6', () => {
    expect(rule({ threshold: 0.8 }).strikes.length).toBeGreaterThan(rule().strikes.length);
    const byDefault = applyFoliageRule(ITEMS, SCORES);
    // Not cloud-kept by the committed list: K's turned pick is weighed, and is under the floor.
    expect(byDefault.decisions.find((d) => d.key === K)?.why).toBe('underFloor');
  });
});

// ── The rule, as properties ──────────────────────────────────────────────────────────────────────

const CELLS = ['4407236se', '4407236sw', '4407236ne', '4407236nw'];
const DAYS = ['06-15', '07-10', '08-20', '09-05', '09-20', '09-28', '10-02'];
const frameArb = (key: string) =>
  fc.record({
    year: fc.integer({ min: 2018, max: 2025 }),
    day: fc.constantFrom(...DAYS),
    gsd: fc.constantFrom(0.3, 0.6),
    share: fc.oneof(fc.double({ min: 0, max: 1, noNaN: true }), fc.constant(null)),
    key: fc.constant(key),
  });
const cellArb = (key: string) => fc.array(frameArb(key), { minLength: 1, maxLength: 6 });
type Gen = { year: number; day: string; gsd: number; share: number | null; key: string };
const build = (gens: readonly Gen[]) => {
  const cands: NaipCandidate[] = [];
  const scores = new Map<string, FoliageScore | null>();
  gens.forEach((g, i) => {
    const c = { ...f(g.key, `${g.year}-${g.day}`, g.gsd), itemId: `vt_${g.key}_${i}` };
    cands.push(c);
    scores.set(c.itemId, green(g.share));
  });
  return { cands, scores };
};
const isTurnedFrame = (c: NaipCandidate, scores: ReadonlyMap<string, FoliageScore | null>) =>
  c.acquired.slice(5) >= '09-01' &&
  isLeafOnNaipFrame(c.acquired, quarterQuadCell(c.key).minLat + 1 / 32) &&
  foliageVerdict(scores.get(c.itemId)) === 'turned';
const strikeOf = (itemId: string): NaipFoliageStrike => ({
  itemId,
  reason: 'turned',
  reviewedBy: 'founder',
  reviewedOn: FOLIAGE_RULE_APPROVED_ON,
});

describe('applyFoliageRule, as properties', () => {
  test('the answer is stable: every struck pick deserved striking, every kept one keeping', () => {
    // The rule's fixed point, checked from outside: with the rule's strikes, (1) only turned frames
    // are struck; (2) a turned pick left standing scores at the floor or over and its cell's
    // replacement is coarser or two or more years older; (3) unstriking any one struck frame that
    // would then be the pick gives a frame that is under the floor or has a cheap replacement, or a
    // cell with nothing green; (4) a pick that moved and isn't turned is the replacement.
    fc.assert(
      fc.property(cellArb(CELLS[0] as string), (gens) => {
        const { cands, scores } = build(gens);
        const { strikes } = applyFoliageRule(cands, scores, { exclusions: [], kept: [] });
        const struck = new Set(strikes.map((s) => (s as { itemId: string }).itemId));
        const turned = cands.filter((c) => isTurnedFrame(c, scores));
        for (const id of struck) expect(turned.map((t) => t.itemId)).toContain(id);
        const pickWith = (ids: Iterable<string>) =>
          selectNaipPicks(cands, [], [...ids].map(strikeOf)).picks[0];
        const all = pickWith(turned.map((t) => t.itemId));
        const R = all?.pick as NaipCandidate;
        const noGreen =
          selectNaipPicks(
            cands,
            [],
            turned.map((t) => strikeOf(t.itemId)),
          ).offSeason.length > 0;
        const share = (c: NaipCandidate) =>
          greenShare(scores.get(c.itemId) as FoliageScore) as number;
        const deservesStrike = (c: NaipCandidate) =>
          noGreen ||
          share(c) < FOLIAGE_STRIKE_FLOOR ||
          (!(R.gsd > c.gsd + 0.005) && !isYearsBefore(c.acquired, R.acquired, 2));
        const final = pickWith(struck)?.pick as NaipCandidate;
        if (turned.some((t) => t.itemId === final.itemId) && !noGreen) {
          expect(deservesStrike(final)).toBe(false);
        }
        for (const id of struck) {
          const p = pickWith([...struck].filter((s) => s !== id))?.pick as NaipCandidate;
          if (p.itemId === id) expect(deservesStrike(p)).toBe(true);
        }
        const before = pickWith([])?.pick as NaipCandidate;
        if (final.itemId !== before.itemId && !turned.some((t) => t.itemId === final.itemId)) {
          expect(final.itemId).toBe(R.itemId);
        }
      }),
      { numRuns: 600 },
    );
  });

  test("the answer doesn't depend on the order of the catalog, and cells never interact", () => {
    fc.assert(
      fc.property(fc.tuple(...CELLS.map(cellArb)), fc.infiniteStream(fc.nat()), (cells, noise) => {
        const { cands, scores } = build(cells.flat());
        const opts = { exclusions: [], kept: [] };
        const whole = applyFoliageRule(cands, scores, opts);
        const shuffled = [...cands]
          .map((c) => [noise.next().value as number, c] as const)
          .sort((a, b) => a[0] - b[0])
          .map(([, c]) => c);
        expect(applyFoliageRule(shuffled, scores, opts)).toEqual(whole);
        // Cell by cell, the same strikes as over the whole catalog.
        const perCell = CELLS.flatMap(
          (key) =>
            applyFoliageRule(
              cands.filter((c) => c.key === key),
              scores,
              opts,
            ).strikes,
        );
        expect(new Set(perCell.map((s) => JSON.stringify(s)))).toEqual(
          new Set(whole.strikes.map((s) => JSON.stringify(s))),
        );
      }),
      { numRuns: 200 },
    );
  });

  test('a kept pick stays the pick, and a struck one never is unless nothing green is left', () => {
    fc.assert(
      fc.property(cellArb(CELLS[1] as string), (gens) => {
        const { cands, scores } = build(gens);
        const r = applyFoliageRule(cands, scores, { exclusions: [], kept: [] });
        const sel = selectNaipPicks(cands, [], r.strikes);
        const pick = sel.picks[0]?.pick.itemId;
        for (const d of r.decisions) {
          if (!d.struck) expect(pick).toBe(d.frame.itemId);
          else if (sel.offSeason.length === 0) expect(pick).not.toBe(d.frame.itemId);
        }
      }),
      { numRuns: 400 },
    );
  });
});

// ── The review file ──────────────────────────────────────────────────────────────────────────────

describe('the review file', () => {
  test('reads back what reviewFile writes: the rule, its strikes, the kept picks, the known cells', async () => {
    const r = await review();
    const file = reviewFile(r);
    expect(file.status).toBe(REVIEW_STATUS);
    expect([
      file.reviewedBy,
      file.reviewedOn,
      file.measureVersion,
      file.threshold,
      file.floor,
    ]).toEqual(['founder', FOLIAGE_RULE_APPROVED_ON, 2, 0.6, 0.4]);
    expect(file.rule.join(' ')).toContain('no flight day is struck whole');
    expect(file.kept.map((k) => [k.key, k.why, k.replacement.itemId])).toEqual([
      [C, 'older', cJune22.itemId],
      [D, 'coarser', dJuly24.itemId],
      [G, 'older', gJuly20.itemId],
      [E, 'coarserAndOlder', eJuly21.itemId],
      [J, 'older', jAug23.itemId],
    ]);
    expect(file.kept[0]).toMatchObject({ itemId: cSept25.itemId, score: 0.5, gsd: 0.3 });
    expect(readFoliageReviewFile(JSON.stringify(file))).toEqual(file);
    // As text: one line an entry, and it reads back the same.
    const text = reviewFileText(file);
    expect(readFoliageReviewFile(text)).toEqual(file);
    expect(text).toContain(`    ${JSON.stringify(file.strikes[0])},\n`);
    expect(reviewFileText({ ...file, kept: [] })).toContain('"kept": []');
  });

  test.each([
    ['no strikes', { kept: [] }],
    ['no kept', { strikes: [] }],
    [
      'a strike without a day',
      {
        kept: [],
        strikes: [{ flight: { state: 'VT' }, keep: [], reason: 'turned', reviewedBy: 'founder' }],
      },
    ],
    [
      'a strike without keep',
      {
        kept: [],
        strikes: [
          {
            flight: { state: 'VT', acquired: '2025-09-20' },
            reason: 'turned',
            reviewedBy: 'founder',
          },
        ],
      },
    ],
    [
      'a frame without an id',
      { kept: [], strikes: [{ itemId: 3, reason: 'turned', reviewedBy: 'founder' }] },
    ],
    [
      'another reason',
      { kept: [], strikes: [{ itemId: 'x', reason: 'cloud', reviewedBy: 'founder' }] },
    ],
    [
      'a proposed entry',
      { kept: [], strikes: [{ itemId: 'x', reason: 'turned', reviewedBy: 'proposed' }] },
    ],
  ])('refuses %s', (_, file) => {
    expect(() => readFoliageReviewFile(JSON.stringify(file))).toThrow();
  });

  test('reads a whole-day ruling', () => {
    const strikes = [
      {
        flight: { state: 'VT', acquired: '2025-09-20' },
        keep: [],
        reason: 'turned',
        reviewedBy: 'founder',
        reviewedOn: '2026-12-01',
      },
    ];
    expect(readFoliageReviewFile(JSON.stringify({ strikes, kept: [] })).strikes).toEqual(strikes);
  });
});

describe('spread and costOf', () => {
  test('spread takes n evenly, ends included', () => {
    expect(spread([1, 2, 3, 4, 5], 3)).toEqual([1, 3, 5]);
    expect(spread([1, 2], 3)).toEqual([1, 2]);
    expect(spread([1, 2, 3], 1)).toEqual([1]);
    expect(spread([1, 2, 3], 0)).toEqual([]);
  });

  const frame = (acquired: string, gsd: number): ReviewFrame => ({
    itemId: acquired,
    key: A,
    state: 'VT',
    acquired,
    gsd,
    green: null,
    verdict: 'notJudged',
  });
  const cell = (from: ReviewFrame, to: ReviewFrame): ReviewCell => ({
    key: A,
    from,
    to,
    offSeason: null,
  });

  test('counts only changed cells: sharpness lost and mean years older', () => {
    const same = frame('2025-09-20', 0.3);
    expect(costOf([cell(same, same)])).toEqual({ cells: 0, sharpToCoarse: 0, yearsOlder: 0 });
    const c = costOf([
      cell(frame('2025-09-20', 0.3), frame('2021-09-20', 0.6)),
      cell(frame('2025-09-20', 0.3), frame('2023-09-20', 0.3)),
      cell(same, same),
    ]);
    expect(c.cells).toBe(2);
    expect(c.sharpToCoarse).toBe(1);
    expect(c.yearsOlder).toBeCloseTo(3, 2);
  });
});

// ── The whole review ─────────────────────────────────────────────────────────────────────────────

describe('runFoliageReview', () => {
  test('scores what it should, once, and logs how many', async () => {
    const d = deps();
    await runFoliageReview({ campaign: 'naip-20261127' }, d.deps);
    expect(d.scored).toHaveLength(18);
    expect(d.lines).toEqual(['[foliage] scoring 18 frames flown from 1 September']);
  });

  test('measures what the strikes do, cell by cell and state by state', async () => {
    const r = await review();
    expect([r.campaign, r.walkedOn, r.threshold]).toEqual(['naip-20261127', '2026-11-26', 0.6]);
    expect([r.scored, r.unscored, r.verdicts]).toEqual([
      17,
      1,
      { turned: 13, borderline: 3, green: 0, noVerdict: 2 },
    ]);
    expect(r.strikes.map((s) => (s as { itemId: string }).itemId).sort()).toEqual(
      [...STRUCK].sort(),
    );
    expect(r.cellsTotal).toBe(15);
    // A → June 2023, B → July 2024, G → its own September 2023 frame (kept).
    expect(r.total.cells).toBe(3);
    expect(r.total.sharpToCoarse).toBe(0);
    const vt = r.states.find((s) => s.state === 'VT');
    expect(vt).toMatchObject({ cells: 14, changed: 3, sharpToCoarse: 0 });
    expect(vt?.mix).toContainEqual({ flight: '2025 · 0.3 m', cells: 6 });
    expect(r.states.find((s) => s.state === 'ME')).toMatchObject({
      cells: 1,
      changed: 0,
      yearsOlderAll: 0,
    });
  });

  test('lays out each flight day: its counts, its struck frames, its cells and where they fall', async () => {
    const r = await review();
    const day = r.days.find((d) => d.acquired === '2025-09-20');
    expect(day?.counts).toEqual({ turned: 7, borderline: 0, green: 0, noVerdict: 0 });
    expect(day?.struck).toEqual({
      whole: false,
      frames: [aSept25, bSept25, gSept25].map((x) => x.itemId),
    });
    expect(day?.changed.map((c) => c.key)).toEqual([A, B, G]);
    expect(day?.fallsTo).toEqual([
      { flight: 'VT 2023-06-22 0.3 m', cells: 1 },
      { flight: 'VT 2023-09-21 0.3 m', cells: 1 },
      { flight: 'VT 2024-07-01 0.3 m', cells: 1 },
    ]);
    // F keeps its turned frame: no green one is left.
    const kept = r.days.find((d) => d.acquired === '2023-09-27');
    expect(kept?.changed).toEqual([]);
    expect(kept?.keptOffSeason.map((c) => [c.key, c.offSeason])).toEqual([[F, 'allTurned']]);
    expect(r.days.map((d) => d.acquired)).toEqual(['2025-09-20', '2023-09-27']);
    expect(r.quietDays.map((d) => [d.acquired, d.struck])).toEqual([
      ['2024-09-15', { whole: false, frames: [hSept24.itemId] }],
    ]);
  });

  test('names every known off-season cell, and why each pick still reads turned', async () => {
    const r = await review();
    expect(r.offSeason.map((c) => [c.key, c.why])).toEqual([
      ['4407028ne', 'noLeafOn'],
      [F, 'allTurned'],
    ]);
    // The ruling's cells join, once each; one not in the catalog is skipped.
    expect(r.knownOffSeason.map((c) => [c.key, c.why])).toEqual([
      ['4407028ne', 'noLeafOn'],
      [F, 'allTurned'],
      [bl1.key, 'ruled'],
    ]);
    expect(r.stillTurned.map((t) => [t.key, t.why])).toEqual([
      [C, 'keptByRule'],
      [D, 'keptByRule'],
      [G, 'keptByRule'],
      [E, 'keptByRule'],
      [F, 'allTurned'],
      [J, 'keptByRule'],
      [K, 'cloudKept'],
    ]);
  });

  test('a whole-day ruling is applied as it stands; a turned pick it keeps is named as not struck', async () => {
    const rulings: NaipFoliageStrike[] = [
      {
        flight: { state: 'VT', acquired: '2025-09-20' },
        keep: [aSept25.itemId, cSept25.itemId],
        reason: 'turned',
        reviewedBy: 'founder',
        reviewedOn: '2026-12-01',
      },
    ];
    const r = await review({ rulings });
    expect(r.stillTurned.find((t) => t.key === A)?.why).toBe('notStruck');
    expect(r.strikes[0]).toEqual(rulings[0]);
    const day = r.days.find((d) => d.acquired === '2025-09-20');
    expect(day?.struck.whole).toBe(true);
    // By default the rulings are the committed list's whole-day entries.
    const byDefault = await review({ committed: rulings });
    expect(byDefault.strikes[0]).toEqual(rulings[0]);
    expect(byDefault.committed.matches).toBe(false);
  });

  test('says whether the committed list matches, and what differs', async () => {
    const r = await review();
    expect(r.committed).toEqual({
      matches: false,
      missing: [...STRUCK].sort(),
      extra: [],
      sameWalk: true,
    });
    const same = await review({ committed: r.strikes });
    expect(same.committed).toEqual({ matches: true, missing: [], extra: [], sameWalk: true });
    const off = await review({ committed: [...r.strikes.slice(1), strikeOf('gone')] });
    expect(off.committed.missing).toHaveLength(1);
    expect(off.committed.extra).toEqual(['gone']);
    // The same strikes from another walk or cloud review don't match: the select stage would refuse.
    const walk = {
      campaign: 'naip-20261127',
      walkedOn: '2026-11-26',
      items: ITEMS.length,
      catalogHash: naipCatalogHash(ITEMS),
      exclusionsHash: naipExclusionsHash([]),
    };
    const sameWalk = await review({ committed: r.strikes, committedWalk: walk });
    expect(sameWalk.committed.matches).toBe(true);
    for (const other of [
      { walkedOn: '2026-11-25' },
      { items: 1 },
      { catalogHash: '0' },
      { exclusionsHash: '0' },
    ]) {
      const r2 = await review({ committed: r.strikes, committedWalk: { ...walk, ...other } });
      expect(r2.committed).toMatchObject({
        matches: false,
        missing: [],
        extra: [],
        sameWalk: false,
      });
    }
    const dir = mkdtempSync(join(tmpdir(), 'aerial-foliage-'));
    dirs.push(dir);
    const r3 = await review({ committed: r.strikes, committedWalk: { ...walk, items: 1 } });
    const page = readFileSync(writeFoliageSheet(dir, join(dir, 'none'), r3), 'utf8');
    expect(page).toContain(
      '0 entries to add, 0 to remove, and it was made from another catalog walk or cloud review',
    );
  });

  test('at a threshold other than the founder’s, every strike and the file are only proposed', async () => {
    const at = await runFoliageReview({ campaign: 'naip-20261127', threshold: 0.7 }, deps().deps);
    expect(at.strikes.length).toBeGreaterThan(0);
    expect(at.strikes.every((s) => s.reviewedBy === 'proposed')).toBe(true);
    const file = reviewFile(at);
    expect([file.status, file.reviewedBy]).toEqual([proposedStatus(0.7), 'proposed']);
    expect(() => readFoliageReviewFile(reviewFileText(file))).toThrow(
      /not a reviewed foliage strike/,
    );
    const dir = mkdtempSync(join(tmpdir(), 'aerial-foliage-'));
    dirs.push(dir);
    const page = readFileSync(writeFoliageSheet(dir, join(dir, 'none'), at), 'utf8');
    expect(page).toContain('<b>Not reviewed</b>: run at 0.7, not the 0.6 you approved');
    expect((await review()).strikes.every((s) => s.reviewedBy === 'founder')).toBe(true);
  });

  test('shows the closest calls: near the floor, and near two years', async () => {
    const r = await review();
    expect(r.closest.floor.map((d) => [d.key, d.struck])).toEqual([
      [A, true],
      [D, false],
    ]);
    expect(r.closest.years.map((d) => [d.key, d.struck])).toEqual([[J, false]]);
  });

  test('shows borderline picks with what striking them too would do', async () => {
    const r = await review();
    expect(r.borderline.map((b) => [b.day.acquired, b.picks.map((p) => [p.key, p.green])])).toEqual(
      [
        [
          '2024-09-11',
          [
            ['4407238ne', 0.66],
            ['4407238nw', 0.68],
          ],
        ],
        ['2024-09-10', [[L, 0.65]]],
      ],
    );
    expect(r.borderline[0]?.ifStruck.cells).toBe(0);
    expect(r.borderline[1]?.ifStruck).toMatchObject({ cells: 1, sharpToCoarse: 1 });
  });

  test('refuses strikes that move a pick the cloud review kept', async () => {
    const rulings: NaipFoliageStrike[] = [
      {
        flight: { state: 'VT', acquired: '2025-09-22' },
        keep: [],
        reason: 'turned',
        reviewedBy: 'founder',
        reviewedOn: '2026-12-01',
      },
    ];
    await expect(review({ rulings })).rejects.toThrow(
      /move 4407238sw, whose pick the cloud review kept/,
    );
  });

  test('refuses strikes the whole-catalog proof fails', async () => {
    const check = () => ({ holes: ['x'], noCandidate: [], violations: ['y'] });
    await expect(review({ check })).rejects.toThrow(FoliageRefusal);
    await expect(review({ check })).rejects.toThrow(/hole x; y/);
  });

  test('takes another threshold, and reads the committed lists by default', async () => {
    const strict = await runFoliageReview(
      { campaign: 'naip-20261127', threshold: 0.7 },
      deps().deps,
    );
    expect(strict.borderline).toEqual([]);
    expect(strict.strikes.length).toBeGreaterThan(STRUCK.length);
    const d = deps();
    const { exclusions: _e, committed: _c, kept: _k, ruledOffSeason: _r, ...rest } = d.deps;
    const byDefault = await runFoliageReview({ campaign: 'naip-20261127' }, rest);
    expect(byDefault.stillTurned.find((t) => t.key === K)).toBeUndefined(); // not cloud-kept there
    expect(byDefault.knownOffSeason.filter((c) => c.why === 'ruled')).toEqual([]);
    expect(byDefault.committed.matches).toBe(false);
  });

  test('the ruling names the 80 western Maine cells, sorted, once each', () => {
    expect(FOLIAGE_RULED_OFF_SEASON).toHaveLength(80);
    expect([...FOLIAGE_RULED_OFF_SEASON].sort()).toEqual(FOLIAGE_RULED_OFF_SEASON);
    expect(new Set(FOLIAGE_RULED_OFF_SEASON).size).toBe(80);
    for (const key of FOLIAGE_RULED_OFF_SEASON) expect(key).toMatch(/^4[45]0(6|7)\d{3}[ns][ew]$/);
  });
});

// ── The committed list ───────────────────────────────────────────────────────────────────────────

describe('the committed list (naip-20261127, reviewed by rule 2026-11-28)', () => {
  // The review file of the walk core's list names: a list committed from another walk brings its own.
  const campaign = (NAIP_FOLIAGE_STRIKES_WALK as { campaign: string }).campaign;
  const file = readFoliageReviewFile(
    readFileSync(join(import.meta.dirname, '..', 'review', `${campaign}-foliage.json`), 'utf8'),
  );

  test("core's NAIP_FOLIAGE_STRIKES is exactly the review file's strikes, every one confirmed", () => {
    expect(NAIP_FOLIAGE_STRIKES).toEqual(file.strikes);
    // The select stage's refusal of an unconfirmed list (`select.unconfirmedStrikes`) reads this.
    expect(NAIP_FOLIAGE_STRIKES.filter((s) => s.reviewedBy !== 'founder')).toEqual([]);
    expect([file.status, file.rule, file.reviewedBy, file.reviewedOn]).toEqual([
      REVIEW_STATUS,
      FOLIAGE_RULE_WORDS,
      'founder',
      FOLIAGE_RULE_APPROVED_ON,
    ]);
    expect([file.campaign, file.walkedOn, file.measureVersion, file.threshold, file.floor]).toEqual(
      ['naip-20261127', '2026-11-26', 2, 0.6, FOLIAGE_STRIKE_FLOOR],
    );
    // The walk the list is confirmed for, which the select stage holds every build to.
    expect(NAIP_FOLIAGE_STRIKES_WALK).toEqual({
      campaign: file.campaign,
      walkedOn: file.walkedOn,
      items: file.items,
      catalogHash: file.catalogHash,
      exclusionsHash: file.exclusionsHash,
    });
  });

  test('the cloud review stands: no strike names a frame it struck or kept', () => {
    const named = new Set(file.strikes.map((s) => (s as { itemId: string }).itemId));
    for (const id of [...NAIP_EXCLUSIONS.map((e) => e.itemId), ...NAIP_CLOUD_KEPT]) {
      expect(named.has(id)).toBe(false);
    }
  });

  test('every kept pick says why and what it would have had; every ruled cell stays named', () => {
    for (const k of file.kept) {
      expect(['coarser', 'older', 'coarserAndOlder']).toContain(k.why);
      expect(k.score as number).toBeGreaterThanOrEqual(FOLIAGE_STRIKE_FLOOR);
      expect(k.score as number).toBeLessThan(0.6);
      expect(k.replacement.itemId).not.toBe(k.itemId);
    }
    const known = new Map(file.knownOffSeason.map((c) => [c.key, c.why]));
    for (const key of FOLIAGE_RULED_OFF_SEASON) expect(known.has(key)).toBe(true);
    expect(file.knownOffSeason.filter((c) => c.why === 'noLeafOn')).toHaveLength(6);
  });
});

// ── The sheet ────────────────────────────────────────────────────────────────────────────────────

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('writeFoliageSheet', () => {
  test('writes the page, its numbers and the thumbnails it shows', async () => {
    const r: FoliageReview = await review();
    const dir = mkdtempSync(join(tmpdir(), 'aerial-foliage-'));
    dirs.push(dir);
    const thumbs = join(dir, 'thumbs-in');
    mkdirSync(thumbs);
    writeFileSync(join(thumbs, `${aSept25.itemId}.jpg`), 'jpeg');
    const html = writeFoliageSheet(join(dir, 'sheet'), thumbs, r);
    const page = readFileSync(html, 'utf8');
    // A struck frame is demoted, not dropped: the sheet never tells him a cell can't show one.
    expect(page).toContain('only where nothing green has pixels');
    expect(page).toContain('<title>Summer aerial foliage review</title>');
    expect(page).toContain('Reviewed by you on 28 Nov 2026, by rule');
    expect(page).toContain('Applied, the list changes 3 cells');
    expect(page).toContain('no flight day is struck whole');
    expect(page).toContain('Vermont · 20 Sep 2025 · 0.3 m');
    expect(page).toContain('Struck: 3 frames of it; the rest of the day stays.');
    expect(page).toContain("1 cell keeps this day's frame anyway");
    expect(page).toContain('Falls back to: VT 2023-06-22 0.3 m ×1');
    expect(page).toContain('Kept though turned (5)');
    expect(page).toContain('two or more years older, though no coarser: 3 picks');
    expect(page).toContain('coarser, though less than two years older: 1 pick');
    expect(page).toContain('both coarser and two or more years older: 1 pick');
    expect(page).toContain('Known off-season cells (3)');
    expect(page).toContain('its pick no longer reaches the off-season step');
    expect(page).toContain('Within 0.05 of the 0.4 floor: 2');
    expect(page).toContain('within three months of 2 years older: 1');
    expect(page).toContain('Borderline picks, 0.6–0.7 (3)');
    expect(page).toContain('11 Sep 2024: 2 picks');
    expect(page).toContain('10 Sep 2024: 1 pick<');
    expect(page).toContain('4407238sw (kept by the cloud review)');
    expect(page).toContain('green: too little vegetation to say');
    expect(page).toContain('The committed list differs from this review');
    expect(page).toContain('about 130 picks');
    // No code names on the page.
    for (const word of ['allTurned', 'noLeafOn', 'underFloor', 'D354', 'D319', '§']) {
      expect(page).not.toContain(word);
    }
    expect(existsSync(join(dir, 'sheet', 'thumbs', `${aSept25.itemId}.jpg`))).toBe(true);
    expect(existsSync(join(dir, 'sheet', 'thumbs', `${bSept25.itemId}.jpg`))).toBe(false);
    const numbers = JSON.parse(readFileSync(join(dir, 'sheet', 'review.json'), 'utf8'));
    expect(numbers.before).toBeUndefined();
    expect(numbers.total.cells).toBe(3);
  });

  test('says when the committed list matches, a day a ruling struck whole, and a turned pick it kept', async () => {
    const first = await review();
    const rulings: NaipFoliageStrike[] = [
      {
        flight: { state: 'VT', acquired: '2025-09-20' },
        keep: [aSept25.itemId],
        reason: 'turned',
        reviewedBy: 'founder',
        reviewedOn: '2026-12-01',
      },
    ];
    const r = await review({ rulings, committed: [...rulings, ...first.strikes] });
    const dir = mkdtempSync(join(tmpdir(), 'aerial-foliage-'));
    dirs.push(dir);
    const page = readFileSync(writeFoliageSheet(dir, join(dir, 'none'), r), 'utf8');
    expect(page).toContain('Struck whole, by your ruling for the day.');
    expect(page).toContain('4407236se (not struck)');
    expect(shownFrames(r).length).toBeGreaterThan(0);
    const same = await review({ committed: first.strikes });
    const page2 = readFileSync(writeFoliageSheet(join(dir, 'b'), join(dir, 'none'), same), 'utf8');
    expect(page2).toContain('The committed list matches this review exactly.');
  });

  test("the closest calls' age reads as the rule decides: calendar years, then days", async () => {
    // 729 days was "2.0 yr" (days over 365.25) beside a struck cheap replacement: less than two
    // calendar years is what the rule weighs, so it reads 1 yr 364 d; the kept one 2 yr 7 d.
    expect(olderByLabel('2025-09-20', '2023-09-22')).toBe('1 yr 364 d');
    expect(olderByLabel('2025-09-20', '2023-09-20')).toBe('2 yr 0 d');
    expect(olderByLabel('2023-09-28', '2021-09-21')).toBe('2 yr 7 d');
    expect(olderByLabel('2023-09-26', '2025-09-20')).toBe('newer by 1 yr 360 d');
    expect(olderByLabel('2024-09-16', '2019-09-17')).toBe('4 yr 365 d');
    const r = await review();
    const dir = mkdtempSync(join(tmpdir(), 'aerial-foliage-'));
    dirs.push(dir);
    const page = readFileSync(writeFoliageSheet(dir, join(dir, 'none'), r), 'utf8');
    const d = r.decisions.find((x) => x.why !== 'notAPick') as ReviewDecision;
    expect(page).toContain(`<td>${olderByLabel(d.frame.acquired, d.replacement.acquired)}</td>`);
    expect(page).not.toMatch(/<td>-?\d+\.\d yr<\/td><\/tr>/);
  });

  test('longDay', () => {
    expect(longDay('2023-09-27')).toBe('27 Sep 2023');
    expect(longDay('2024-01-02')).toBe('2 Jan 2024');
  });
});
