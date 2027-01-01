import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { haversineMeters } from './geometry';
import { trackPositionAt } from './photoAssignment';
import {
  appendPoint,
  clipPathEnds,
  clipTrackEnds,
  DEFAULT_MAX_ACCURACY_M,
  DEFAULT_MIN_DISTANCE_M,
  downsample,
  evaluateTrackPoint,
  ownTrackWords,
  PUT_IN_CLIP_M,
  processTrack,
  readersTrackDistance,
  smoothTrack,
  type TrackPoint,
  toGeoJsonLineString,
  toGpx,
  trackDistance,
  trackMidpoint,
  trackStats,
  trimStationaryTail,
} from './track';

const T0 = Date.UTC(2026, 0, 15, 14, 0, 0);
/** Lake Morey-ish. One degree of longitude here is ~78 km; 0.0001° ≈ 7.8 m. */
const LAT = 43.9;
const LNG = -72.15;

function pt(over: Partial<TrackPoint> = {}): TrackPoint {
  return { lat: LAT, lng: LNG, t: T0, accuracy: 5, ...over };
}

/** A straight eastward track: `n` points, `stepM` apart, one per `stepSec`. */
function straightTrack(n: number, stepM = 20, stepSec = 3): TrackPoint[] {
  const degPerM = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
  return Array.from({ length: n }, (_, i) =>
    pt({ lng: LNG + i * stepM * degPerM, t: T0 + i * stepSec * 1000 }),
  );
}

describe('evaluateTrackPoint / appendPoint (the gates)', () => {
  it('accepts the first valid fix', () => {
    expect(evaluateTrackPoint(null, pt())).toEqual({ accept: true });
  });

  it('rejects non-finite and out-of-range coordinates', () => {
    for (const bad of [
      { lat: Number.NaN },
      { lng: Number.NaN },
      { t: Number.NaN },
      { lat: Number.POSITIVE_INFINITY },
      { lat: 91 },
      { lng: -181 },
    ]) {
      expect(evaluateTrackPoint(null, pt(bad))).toEqual({ accept: false, reason: 'bad_fix' });
    }
  });

  it('rejects a fix worse than the accuracy gate, but keeps one with UNKNOWN accuracy (fail-open)', () => {
    expect(evaluateTrackPoint(null, pt({ accuracy: DEFAULT_MAX_ACCURACY_M + 1 }))).toEqual({
      accept: false,
      reason: 'poor_accuracy',
    });
    expect(evaluateTrackPoint(null, pt({ accuracy: DEFAULT_MAX_ACCURACY_M }))).toEqual({
      accept: true,
    });
    expect(evaluateTrackPoint(null, pt({ accuracy: undefined })).accept).toBe(true);
  });

  it('rejects a NaN accuracy — the gate is written so NaN falls to the reject branch', () => {
    expect(evaluateTrackPoint(null, pt({ accuracy: Number.NaN }))).toEqual({
      accept: false,
      reason: 'poor_accuracy',
    });
  });

  it('rejects a duplicate or backwards timestamp (replayed background delivery)', () => {
    const first = pt();
    expect(evaluateTrackPoint(first, pt({ t: T0 })).reason).toBe('out_of_order');
    expect(evaluateTrackPoint(first, pt({ t: T0 - 1000 })).reason).toBe('out_of_order');
  });

  it('culls a fix that has not moved far enough — the stationary gate', () => {
    const first = pt();
    const degPerM = 1 / (111_320 * Math.cos((LAT * Math.PI) / 180));
    const barelyMoved = pt({ lng: LNG + 1 * degPerM, t: T0 + 3000 }); // ~1 m
    const moved = pt({ lng: LNG + 10 * degPerM, t: T0 + 3000 }); // ~10 m
    expect(evaluateTrackPoint(first, barelyMoved).reason).toBe('stationary');
    expect(evaluateTrackPoint(first, moved).accept).toBe(true);
  });

  it('appendPoint pushes only accepted fixes and reports why it dropped one', () => {
    const points: TrackPoint[] = [];
    expect(appendPoint(points, pt()).accept).toBe(true);
    expect(appendPoint(points, pt({ t: T0 + 1000 })).reason).toBe('stationary');
    expect(appendPoint(points, pt({ accuracy: 500, t: T0 + 2000 })).reason).toBe('poor_accuracy');
    expect(points).toHaveLength(1);
  });

  it('property: an accepted point is always at least minDistance from the previous kept one', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            dLat: fc.double({ min: -0.01, max: 0.01, noNaN: true }),
            dLng: fc.double({ min: -0.01, max: 0.01, noNaN: true }),
            dt: fc.integer({ min: -5000, max: 20_000 }),
            accuracy: fc.double({ min: 0, max: 200, noNaN: true }),
          }),
          { maxLength: 60 },
        ),
        (raw) => {
          const points: TrackPoint[] = [];
          let t = T0;
          for (const r of raw) {
            t += r.dt;
            appendPoint(points, { lat: LAT + r.dLat, lng: LNG + r.dLng, t, accuracy: r.accuracy });
          }
          for (let i = 1; i < points.length; i++) {
            const a = points[i - 1] as TrackPoint;
            const b = points[i] as TrackPoint;
            expect(haversineMeters(a, b)).toBeGreaterThanOrEqual(DEFAULT_MIN_DISTANCE_M);
            expect(b.t).toBeGreaterThan(a.t); // and time is strictly increasing
            expect(b.accuracy as number).toBeLessThanOrEqual(DEFAULT_MAX_ACCURACY_M);
          }
        },
      ),
    );
  });
});

