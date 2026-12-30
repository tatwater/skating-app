/**
 * A skate that never happened, as a watch would have written it: a path that stays on one lake's water,
 * at a skater's uneven pace, with the wander a GPS has. The same seed makes the same track.
 */

export type LngLat = [number, number];
export type Rings = LngLat[][];
export type Outline =
  | { type: 'Polygon'; coordinates: Rings }
  | { type: 'MultiPolygon'; coordinates: Rings[] };

export interface SkatePlan {
  outline: Outline;
  /** Put in near here; anywhere on the shore when absent. */
  near?: LngLat;
  startMs: number;
  meters: number;
  secondsPerKm: number;
  /** Stopped part of the way through, this long. */
  pauseSeconds?: number;
  /** The watch stops recording while stopped, leaving a gap and a new segment. */
  autoPause?: boolean;
  seed?: number;
}

export interface SkatePoint {
  lng: number;
  lat: number;
  t: number;
  ele: number;
  hr: number;
  segment: number;
}

type Xy = [number, number];

/** A small seeded generator (mulberry32). */
export function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function insideRings(p: Xy, rings: readonly (readonly Xy[])[]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as Xy;
      const [xj, yj] = ring[j] as Xy;
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

export function insideOutline(p: LngLat, outline: Outline): boolean {
  const polygons = outline.type === 'Polygon' ? [outline.coordinates] : outline.coordinates;
  return polygons.some((rings) => insideRings(p, rings));
}

function toSegment(p: Xy, a: Xy, b: Xy): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t =
    len === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function shoelace(ring: readonly Xy[]): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += (ring[j] as Xy)[0] * (ring[i] as Xy)[1] - (ring[i] as Xy)[0] * (ring[j] as Xy)[1];
  }
  return Math.abs(sum) / 2;
}

const METERS_PER_DEGREE = 111_320;

export function planSkate(plan: SkatePlan): SkatePoint[] {
  const random = randomFrom(plan.seed ?? 1);
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

  // Meters, east and north of the lake's first point.
  const polygons =
    plan.outline.type === 'Polygon' ? [plan.outline.coordinates] : plan.outline.coordinates;
  const origin = polygons[0]?.[0]?.[0];
  if (!origin) throw new Error('That lake has no outline.');
  const kx = METERS_PER_DEGREE * Math.cos((origin[1] * Math.PI) / 180);
  const xy = ([lng, lat]: LngLat): Xy => [
    (lng - origin[0]) * kx,
    (lat - origin[1]) * METERS_PER_DEGREE,
  ];
  const shapes = polygons.map((rings) => rings.map((ring) => ring.map(xy)));
  const near = plan.near ? xy(plan.near) : null;
  const nearness = (rings: Xy[][]) =>
    near === null
      ? -shoelace(rings[0] as Xy[])
      : insideRings(near, rings)
        ? 0
        : Math.min(...(rings[0] as Xy[]).map((v, i, r) => toSegment(near, r.at(i - 1) as Xy, v)));
  const water = shapes.sort((a, b) => nearness(a) - nearness(b))[0] as Xy[][];
  const shore = water.flatMap((r) => r.map((v, i): [Xy, Xy] => [r.at(i - 1) as Xy, v]));
  const clearance = (p: Xy) =>
    insideRings(p, water) ? Math.min(...shore.map(([a, b]) => toSegment(p, a, b))) : -1;

  const outer = water[0] as Xy[];
  const xs = outer.map((p) => p[0]);
  const ys = outer.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];

  // The put-in: a place with water around it, close to where it was asked for (or to the shore).
  const spots = Array.from({ length: 1500 }, (): { p: Xy; room: number } => {
    const reach = near === null ? null : 400 * (1 + random() * 3);
    const p: Xy =
      near !== null && reach !== null
        ? [near[0] + (random() - 0.5) * reach, near[1] + (random() - 0.5) * reach]
        : [x0 + random() * (x1 - x0), y0 + random() * (y1 - y0)];
    return { p, room: clearance(p) };
  }).filter((s) => s.room > 0);
  const roomiest = Math.max(0, ...spots.map((s) => s.room));
  const margin = Math.min(35, roomiest * 0.45);
  if (margin < 12) throw new Error('There is not enough open water there for a track.');
  const start = spots
    .filter((s) => s.room >= margin)
    .sort((a, b) =>
      near === null
        ? a.room - b.room
        : Math.hypot(a.p[0] - near[0], a.p[1] - near[1]) -
          Math.hypot(b.p[0] - near[0], b.p[1] - near[1]),
    )[0]?.p as Xy;

  const clear = (a: Xy, b: Xy) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12));
    for (let i = 1; i <= n; i++) {
      const p: Xy = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n];
      if (clearance(p) < margin) return false;
    }
    return true;
  };

  // Out by long, gently bending legs until half the distance is behind, then home the same way.
  const out: Xy[] = [start];
  let gone = 0;
  let heading = random() * 2 * Math.PI;
  while (gone < plan.meters / 2) {
    const from = out.at(-1) as Xy;
    let to: Xy | null = null;
    for (let tries = 0; to === null && tries < 400; tries++) {
      const turn = gauss() * (0.35 + tries / 40);
      const leg = (60 + random() * 340) * Math.max(0.12, 1 - tries / 200);
      const p: Xy = [
        from[0] + Math.cos(heading + turn) * leg,
        from[1] + Math.sin(heading + turn) * leg,
      ];
      if (clear(from, p)) {
        to = p;
        heading += turn;
      }
    }
    if (to === null) throw new Error('The track boxed itself in. Try another --seed.');
    gone += Math.hypot(to[0] - from[0], to[1] - from[1]);
    out.push(to);
  }

  const even = (line: Xy[], step: number): Xy[] => {
    const all: Xy[] = [];
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1] as Xy, line[i] as Xy];
      const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let k = 0; k < n; k++) {
        all.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      }
    }
    return all;
  };
  const fine = even(out, 2).slice(0, Math.ceil(plan.meters / 4) + 1);
  // Corners rounded over about 20 m; nobody turns on a point.
  const rounded = fine.map((p, i): Xy => {
    const half = Math.min(5, i, fine.length - 1 - i);
    const around = fine.slice(i - half, i + half + 1);
    return half === 0
      ? p
      : [
          around.reduce((s, q) => s + q[0], 0) / around.length,
          around.reduce((s, q) => s + q[1], 0) / around.length,
        ];
  });
  // Home a few meters to one side of the way out.
  const side = Math.min(6, margin / 4);
  const back = rounded.map((p, i): Xy => {
    const q = (rounded[i + 1] ?? rounded[i - 1] ?? p) as Xy;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [p[0] - ((q[1] - p[1]) / len) * side, p[1] + ((q[0] - p[0]) / len) * side];
  });
  const line = [...rounded, ...back.reverse()];
  const along = [0];
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1] as Xy, line[i] as Xy];
    along.push((along[i - 1] as number) + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = along.at(-1) as number;

  const base = 1000 / plan.secondsPerKm;
  const pauseAt = plan.pauseSeconds ? total * (0.4 + random() * 0.2) : Number.POSITIVE_INFINITY;
  const points: SkatePoint[] = [];
  let [t, d, i, effort, wx, wy, segment, resting] = [plan.startMs, 0, 0, 0, 0, 0, 0, 0];
  let paused = false;
  let hr = 96;
  const spread = Math.min(1.6, margin / 12);
  while (d < total) {
    while (i < along.length - 2 && (along[i + 1] as number) <= d) i++;
    const [a, b] = [line[i] as Xy, line[i + 1] as Xy];
    const f = (d - (along[i] as number)) / ((along[i + 1] as number) - (along[i] as number) || 1);
    // A receiver's error drifts; it doesn't jump.
    wx = wx * 0.95 + gauss() * spread * 0.31;
    wy = wy * 0.95 + gauss() * spread * 0.31;
    hr += ((resting > 0 ? 98 : 142 + effort * 60) - hr) * 0.02 + gauss() * 0.6;
    if (!(resting > 0 && plan.autoPause)) {
      const x = a[0] + (b[0] - a[0]) * f + wx;
      const y = a[1] + (b[1] - a[1]) * f + wy;
      points.push({
        lng: origin[0] + x / kx,
        lat: origin[1] + y / METERS_PER_DEGREE,
        t,
        ele: 100 + gauss() * 0.3,
        hr: Math.round(hr),
        segment,
      });
    }
    t += 1000;
    if (resting > 0) {
      resting -= 1;
      if (resting === 0 && plan.autoPause) segment += 1;
      continue;
    }
    if (!paused && d >= pauseAt) {
      paused = true;
      resting = Math.round(plan.pauseSeconds ?? 0);
      continue;
    }
    effort = effort * 0.97 + gauss() * 0.03;
    const warmingUp = Math.min(1, 0.4 + (t - plan.startMs) / 60_000);
    d += base * Math.max(0.35, 1 + effort) * warmingUp;
  }
  return points;
}

