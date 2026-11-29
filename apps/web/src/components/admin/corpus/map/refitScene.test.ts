import { describe, expect, it } from 'vitest';

import { ALTON, WINNIPESAUKEE_OUTLINE } from '../handlers/Refits/refitsFixtures';
import { refitMapScene, ringsPolygon, shoreRuns, THUMB, thumbDrawing } from './refitScene';

const LABELS = {
  drawn: 'As drawn',
  refit: 'Re-fit',
  before: 'Shore before 12 Oct',
  now: 'Shore now',
};
const input = {
  lake: WINNIPESAUKEE_OUTLINE,
  drawn: ALTON.drawnOutline,
  refit: ALTON.refitOutline,
  shoreBefore: ALTON.shoreBefore,
  chords: ALTON.chords,
  labels: LABELS,
};
// The old shore draws as its runs (`before:0`, …): one id for the comparisons below.
const ids = (view: ReturnType<typeof refitMapScene>) => [
  ...new Set(view?.scene.items.map((i) => i.id.replace(/^before:\d+$/, 'before'))),
];

describe('the old shore, cut out near the bay', () => {
  it('drops the window’s cut edges and draws the real shore as open runs', () => {
    // A lake's shore clipped to the window [0,10]×[0,10]: the shore enters on the west edge, wanders
    // through, and leaves on the east; the clip closes it along the south edge and its corners.
    const clipped = [
      [0, 4],
      [3, 5],
      [6, 4.5],
      [10, 6],
      [10, 0],
      [0, 0],
      [0, 4],
    ] as const;
    expect(shoreRuns([clipped])).toEqual([
      [
        [0, 4],
        [3, 5],
        [6, 4.5],
        [10, 6],
      ],
    ]);
    // An island wholly inside the window keeps every edge, closed.
    const island = [
      [4, 7],
      [5, 8],
      [6, 7],
      [4, 7],
    ] as const;
    expect(shoreRuns([clipped, island])[1]).toEqual(island.map(([x, y]) => [x, y]));
    expect(shoreRuns(null)).toEqual([]);
  });

  it('draws the shore before as lines in the old shore’s style, never a closed outline', () => {
    const view = refitMapScene({ ...input, show: 'both' });
    const before = view?.scene.items.filter((i) => i.id.startsWith('before'));
    expect(before?.length).toBeGreaterThan(0);
    expect(before?.every((i) => i.kind === 'line' && i.style === 'oldShore')).toBe(true);
  });
});

describe('a re-fit’s map', () => {
  it('draws both outlines and mouths over the lake and the shore before, each named', () => {
    const view = refitMapScene({ ...input, show: 'both' });
    expect(ids(view)).toEqual(['lake', 'before', 'refit', 'drawn', 'mouth:refit', 'mouth:drawn']);
    expect(view?.legend.map((l) => l.label)).toEqual([
      'As drawn',
      'Re-fit',
      'Shore before 12 Oct',
      'Shore now',
    ]);
    // The console's convention: the shore the body, the drawing a bay, the re-fit a candidate.
    const style = (id: string) =>
      view?.scene.items.find((i) => i.id === id && i.kind === 'outline') as
        | { style: string }
        | undefined;
    expect([style('lake')?.style, style('drawn')?.style, style('refit')?.style]).toEqual([
      'body',
      'bay',
      'candidate',
    ]);
  });

  it('keeps one outline and its mouth, and never moves the frame', () => {
    const both = refitMapScene({ ...input, show: 'both' });
    const drawn = refitMapScene({ ...input, show: 'drawn' });
    const refit = refitMapScene({ ...input, show: 'refit' });
    expect(ids(drawn)).toEqual(['lake', 'before', 'drawn', 'mouth:drawn']);
    expect(ids(refit)).toEqual(['lake', 'before', 'refit', 'mouth:refit']);
    expect(drawn?.frame).toEqual(both?.frame);
    expect(refit?.frame).toEqual(both?.frame);
    // The lake is the reach, past the frame.
    expect(both?.reach?.maxLat).toBeGreaterThan(both?.frame.maxLat ?? Infinity);
  });

  it('draws the bay alone without the lake, and nothing without an outline', () => {
    const alone = refitMapScene({ ...input, lake: null, shoreBefore: null, show: 'both' });
    expect(ids(alone)).toEqual(['refit', 'drawn', 'mouth:refit', 'mouth:drawn']);
    expect(alone?.reach).toBeNull();
    // A stale mouth has no re-fit: the drawing shows whatever the switch says.
    expect(ids(refitMapScene({ ...input, refit: null, show: 'refit' }))).toContain('drawn');
    expect(refitMapScene({ ...input, drawn: null, refit: null, show: 'both' })).toBeNull();
  });

  it('closes a served ring and drops one too short to draw', () => {
    expect(
      ringsPolygon([
        [
          [0, 0],
          [1, 0],
          [1, 1],
        ],
        [[0, 0]],
      ]),
    ).toEqual({
      type: 'Polygon',
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 0],
        ],
      ],
    });
    expect(ringsPolygon(null)).toBeNull();
    expect(ringsPolygon([])).toBeNull();
  });
});

describe('a re-fit’s thumbnail', () => {
  it('fits both outlines inside the box, north up, and draws each mouth', () => {
    const t = thumbDrawing(ALTON.drawn, ALTON.refit, ALTON.chords);
    expect(t?.drawn.startsWith('M')).toBe(true);
    expect(t?.refit.endsWith('Z')).toBe(true);
    const nums = `${t?.drawn} ${t?.refit}`.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
    for (const n of nums) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(THUMB.width);
    }
    expect(t?.chords.drawn).not.toBeNull();
    // North up: the mouth (the bay's north end) sits above the head.
    expect(t?.chords.drawn?.y1).toBeLessThan(THUMB.height / 2);
  });

  it('draws nothing where no ring is recorded', () => {
    expect(thumbDrawing(null, null, { drawn: null, refit: null })).toBeNull();
    expect(thumbDrawing(ALTON.drawn, null, { drawn: null, refit: null })?.refit).toBe('');
  });
});