describe('smoothTrack', () => {
  it('preserves length, order and timestamps', () => {
    const track = straightTrack(10);
    const smoothed = smoothTrack(track);
    expect(smoothed).toHaveLength(track.length);
    expect(smoothed.map((p) => p.t)).toEqual(track.map((p) => p.t));
  });

  it('leaves a track of fewer than 3 points alone', () => {
    const two = straightTrack(2);
    expect(smoothTrack(two)).toEqual(two);
  });

  it('pulls a single jittery outlier back toward the line', () => {
    const track = straightTrack(9);
    const outlierIndex = 4;
    const strayed = track.map((p, i) => (i === outlierIndex ? { ...p, lat: p.lat + 0.0005 } : p)); // ~55 m off
    const smoothed = smoothTrack(strayed);
    const before = Math.abs((strayed[outlierIndex] as TrackPoint).lat - LAT);
    const after = Math.abs((smoothed[outlierIndex] as TrackPoint).lat - LAT);
    expect(after).toBeLessThan(before);
  });

  it('weights by accuracy — a confident neighbor pulls harder than a fuzzy one', () => {
    const base = straightTrack(5);
    const withFuzzyNeighbor = base.map((p, i) =>
      i === 0 ? { ...p, lat: p.lat + 0.001, accuracy: 45 } : p,
    );
    const withSharpNeighbor = base.map((p, i) =>
      i === 0 ? { ...p, lat: p.lat + 0.001, accuracy: 1 } : p,
    );
    const fuzzyPull = (smoothTrack(withFuzzyNeighbor)[1] as TrackPoint).lat;
    const sharpPull = (smoothTrack(withSharpNeighbor)[1] as TrackPoint).lat;
    expect(sharpPull).toBeGreaterThan(fuzzyPull);
  });

  it('survives points with unknown or zero accuracy without producing NaN', () => {
    const track = straightTrack(6).map((p, i) => ({
      ...p,
      accuracy: i % 2 === 0 ? undefined : 0,
    }));
    for (const p of smoothTrack(track)) {
      expect(Number.isFinite(p.lat)).toBe(true);
      expect(Number.isFinite(p.lng)).toBe(true);
    }
  });
});