export function gpxOf(points: readonly SkatePoint[], name: string): string {
  const iso = (t: number) => new Date(t).toISOString();
  const last = points.at(-1)?.segment ?? 0;
  const segments = Array.from({ length: last + 1 }, (_, s) =>
    points.filter((p) => p.segment === s),
  );
  const safe = name.replace(/[<>&"']/g, ' ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="UX Lab Watch" version="1.1"
  xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd"
  xmlns:ns3="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"
  xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <metadata>
    <time>${iso(points[0]?.t ?? 0)}</time>
  </metadata>
  <trk>
    <name>${safe}</name>
    <type>ice_skating</type>
${segments
  .map(
    (seg) => `    <trkseg>
${seg
  .map(
    (p) => `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lng.toFixed(7)}">
        <ele>${p.ele.toFixed(1)}</ele>
        <time>${iso(p.t)}</time>
        <extensions>
          <ns3:TrackPointExtension>
            <ns3:hr>${p.hr}</ns3:hr>
          </ns3:TrackPointExtension>
        </extensions>
      </trkpt>`,
  )
  .join('\n')}
    </trkseg>`,
  )
  .join('\n')}
  </trk>
</gpx>
`;
}

export function metersOf(points: readonly Pick<SkatePoint, 'lng' | 'lat'>[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    if (!a || !b) continue;
    const kx = METERS_PER_DEGREE * Math.cos((a.lat * Math.PI) / 180);
    sum += Math.hypot((b.lng - a.lng) * kx, (b.lat - a.lat) * METERS_PER_DEGREE);
  }
  return sum;
}

/** The instant a wall clock shows `date` `time` in `zone`. */
export function instantIn(date: string, time: string, zone: string): number {
  const guess = Date.parse(`${date}T${time.length === 5 ? `${time}:00` : time}Z`);
  if (Number.isNaN(guess)) throw new Error('Give the date as 2026-12-27 and the time as 13:05.');
  const offsetAt = (ms: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone: zone,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric',
      })
        .formatToParts(ms)
        .map((p) => [p.type, Number(p.value)]),
    ) as Record<string, number>;
    const { year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0 } = parts;
    return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(ms / 1000) * 1000;
  };
  return guess - offsetAt(guess - offsetAt(guess));
}