describe('trackStats', () => {
  it('is all-zero / null for an empty track', () => {
    expect(trackStats([])).toMatchObject({
      distanceMeters: 0,
      elapsedSeconds: 0,
      movingSeconds: 0,
      startTime: null,
      endTime: null,
      pointCount: 0,
      avgMovingSpeedMps: null,
    });
  });

  it('sums distance and spans the endpoints', () => {
    const track = straightTrack(11, 20, 3); // 10 segments × 20 m, 3 s apart
    const stats = trackStats(track);
    expect(stats.distanceMeters).toBeCloseTo(200, 0);
    expect(stats.elapsedSeconds).toBeCloseTo(30);
    expect(stats.startTime).toBe(T0);
    expect(stats.endTime).toBe(T0 + 30_000);
    expect(stats.pointCount).toBe(11);
  });

  it('excludes a mid-skate stop from moving time but not from elapsed', () => {
    const before = straightTrack(5, 20, 3); // 4 × 20 m in 12 s
    const lastBefore = before.at(-1) as TrackPoint;
    // A 30-minute break: same place, much later.
    const afterBreak: TrackPoint = {
      ...lastBefore,
      t: lastBefore.t + 30 * 60_000,
      lng: lastBefore.lng + 0.0003,
    };
    const stats = trackStats([...before, afterBreak]);
    expect(stats.elapsedSeconds).toBeCloseTo(12 + 1800);
    expect(stats.movingSeconds).toBeCloseTo(12); // the break segment is below the moving-speed floor
    expect(stats.avgMovingSpeedMps).toBeGreaterThan(0);
  });

  it('property: moving time never exceeds elapsed time', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            dLng: fc.double({ min: 0, max: 0.002, noNaN: true }),
            dt: fc.integer({ min: 1, max: 60_000 }),
          }),
          { minLength: 2, maxLength: 40 },
        ),
        (steps) => {
          let t = T0;
          let lng = LNG;
          const track = steps.map((s) => {
            t += s.dt;
            lng += s.dLng;
            return pt({ lng, t });
          });
          const stats = trackStats(track);
          expect(stats.movingSeconds).toBeLessThanOrEqual(stats.elapsedSeconds + 1e-6);
          expect(stats.distanceMeters).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });
});

describe('trimStationaryTail', () => {
  it('cuts a long parked tail, keeping the moment the skater actually stopped', () => {
    // 50 m strides, so the previous stride sits outside the 30 m tail radius and the cut point is
    // unambiguous. (With strides shorter than the radius the trim legitimately eats back a point or
    // two — that's the radius doing its job, not an off-by-one.)
    const skate = straightTrack(10, 50, 3);
    const end = skate.at(-1) as TrackPoint;
    // Forgot to stop: an hour of jitter within a few meters of the last stride.
    const tail = Array.from({ length: 12 }, (_, i) =>
      pt({ lat: end.lat + 0.00001 * i, lng: end.lng, t: end.t + (i + 1) * 5 * 60_000 }),
    );
    const trimmed = trimStationaryTail([...skate, ...tail]);
    expect(trimmed).toHaveLength(skate.length);
    expect(trimmed.at(-1)?.t).toBe(end.t);
  });

  it('leaves a short stop at the end alone', () => {
    const skate = straightTrack(10, 20, 3);
    const end = skate.at(-1) as TrackPoint;
    const shortPause = [pt({ lat: end.lat, lng: end.lng, t: end.t + 60_000 })];
    const track = [...skate, ...shortPause];
    expect(trimStationaryTail(track)).toHaveLength(track.length);
  });

  it('leaves a moving track untouched, and never empties a track', () => {
    const skate = straightTrack(20, 20, 3);
    expect(trimStationaryTail(skate)).toEqual(skate);
    // A track that never moved at all: everything is "the tail", so we keep it rather than return [].
    const parked = Array.from({ length: 20 }, (_, i) => pt({ t: T0 + i * 60_000 }));
    expect(trimStationaryTail(parked).length).toBeGreaterThan(0);
  });
});

describe('toGeoJsonLineString / trackMidpoint', () => {
  it('emits [lng, lat] positions in spec order', () => {
    const line = toGeoJsonLineString(straightTrack(3));
    expect(line?.type).toBe('LineString');
    expect(line?.coordinates[0]).toEqual([LNG, LAT]);
  });

  it('carries elevation as the third ordinate only where present', () => {
    const track = [pt({ elevation: 130.4 }), pt({ lng: LNG + 0.001, t: T0 + 3000 })];
    const line = toGeoJsonLineString(track);
    expect(line?.coordinates[0]).toHaveLength(3);
    expect(line?.coordinates[1]).toHaveLength(2);
  });

  it('returns null below two points rather than a degenerate line', () => {
    expect(toGeoJsonLineString([])).toBeNull();
    expect(toGeoJsonLineString([pt()])).toBeNull();
  });

  it('trackMidpoint returns a coord from the middle of the track', () => {
    expect(trackMidpoint([])).toBeNull();
    const track = straightTrack(5);
    expect(trackMidpoint(track)).toEqual({ lat: LAT, lng: (track[2] as TrackPoint).lng });
  });
});

describe('toGpx', () => {
  const track = [
    pt({ elevation: 130.44 }),
    pt({ lng: LNG + 0.001, t: T0 + 3000 }),
    pt({ lng: LNG + 0.002, t: T0 + 6000 }),
  ];

  it('emits a GPX 1.1 document with one trkseg and one trkpt per point', () => {
    const gpx = toGpx(track, { name: 'Afternoon skate', type: 'IceSkate' }) as string;
    expect(gpx).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('xmlns="http://www.topografix.com/GPX/1/1"');
    expect(gpx.match(/<trkpt /g)).toHaveLength(3);
    expect(gpx.match(/<trkseg>/g)).toHaveLength(1);
    expect(gpx).toContain('<type>IceSkate</type>');
    expect(gpx).toContain('<ele>130.4</ele>');
    expect(gpx).toContain(`<time>${new Date(T0).toISOString()}</time>`);
  });

  it('puts lat/lon in attributes in the right order', () => {
    const gpx = toGpx(track, { name: 'x' }) as string;
    expect(gpx).toContain(`<trkpt lat="${LAT.toFixed(7)}" lon="${LNG.toFixed(7)}">`);
  });

  it('XML-escapes names and descriptions', () => {
    const gpx = toGpx(track, {
      name: `Ben & Jerry's <lake>`,
      description: '"quoted"',
    }) as string;
    expect(gpx).toContain('Ben &amp; Jerry&apos;s &lt;lake&gt;');
    expect(gpx).toContain('&quot;quoted&quot;');
    expect(gpx).not.toMatch(/<name>[^<]*<lake>/);
  });

  it('returns null for a track too short to be an activity', () => {
    expect(toGpx([], { name: 'x' })).toBeNull();
    expect(toGpx([pt()], { name: 'x' })).toBeNull();
  });

  it('property: emits exactly one trkpt per point, always well-formed pairs of tags', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 50 }), (n) => {
        const gpx = toGpx(straightTrack(n), { name: 'skate' }) as string;
        expect(gpx.match(/<trkpt /g)).toHaveLength(n);
        expect(gpx.match(/<\/trkpt>/g)).toHaveLength(n);
      }),
    );
  });
});

describe('processTrack (the one canonical pipeline)', () => {
  it('smooths, trims the tail, and measures what it kept', () => {
    const skate = straightTrack(20, 20, 3);
    const end = skate.at(-1) as TrackPoint;
    const tail = Array.from({ length: 10 }, (_, i) =>
      pt({ lat: end.lat, lng: end.lng, t: end.t + (i + 1) * 5 * 60_000 }),
    );
    const result = processTrack([...skate, ...tail]);
    expect(result.points.length).toBeLessThan(skate.length + tail.length);
    expect(result.stats.pointCount).toBe(result.points.length);
    // The stats describe the *stored* geometry, not the raw buffer.
    expect(result.path?.coordinates).toHaveLength(result.points.length);
    expect(result.stats.endTime).toBe(result.points.at(-1)?.t);
  });

  it('handles a track too short to encode without throwing', () => {
    const result = processTrack([pt()]);
    expect(result.path).toBeNull();
    expect(result.stats.pointCount).toBe(1);
  });
});

describe('clipPathEnds (D58 put-in-gated clipping)', () => {
  it('removes at least the clip distance from each end', () => {
    const track = straightTrack(60, 20, 3); // 60 points, 20 m apart = ~1.18 km
    const clipped = clipPathEnds(
      toGeoJsonLineString(track) as NonNullable<ReturnType<typeof toGeoJsonLineString>>,
      150,
    );
    expect(clipped).not.toBeNull();
    if (!clipped) return;
    const first = clipped.coordinates[0] as number[];
    const last = clipped.coordinates.at(-1) as number[];
    const origin = { lat: LAT, lng: LNG };
    const originalEnd = { lat: LAT, lng: (track.at(-1) as TrackPoint).lng };
    expect(
      haversineMeters(origin, { lat: first[1] as number, lng: first[0] as number }),
    ).toBeGreaterThanOrEqual(150);
    expect(
      haversineMeters(originalEnd, { lat: last[1] as number, lng: last[0] as number }),
    ).toBeGreaterThanOrEqual(150);
  });

  it('drops a track that is ENTIRELY endpoints rather than rendering a stub at the put-in', () => {
    // A 200 m skate: clipping 150 m from each end leaves nothing worth drawing, and what it would
    // leave points straight at where someone got on the ice.
    const short = straightTrack(10, 20, 3);
    expect(clipPathEnds(toGeoJsonLineString(short) as never, 150)).toBeNull();
  });

  it('keeps only real recorded positions — it never fabricates an interpolated endpoint', () => {
    const track = straightTrack(60, 20, 3);
    const line = toGeoJsonLineString(track) as NonNullable<ReturnType<typeof toGeoJsonLineString>>;
    const clipped = clipPathEnds(line, 150);
    expect(clipped).not.toBeNull();
    if (!clipped) return;
    const originalPositions = new Set(line.coordinates.map((c) => JSON.stringify(c)));
    for (const coord of clipped.coordinates) {
      expect(originalPositions.has(JSON.stringify(coord))).toBe(true);
    }
  });

  it('is a no-op for a zero clip distance', () => {
    const line = toGeoJsonLineString(straightTrack(20)) as never;
    expect(clipPathEnds(line, 0)).toEqual(line);
    expect(clipPathEnds({ type: 'LineString', coordinates: [[LNG, LAT]] }, 150)).toBeNull();
  });
});

describe('clipTrackEnds — the same trim on timed points (D478)', () => {
  it('keeps exactly the points the path keeps, with their times', () => {
    const track = straightTrack(60, 20, 3);
    const line = toGeoJsonLineString(track) as NonNullable<ReturnType<typeof toGeoJsonLineString>>;
    const path = clipPathEnds(line, 150);
    const points = clipTrackEnds(track, 150);
    expect(points.map((p) => [p.lng, p.lat])).toEqual(path?.coordinates);
    expect(points.every((p) => typeof p.t === 'number')).toBe(true);
    expect(clipTrackEnds(straightTrack(10, 20, 3), 150)).toEqual([]);
    expect(clipTrackEnds(track, 0)).toEqual(track);
    expect(clipTrackEnds(track.slice(0, 1), 150)).toEqual([]);
  });

  it('every point kept is at least the clip from either end along the track (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 80 }), { minLength: 1, maxLength: 60 }),
        fc.integer({ min: 0, max: 300 }),
        (steps, clip) => {
          let lng = LNG;
          const pts = [{ lat: LAT, lng, t: 0 }];
          for (const [i, m] of steps.entries()) {
            lng += m / 80_000;
            pts.push({ lat: LAT, lng, t: i + 1 });
          }
          const cum = [0];
          for (let i = 1; i < pts.length; i++) {
            cum.push(
              (cum[i - 1] as number) + haversineMeters(pts[i - 1] as never, pts[i] as never),
            );
          }
          const total = cum.at(-1) as number;
          const kept = clipTrackEnds(pts, clip);
          return kept.every((p) => {
            const along = cum[p.t] as number;
            return clip <= 0 || (along >= clip && total - along >= clip);
          });
        },
      ),
    );
  });

  it('hides at least what the map hides when the stored path is thinned (property)', () => {
    // A zigzag the thinning cuts corners on: 150 m along the thinned line is further along the skate.
    const zigzag = (n: number, amp: number) =>
      Array.from({ length: n }, (_, i) => ({
        lat: LAT + (i % 2 === 0 ? 0 : amp / 111_320),
        lng: LNG + (i * 4) / 80_000,
        timestamp: i * 10_000,
      }));
    fc.assert(
      fc.property(
        fc.integer({ min: 12, max: 200 }),
        fc.integer({ min: 0, max: 30 }),
        fc.integer({ min: 4, max: 40 }),
        fc.integer({ min: 20, max: 300 }),
        fc.integer({ min: 0, max: 2_000_000 }),
        (n, amp, cap, clip, at) => {
          const pts = zigzag(n, amp);
          const stored = downsample(pts, cap);
          const line = toGeoJsonLineString(stored.map((p) => ({ ...p, t: p.timestamp })));
          const shown = line && clipPathEnds(line, clip);
          const placed = trackPositionAt(at, clipTrackEnds(pts, clip, cap));
          if (placed === null) return true;
          // The map shows something, and the photo's instant is inside what it shows.
          if (shown === null || shown === undefined) return false;
          const first = shown.coordinates[0] as number[];
          const last = shown.coordinates.at(-1) as number[];
          const k = stored.findIndex((p) => p.lng === first[0] && p.lat === first[1]);
          let j = -1;
          stored.forEach((p, idx) => {
            if (p.lng === last[0] && p.lat === last[1]) j = idx;
          });
          return (
            at >= (stored[k] as { timestamp: number }).timestamp &&
            at <= (stored[j] as { timestamp: number }).timestamp
          );
        },
      ),
      { numRuns: 300 },
    );
  });

  it('keeps the dense trim when nothing is thinned, and cuts at a kept vertex when it is', () => {
    const track = straightTrack(60, 20, 3);
    expect(clipTrackEnds(track, 150, 8192)).toEqual(clipTrackEnds(track, 150));
    // Thinned to 4 vertices 20 fixes apart (~400 m): the map's first visible vertex is fix 20.
    const thinned = clipTrackEnds(track, 150, 4);
    expect(thinned[0]).toBe(track[20]);
    expect(thinned.at(-1)).toBe(track[39]);
    expect(clipTrackEnds(track, 600, 4)).toEqual([]);
  });
});

describe('how far a track goes, for its author and for a reader', () => {
  const line = (n: number, spacing = 20) =>
    (toGeoJsonLineString(straightTrack(n, spacing, 3)) as { coordinates: number[][] }).coordinates;

  it('says it in the reader’s units, with both figures where the launch is hidden', () => {
    // 15.1 km, in 100 m steps.
    const long = line(152, 100);
    expect(ownTrackWords(long, false, 'us')).toEqual({ yours: 'Your track, 9.4 miles' });
    expect(ownTrackWords(long, false, 'metric')).toEqual({ yours: 'Your track, 15 kilometers' });
    expect(ownTrackWords(long, true, 'us')).toEqual({
      yours: 'Your track, 9.4 miles',
      readers: 'Readers see 9.1 miles, without the ends near your launch.',
    });
  });

  it('says one figure where the two round to the same', () => {
    // 39 km of it: three hundred meters is lost in the rounding.
    expect(ownTrackWords(line(391, 100), true, 'metric')).toEqual({
      yours: 'Your track, 39 kilometers',
    });
  });

  it('says nothing of a track of a few meters, and never a zero', () => {
    expect(ownTrackWords([], false, 'us')).toBeNull();
    expect(ownTrackWords([[LNG, LAT]], false, 'us')).toBeNull();
    expect(ownTrackWords(line(4), false, 'us')).toBeNull();
    for (const units of ['us', 'metric'] as const) {
      const least = ownTrackWords(line(7), false, units);
      expect(least?.yours).toMatch(/^Your track, 0\.1 /);
    }
  });

  it('tells readers nothing where hiding the launch leaves nothing to draw', () => {
    expect(readersTrackDistance(line(15), true)).toBeNull();
    expect(ownTrackWords(line(15), true, 'us')).toEqual({
      yours: 'Your track, 0.2 miles',
      readers: 'With your launch hidden, readers won’t see how far you went.',
    });
  });

  it('a hidden launch’s figure is of the line readers are drawn, so the hidden ends change nothing in it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 20, max: 80 }),
        fc.array(
          fc.tuple(
            fc.double({ min: -1, max: 1, noNaN: true }),
            fc.double({ min: -1, max: 1, noNaN: true }),
          ),
          {
            maxLength: 12,
          },
        ),
        (n, wander) => {
          const shown = line(n, 40);
          const [first] = shown as [number[]];
          // However the skater wandered on the way to the first point, and whatever that adds to their own
          // distance, a reader's figure depends only on the line the reader has.
          const ends = wander.map(([a, b]) => [
            (first[0] as number) + a * 0.001,
            (first[1] as number) + b * 0.001,
          ]);
          const whole = [...ends, ...shown];
          const drawn = clipPathEnds({ type: 'LineString', coordinates: whole });
          const readers = readersTrackDistance(whole, true);
          expect(readers).toBe(drawn === null ? null : trackDistance(drawn.coordinates));
          const own = trackDistance(whole);
          if (readers !== null && own !== null) {
            // At least the two clips are off it, and no reader's figure is ever the whole one.
            expect(own - readers).toBeGreaterThanOrEqual(2 * PUT_IN_CLIP_M - 1e-6);
          }
          expect(readersTrackDistance(whole, false)).toBe(own);
        },
      ),
    );
  });
});
