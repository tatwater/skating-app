import { ALERT_AREA } from '@skating/core';
import { convexTest } from 'convex-test';
import type { Polygon } from 'geojson';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { api, internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import * as recurringWork from './lib/recurringWork';
import schema from './schema';
import { alertFromFeature, nwsZoneUrl } from './weatherAlerts';

const modules = import.meta.glob('./**/*.*s');

function square(half: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [-half, -half],
        [half, -half],
        [half, half],
        [-half, half],
        [-half, -half],
      ],
    ],
  };
}

async function seedBody(
  t: ReturnType<typeof convexTest>,
  states: string[],
): Promise<Id<'waterBodies'>> {
  return t.run((ctx) =>
    ctx.db.insert('waterBodies', {
      name: 'Test Lake',
      searchText: 'Test Lake',
      type: 'lakePond' as const,
      source: 'osm' as const,
      polygon: square(0.01),
      bbox: { minLat: 43.99, minLng: -72.01, maxLat: 44.01, maxLng: -71.99 },
      centroid: { lat: 44.0, lng: -72.0 },
      states,
      dedupStatus: 'clean' as const,
      createdAt: Date.now(),
    }),
  ) as Promise<Id<'waterBodies'>>;
}

/** One NWS GeoJSON feature, in the shape their `/alerts/active` actually returns. */
function feature(over: Record<string, unknown> = {}) {
  return {
    properties: {
      id: 'urn:oid:2.49.0.1.840.0.abc',
      event: 'Winter Storm Warning',
      headline: 'Winter Storm Warning issued January 15 at 3:00AM EST',
      severity: 'Severe',
      areaDesc: 'Northern Vermont',
      onset: '2026-01-15T08:00:00-05:00',
      ends: '2026-01-16T02:00:00-05:00',
      affectedZones: ['https://api.weather.gov/zones/forecast/VTZ001'],
      geocode: { UGC: ['VTZ001'], SAME: ['050007'] },
      ...over,
    },
  };
}

function alertsResponse(features: unknown[]) {
  return new Response(JSON.stringify({ features }), { status: 200 });
}

/** A rectangle, west-south to east-north. The seeded lake is at 44°N, 72°W, about 2 km across. */
function rect(minLng: number, minLat: number, maxLng: number, maxLat: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

/** A zone the seeded lake is in, and one 150 km south-west of it. */
const AROUND_LAKE = rect(-72.5, 43.5, -71.5, 44.5);
const FAR_AWAY = rect(-74, 42, -73, 43);

/** NWS's answer for one zone, as `/zones/{kind}/{id}` gives it. */
function zoneResponse(name: string, geometry: unknown) {
  return new Response(JSON.stringify({ type: 'Feature', geometry, properties: { name } }), {
    status: 200,
  });
}

/** The path of a zone request (`forecast/VTZ001`), or `null` for an alerts poll. */
function zonePath(url: string): string | null {
  return /\/zones\/((?:forecast|county)\/[A-Z0-9]+)$/.exec(url)?.[1] ?? null;
}

/**
 * NWS as the poll sees it: every state answers `alerts`, and each zone answers from `zones` by id
 * (one not listed is a 404, as a retired id is).
 */
function nws(alerts: unknown[], zones: Record<string, () => Response | Promise<Response>> = {}) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    const path = zonePath(url);
    if (path === null) return alertsResponse(alerts);
    const answer = zones[path.split('/')[1] as string];
    return answer ? answer() : new Response('no such zone', { status: 404 });
  });
}

/** The zone requests a fetch mock saw, in order. */
function zoneCalls(fetchMock: ReturnType<typeof nws>): string[] {
  return fetchMock.mock.calls.flatMap(([url]) => zonePath(url) ?? []);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('alertFromFeature', () => {
  test('collects both id spaces, because some products are issued by county', () => {
    const alert = alertFromFeature(feature(), 'VT');
    expect(alert?.zones).toEqual(expect.arrayContaining(['VTZ001', '050007']));
  });

  test('parses onset and end into epoch ms', () => {
    const alert = alertFromFeature(feature(), 'VT');
    expect(alert?.onsetMs).toBe(Date.parse('2026-01-15T08:00:00-05:00'));
    expect(alert?.endsMs).toBe(Date.parse('2026-01-16T02:00:00-05:00'));
  });

  test('falls back to `expires` when NWS omits `ends`', () => {
    const alert = alertFromFeature(
      feature({ ends: undefined, expires: '2026-01-16T05:00:00-05:00' }),
      'VT',
    );
    expect(alert?.endsMs).toBe(Date.parse('2026-01-16T05:00:00-05:00'));
  });

  test('refuses a feature with no id or no event rather than storing a blank', () => {
    expect(alertFromFeature(feature({ id: undefined }), 'VT')).toBeNull();
    expect(alertFromFeature(feature({ event: undefined }), 'VT')).toBeNull();
  });

  test('defaults an absent severity to Unknown rather than dropping the alert', () => {
    expect(alertFromFeature(feature({ severity: undefined }), 'VT')?.severity).toBe('Unknown');
  });

  test('keeps NWS’s own outline when the alert has one, and nothing when it has none', () => {
    const drawn = { ...feature(), geometry: rect(-71.7, 43.7, -71.6, 43.8) };
    expect(alertFromFeature(drawn, 'VT')?.polygon).toEqual(rect(-71.7, 43.7, -71.6, 43.8));
    expect(alertFromFeature({ ...feature(), geometry: null }, 'VT')?.polygon).toBeUndefined();
    expect(alertFromFeature(feature(), 'VT')).not.toHaveProperty('polygon');
  });
});

describe('nwsZoneUrl', () => {
  test('asks NWS for a zone under its kind', () => {
    expect(nwsZoneUrl({ zoneId: 'VTZ001', kind: 'forecast' }, {})).toBe(
      'https://api.weather.gov/zones/forecast/VTZ001',
    );
    expect(nwsZoneUrl({ zoneId: 'MAC005', kind: 'county' }, {})).toBe(
      'https://api.weather.gov/zones/county/MAC005',
    );
  });

  test('follows the alerts poll to a local stand-in', () => {
    expect(
      nwsZoneUrl({ zoneId: 'VTZ001', kind: 'forecast' }, { NWS_BASE_URL: 'http://localhost:9000' }),
    ).toBe('http://localhost:9000/zones/forecast/VTZ001');
  });
});

describe('weatherAlerts.refreshAlerts', () => {
  /**
   * D258: a state whose write threw used to end the tick, so the states after it went unrefreshed for
   * as long as that state's alert stayed live. Now it keeps what it had — like a state that did not
   * answer — the others are written, and the failure is counted until a write lands.
   */
  test('a state whose write throws keeps what it had, and the states after it are still written', async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => alertsResponse([feature()])),
    );
    const real = recurringWork.asItem;
    const spy = vi.spyOn(recurringWork, 'asItem').mockImplementation(async (key, work) => {
      if (key === 'VT') throw new Error('poison');
      return real(key, work);
    });
    try {
      expect(await t.action(internal.weatherAlerts.refreshAlerts, {})).toMatchObject({
        statesRefreshed: 4,
        statesFailed: 1,
      });
      const rows = await t.run((ctx) => ctx.db.query('weatherAlerts').collect());
      expect(rows.map((r) => r.state).sort()).toEqual(['MA', 'ME', 'NH', 'NY']);
      expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toMatchObject([
        { job: 'nwsAlerts', key: 'VT', attempts: 1 },
      ]);
      spy.mockRestore();
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(await t.run((ctx) => ctx.db.query('jobFailures').collect())).toEqual([]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  test('polls each covered state once and stores the relevant alerts', async () => {
    const t = convexTest(schema, modules);
    const fetchMock = vi.fn(async (_url: string) => alertsResponse([feature()]));
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.weatherAlerts.refreshAlerts, {});

    // NY, VT, NH, ME, MA; the sixth call is the shape of the one zone they name.
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).includes('/alerts/active')),
    ).toHaveLength(5);
    const rows = await t.run((ctx) => ctx.db.query('weatherAlerts').collect());
    expect(rows).toHaveLength(5);
    expect(rows[0]?.event).toBe('Winter Storm Warning');
  });

  test('drops alerts a skater has no use for', async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        alertsResponse([
          feature({ event: 'Red Flag Warning' }),
          feature({ event: 'Heat Advisory' }),
        ]),
      ),
    );

    await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(await t.run((ctx) => ctx.db.query('weatherAlerts').collect())).toHaveLength(0);
  });

  /**
   * The failure direction that matters. If a provider blip cleared a state's rows, every skater in
   * that state would see "no alerts" during exactly the storm the alert was issued for.
   */
  test('a state that fails keeps the alerts it already had', async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => alertsResponse([feature()])),
    );
    await t.action(internal.weatherAlerts.refreshAlerts, {});
    expect(await t.run((ctx) => ctx.db.query('weatherAlerts').collect())).toHaveLength(5);

    // Now every state 500s.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('nope', { status: 500 })),
    );
    await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(await t.run((ctx) => ctx.db.query('weatherAlerts').collect())).toHaveLength(5);
  });

  test('replaces a state’s set rather than accumulating duplicates across polls', async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => alertsResponse([feature()])),
    );
    await t.action(internal.weatherAlerts.refreshAlerts, {});
    await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(await t.run((ctx) => ctx.db.query('weatherAlerts').collect())).toHaveLength(5);
  });

  test('identifies itself, because NWS blocks a generic agent', async () => {
    const t = convexTest(schema, modules);
    // Typed with the params it is actually called with, so `mock.calls` is not an empty tuple.
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => alertsResponse([]));
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.weatherAlerts.refreshAlerts, {});

    const init = fetchMock.mock.calls[0]?.[1];
    const agent = (init?.headers as Record<string, string> | undefined)?.['User-Agent'];
    expect(agent).toBeTruthy();
    expect(agent).toContain('@');
  });
});

describe('weatherAlerts.listForBody', () => {
  test('serves the alerts for a body’s state, most severe first', async () => {
    const t = convexTest(schema, modules);
    const waterBodyId = await seedBody(t, ['VT']);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        alertsResponse([
          feature({ id: 'minor', event: 'Wind Chill Advisory', severity: 'Minor' }),
          feature({ id: 'severe', event: 'Ice Storm Warning', severity: 'Severe' }),
        ]),
      ),
    );
    await t.action(internal.weatherAlerts.refreshAlerts, {});

    const alerts = await t.query(api.weatherAlerts.listForBody, { waterBodyId });

    expect(alerts.map((a) => a.event)).toEqual(['Ice Storm Warning', 'Wind Chill Advisory']);
  });

  test('a body in a state with no alerts gets an empty list, so the strip renders nothing', async () => {
    const t = convexTest(schema, modules);
    const waterBodyId = await seedBody(t, ['VT']);
    expect(await t.query(api.weatherAlerts.listForBody, { waterBodyId })).toEqual([]);
  });

  test('a removed body serves nothing', async () => {
    const t = convexTest(schema, modules);
    const waterBodyId = await seedBody(t, ['VT']);
    await t.run((ctx) => ctx.db.patch(waterBodyId, { removedAt: Date.now() }));
    expect(await t.query(api.weatherAlerts.listForBody, { waterBodyId })).toEqual([]);
  });
});

describe('a partial poll failure must not surface a stale copy (Greptile P1, 2026-08-10)', () => {
  /**
   * The whole scenario end to end, through the real mutations rather than hand-built rows.
   *
   * A warning covering VT and NY is cached once per state. On the next poll NY answers with updated
   * text and VT fails, so the two rows diverge — and the stale VT row was inserted first and never
   * replaced, so it is the one `.take()` returns first. A first-wins dedupe shows the old severity.
   */
  /**
   * ⚠ **The clock is faked here for the same reason the next describe block fakes it, and this test
   * was flaky without it** (found 2026-08-16, twice in one evening's runs).
   *
   * The whole assertion is that the dedupe prefers the *freshest* copy, which means it orders by
   * `fetchedAt` — so the two polls have to land at distinguishable times. On real wall clock they
   * usually do, by a millisecond or two of luck. When they don't, both copies carry the same stamp,
   * the dedupe has nothing left to order by but insertion order, and it picks the stale `Moderate`
   * one — reporting a genuine regression that isn't there.
   *
   * A flaky regression test is worse than no regression test: this one guards a Greptile P1, and the
   * first thing a red run teaches anyone is to re-run it.
   */
  test('a body spanning two states sees the freshest copy of one warning', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      const t = convexTest(schema, modules);
      // Champlain: the corpus's most prominent body spans VT and NY.
      const waterBodyId = await seedBody(t, ['NY', 'VT']);
      // Poll 1: both states answer, one warning, Moderate.
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          vi.advanceTimersByTime(60_000);
          return alertsResponse([
            feature({ id: 'urn:oid:storm', severity: 'Moderate', headline: 'old' }),
          ]);
        }),
      );
      await t.action(internal.weatherAlerts.refreshAlerts, {});

      // Poll 2: NWS has upgraded it to Severe — but only NY answers. VT keeps its Moderate copy.
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          vi.advanceTimersByTime(60_000);
          if (url.includes('area=VT')) return new Response('down', { status: 503 });
          return alertsResponse([
            feature({ id: 'urn:oid:storm', severity: 'Severe', headline: 'upgraded' }),
          ]);
        }),
      );
      await t.action(internal.weatherAlerts.refreshAlerts, {});

      // Both copies are still cached — the failed state deliberately keeps what it had.
      const rows = await t.run((ctx) => ctx.db.query('weatherAlerts').collect());
      expect(rows.filter((r) => r.alertId === 'urn:oid:storm').length).toBeGreaterThan(1);

      const alerts = await t.query(api.weatherAlerts.listForBody, { waterBodyId });

      // One warning, and the upgraded text — not the stale copy that happens to sort first.
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.severity).toBe('Severe');
      expect(alerts[0]?.headline).toBe('upgraded');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('fetchedAt is stamped per state (Greptile P1, 2026-08-10)', () => {
  /**
   * The poll is sequential and a 429 costs a 5 s pause, so five states can span minutes. A single
   * timestamp captured before the loop marks every state's copy equally fresh — and the dedupe then
   * has nothing to order them by but insertion order.
   *
   * The clock is faked and advanced inside the fetch mock so this is deterministic rather than a
   * race against how fast the suite runs.
   */
  test('each state carries the time its own response came back', async () => {
    const t = convexTest(schema, modules);
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          // Every state's poll takes a minute of wall clock.
          vi.advanceTimersByTime(60_000);
          return alertsResponse([feature()]);
        }),
      );

      await t.action(internal.weatherAlerts.refreshAlerts, {});

      const stamps = (await t.run((ctx) => ctx.db.query('weatherAlerts').collect()))
        .map((r) => r.fetchedAt)
        .sort((a, b) => a - b);

      // Five states, five distinct stamps — not one shared value.
      expect(new Set(stamps).size).toBe(5);
      expect((stamps.at(-1) as number) - (stamps[0] as number)).toBe(4 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the poll keeps the shapes of the zones its alerts name (D510)', () => {
  const zoned = (id: string, zones: string[]) =>
    feature({
      id,
      affectedZones: zones.map((z) => `https://api.weather.gov/zones/forecast/${z}`),
      geocode: { UGC: zones, SAME: ['050007'] },
    });

  test('each named zone of a covered state is fetched once, under its kind, and kept with its box', async () => {
    const t = convexTest(schema, modules);
    const fetchMock = nws(
      [
        zoned('storm', ['VTZ001', 'CTZ001']),
        feature({
          id: 'county',
          affectedZones: [],
          geocode: { UGC: ['VTC007'], SAME: ['050007'] },
        }),
      ],
      {
        VTZ001: () => zoneResponse('Grand Isle', AROUND_LAKE),
        VTC007: () => zoneResponse('Chittenden', FAR_AWAY),
      },
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = await t.action(internal.weatherAlerts.refreshAlerts, {});

    // Connecticut is not polled, so its zone is never asked for.
    expect(zoneCalls(fetchMock)).toEqual(['county/VTC007', 'forecast/VTZ001']);
    expect(first.cronReport.counts).toMatchObject({ zonesFetched: 2, zonesFailed: 0 });
    const zones = await t.run((ctx) => ctx.db.query('nwsZones').collect());
    expect(zones.map(({ zoneId, state, name, bbox }) => ({ zoneId, state, name, bbox }))).toEqual([
      {
        zoneId: 'VTC007',
        state: 'VT',
        name: 'Chittenden',
        bbox: { minLng: -74, minLat: 42, maxLng: -73, maxLat: 43 },
      },
      {
        zoneId: 'VTZ001',
        state: 'VT',
        name: 'Grand Isle',
        bbox: { minLng: -72.5, minLat: 43.5, maxLng: -71.5, maxLat: 44.5 },
      },
    ]);
    const shapes = await t.run((ctx) => ctx.db.query('nwsZoneShapes').collect());
    expect(shapes.map((row) => row.zoneId).sort()).toEqual(['VTC007', 'VTZ001']);

    // The next poll names the same zones and asks for neither.
    const second = await t.action(internal.weatherAlerts.refreshAlerts, {});
    expect(zoneCalls(fetchMock)).toHaveLength(2);
    expect(second.cronReport.counts).not.toHaveProperty('zonesFetched');
    expect(second.cronReport.worked).toBe(false);
  });

  test('an alert with its own outline has no zone fetched for it', async () => {
    const t = convexTest(schema, modules);
    const fetchMock = nws([
      { ...zoned('river', ['VTZ001']), geometry: rect(-72.1, 43.9, -71.9, 44.1) },
    ]);
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(zoneCalls(fetchMock)).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toEqual([]);
  });

  test('a zone NWS has nothing for is held without a shape, and asked for again a day later', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 27));
    try {
      const t = convexTest(schema, modules);
      const fetchMock = nws([zoned('storm', ['VTZ001', 'VTZ002', 'VTZ003'])], {
        // No geometry, a geometry that is no area, and (VTZ003) a 404.
        VTZ001: () => zoneResponse('', null),
        VTZ002: () => zoneResponse('Somewhere', { type: 'Point', coordinates: [-72, 44] }),
      });
      vi.stubGlobal('fetch', fetchMock);

      await t.action(internal.weatherAlerts.refreshAlerts, {});
      const held = await t.run((ctx) => ctx.db.query('nwsZones').collect());
      expect(held.map(({ zoneId, name, bbox }) => ({ zoneId, name, bbox }))).toEqual([
        { zoneId: 'VTZ001', name: undefined, bbox: undefined },
        { zoneId: 'VTZ002', name: 'Somewhere', bbox: undefined },
        { zoneId: 'VTZ003', name: undefined, bbox: undefined },
      ]);
      expect(await t.run((ctx) => ctx.db.query('nwsZoneShapes').collect())).toEqual([]);

      vi.setSystemTime(Date.now() + ALERT_AREA.zoneRetryMs);
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toHaveLength(3);

      vi.setSystemTime(Date.now() + 60_000);
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toHaveLength(6);
      expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a held shape is fetched again once it is old, the oldest first, and replaced', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 27));
    try {
      const t = convexTest(schema, modules);
      let shape = FAR_AWAY;
      const fetchMock = nws([zoned('storm', ['VTZ001'])], {
        VTZ001: () => zoneResponse('Grand Isle', shape),
      });
      vi.stubGlobal('fetch', fetchMock);
      await t.action(internal.weatherAlerts.refreshAlerts, {});

      vi.setSystemTime(Date.now() + ALERT_AREA.zoneFreshMs);
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toHaveLength(1);

      // NWS has redrawn the zone by the time it is asked for again.
      shape = AROUND_LAKE;
      vi.setSystemTime(Date.now() + 60_000);
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toHaveLength(2);
      const zones = await t.run((ctx) => ctx.db.query('nwsZones').collect());
      expect(zones).toHaveLength(1);
      expect(zones[0]?.bbox?.minLat).toBe(43.5);
      const shapes = await t.run((ctx) => ctx.db.query('nwsZoneShapes').collect());
      expect(shapes).toHaveLength(1);
      expect(shapes[0]?.polygon).toEqual(AROUND_LAKE);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a held shape outlives an answer without one, and is asked for again when next old', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 27));
    try {
      const t = convexTest(schema, modules);
      let answer = () => zoneResponse('Grand Isle', AROUND_LAKE);
      const fetchMock = nws([zoned('storm', ['VTZ001'])], { VTZ001: () => answer() });
      vi.stubGlobal('fetch', fetchMock);
      await t.action(internal.weatherAlerts.refreshAlerts, {});

      // NWS says 404 of a live zone on the day its shape is due again.
      answer = () => new Response('no such zone', { status: 404 });
      vi.setSystemTime(Date.now() + ALERT_AREA.zoneFreshMs + 60_000);
      const asked = Date.now();
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toHaveLength(2);
      const zones = await t.run((ctx) => ctx.db.query('nwsZones').collect());
      expect(zones).toHaveLength(1);
      expect(zones[0]).toMatchObject({ zoneId: 'VTZ001', name: 'Grand Isle', fetchedAt: asked });
      expect(zones[0]?.bbox?.minLat).toBe(43.5);
      const shapes = await t.run((ctx) => ctx.db.query('nwsZoneShapes').collect());
      expect(shapes.map((row) => row.polygon)).toEqual([AROUND_LAKE]);

      // Restamped: not asked for on the next poll, nor a day later, as a zone with no shape is.
      vi.setSystemTime(Date.now() + ALERT_AREA.zoneRetryMs + 60_000);
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  test('the zones owed are the never-fetched by id, then the old by age, a poll’s worth', async () => {
    const t = convexTest(schema, modules);
    const now = Date.UTC(2026, 11, 27);
    await t.run(async (ctx) => {
      const zone = (zoneId: string, age: number, shaped: boolean) =>
        ctx.db.insert('nwsZones', {
          zoneId,
          state: zoneId.slice(0, 2),
          ...(shaped ? { bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 } } : {}),
          fetchedAt: now - age,
        });
      await zone('VTZ001', 1000, true); // fresh
      await zone('VTZ002', ALERT_AREA.zoneFreshMs + 2000, true); // old
      await zone('VTZ003', ALERT_AREA.zoneFreshMs + 9000, true); // older
      await zone('VTZ004', ALERT_AREA.zoneRetryMs + 1, false); // shapeless, due again
      await zone('VTZ005', 1000, false); // shapeless, asked lately
      await zone('NYZ001', ALERT_AREA.zoneFreshMs + 2000, true); // as old as VTZ002
    });

    const owed = await t.query(internal.weatherAlerts.zonesOwed, {
      zoneIds: [
        'VTZ009',
        'VTC007',
        'VTZ001',
        'VTZ002',
        'VTZ003',
        'VTZ004',
        'VTZ005',
        'NYZ001',
        '050007',
        'nonsense',
      ],
      now,
    });

    expect(owed).toEqual([
      { zoneId: 'VTC007', kind: 'county' },
      { zoneId: 'VTZ009', kind: 'forecast' },
      { zoneId: 'VTZ003', kind: 'forecast' },
      { zoneId: 'NYZ001', kind: 'forecast' },
      { zoneId: 'VTZ002', kind: 'forecast' },
      { zoneId: 'VTZ004', kind: 'forecast' },
    ]);

    const many = Array.from({ length: 45 }, (_, i) => `MEZ${String(i + 1).padStart(3, '0')}`);
    const capped = await t.query(internal.weatherAlerts.zonesOwed, { zoneIds: many, now });
    expect(capped).toHaveLength(ALERT_AREA.zonesPerPoll);
    expect(capped[0]).toEqual({ zoneId: 'MEZ001', kind: 'forecast' });
  });

  test('a poll fetches a poll’s worth of shapes and the next one the rest', async () => {
    const t = convexTest(schema, modules);
    const many = Array.from({ length: 45 }, (_, i) => `MEZ${String(i + 1).padStart(3, '0')}`);
    const fetchMock = nws([zoned('watch', many)]);
    vi.stubGlobal('fetch', fetchMock);

    await t.action(internal.weatherAlerts.refreshAlerts, {});
    expect(zoneCalls(fetchMock)).toHaveLength(ALERT_AREA.zonesPerPoll);
    await t.action(internal.weatherAlerts.refreshAlerts, {});
    expect(zoneCalls(fetchMock)).toHaveLength(45);
  });

  test('a shape that could not be fetched is not held, is reported, and is asked for again', async () => {
    const t = convexTest(schema, modules);
    let down = true;
    const fetchMock = nws([zoned('storm', ['VTZ001', 'VTZ002'])], {
      VTZ001: () => {
        if (down) throw new Error('socket hang up');
        return zoneResponse('Grand Isle', AROUND_LAKE);
      },
      VTZ002: () =>
        down ? new Response('nope', { status: 500 }) : zoneResponse('Franklin', FAR_AWAY),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toEqual([]);
    expect(first.cronReport.counts).toMatchObject({
      states: 5,
      statesFailed: 0,
      zonesFetched: 0,
      zonesFailed: 2,
    });
    expect(first.cronReport.outcome).toBeUndefined();
    expect(first.cronReport.worked).toBe(true);
    expect(first.cronReport.lines?.map((line) => line.text)).toEqual([
      "zone VTZ001's shape wasn't fetched (socket hang up)",
      "zone VTZ002's shape wasn't fetched (NWS answered HTTP 500)",
    ]);
    // The alerts themselves were refreshed all the same.
    expect(await t.run((ctx) => ctx.db.query('weatherAlerts').collect())).toHaveLength(5);

    down = false;
    await t.action(internal.weatherAlerts.refreshAlerts, {});
    expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toHaveLength(2);
  });

  test('a failed fetch’s words reach the log as a sample does: no credentials, no query', async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      nws([zoned('storm', ['VTZ001'])], {
        VTZ001: () => {
          throw new Error('request to https://me:pw@proxy.example/zones/VTZ001?token=abc failed');
        },
      }),
    );

    const run = await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(run.cronReport.lines?.map((line) => line.text)).toEqual([
      "zone VTZ001's shape wasn't fetched (request to https://proxy.example/zones/VTZ001 failed)",
    ]);
  });

  test('a 429 ends the poll’s asking, so the zones after it wait', async () => {
    const t = convexTest(schema, modules);
    const fetchMock = nws([zoned('storm', ['VTZ001', 'VTZ002'])], {
      VTZ001: () => new Response('slow down', { status: 429 }),
      VTZ002: () => zoneResponse('Franklin', FAR_AWAY),
    });
    vi.stubGlobal('fetch', fetchMock);

    const run = await t.action(internal.weatherAlerts.refreshAlerts, {});

    expect(zoneCalls(fetchMock)).toEqual(['forecast/VTZ001']);
    expect(run.cronReport.counts).toMatchObject({ zonesFetched: 0, zonesFailed: 1 });
  });

  test('each zone request has a deadline, and one that runs out of it is asked for again', async () => {
    const t = convexTest(schema, modules);
    let stalled = true;
    const fetchMock = nws([zoned('storm', ['VTZ001'])], {
      VTZ001: () => {
        if (stalled) throw new DOMException('The operation timed out.', 'TimeoutError');
        return zoneResponse('Grand Isle', AROUND_LAKE);
      },
    });
    vi.stubGlobal('fetch', fetchMock);

    const run = await t.action(internal.weatherAlerts.refreshAlerts, {});

    const asked = fetchMock.mock.calls.filter(([url]) => zonePath(url) !== null);
    expect(asked.map(([, init]) => init?.signal instanceof AbortSignal)).toEqual([true]);
    expect(run.cronReport.counts).toMatchObject({ zonesFetched: 0, zonesFailed: 1 });
    expect(run.cronReport.lines?.map((line) => line.text)).toEqual([
      "zone VTZ001's shape wasn't fetched (The operation timed out.)",
    ]);
    expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toEqual([]);
    // The alerts were refreshed and the sweep ran all the same.
    expect(await t.run((ctx) => ctx.db.query('weatherAlerts').collect())).toHaveLength(5);

    stalled = false;
    await t.action(internal.weatherAlerts.refreshAlerts, {});
    expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toHaveLength(1);
  });

  test('a poll stops fetching shapes when its time for them is up, and the next one goes on', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 11, 27));
    try {
      const t = convexTest(schema, modules);
      let slow = true;
      const fetchMock = nws([zoned('storm', ['VTZ001', 'VTZ002', 'VTZ003'])], {
        // The first answer takes the whole of the poll's time for zones.
        VTZ001: () => {
          if (slow) vi.setSystemTime(Date.now() + ALERT_AREA.zonesBudgetMs);
          return zoneResponse('Grand Isle', AROUND_LAKE);
        },
        VTZ002: () => zoneResponse('Franklin', FAR_AWAY),
        VTZ003: () => zoneResponse('Orleans', FAR_AWAY),
      });
      vi.stubGlobal('fetch', fetchMock);

      const run = await t.action(internal.weatherAlerts.refreshAlerts, {});

      expect(zoneCalls(fetchMock)).toEqual(['forecast/VTZ001']);
      expect(run.cronReport.counts).toMatchObject({ zonesFetched: 1, zonesFailed: 0 });
      expect(run.cronReport.lines?.map((line) => line.text)).toEqual([
        'zone shapes ran out of time: 2 wait for the next poll',
      ]);

      slow = false;
      await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(zoneCalls(fetchMock)).toEqual([
        'forecast/VTZ001',
        'forecast/VTZ002',
        'forecast/VTZ003',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a shape that cannot be kept, or a lookup that fails, costs the poll nothing else', async () => {
    const t = convexTest(schema, modules);
    vi.stubGlobal(
      'fetch',
      nws([zoned('storm', ['VTZ001', 'VTZ002'])], {
        VTZ001: () => zoneResponse('Grand Isle', AROUND_LAKE),
        VTZ002: () => zoneResponse('Franklin', FAR_AWAY),
      }),
    );
    const real = recurringWork.asItem;
    const spy = vi.spyOn(recurringWork, 'asItem');
    try {
      spy.mockImplementation(async (key, work) => {
        if (key === 'VTZ001') throw new Error('poison');
        return real(key, work);
      });
      const kept = await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(kept).toMatchObject({ statesRefreshed: 5, statesFailed: 0 });
      expect(kept.cronReport.counts).toMatchObject({ zonesFetched: 1, zonesFailed: 1 });
      expect(
        (await t.run((ctx) => ctx.db.query('nwsZones').collect())).map((z) => z.zoneId),
      ).toEqual(['VTZ002']);

      spy.mockImplementation(async (key, work) => {
        if (key === 'zones owed') throw new Error('poison');
        return real(key, work);
      });
      const unread = await t.action(internal.weatherAlerts.refreshAlerts, {});
      expect(unread).toMatchObject({ statesRefreshed: 5, statesFailed: 0 });
      expect(unread.cronReport.counts).toMatchObject({ zonesFetched: 0, zonesFailed: 1 });
      expect(unread.cronReport.lines?.at(-1)?.text).toMatch(/^the zones to fetch couldn't be read/);
    } finally {
      vi.restoreAllMocks();
    }
  });

  test('nothing is kept under an id that is no zone', async () => {
    const t = convexTest(schema, modules);
    await t.mutation(internal.weatherAlerts.storeZone, { zoneId: '050007', fetchedAt: 1 });
    expect(await t.run((ctx) => ctx.db.query('nwsZones').collect())).toEqual([]);
  });
});

describe('a lake is shown the alerts whose own area it is in (D510)', () => {
  const zoned = (id: string, zones: string[]) =>
    feature({
      id,
      affectedZones: zones.map((z) => `https://api.weather.gov/zones/forecast/${z}`),
      geocode: { UGC: zones, SAME: ['050007'] },
    });

  async function poll(
    alerts: unknown[],
    zones: Record<string, () => Response> = {},
    states: string[] = ['VT'],
  ) {
    const t = convexTest(schema, modules);
    const waterBodyId = await seedBody(t, states);
    vi.stubGlobal('fetch', nws(alerts, zones));
    await t.action(internal.weatherAlerts.refreshAlerts, {});
    const list = async () =>
      (await t.query(api.weatherAlerts.listForBody, { waterBodyId })).map((a) => a.id);
    return { t, waterBodyId, list };
  }

  test('an alert for zones the lake is not in is left off, and one for its own zone is shown', async () => {
    const { list } = await poll(
      [
        zoned('here', ['VTZ001', 'VTZ002']),
        zoned('elsewhere', ['VTZ002', 'VTZ003']),
        // New York's zone is not this lake's state: it neither shows the alert nor hides it.
        zoned('here-and-new-york', ['VTZ001', 'NYZ035']),
      ],
      {
        VTZ001: () => zoneResponse('Around the lake', AROUND_LAKE),
        VTZ002: () => zoneResponse('Far away', FAR_AWAY),
        VTZ003: () => zoneResponse('Farther', rect(-75, 42, -74, 43)),
        NYZ035: () => zoneResponse('Eastern Essex', rect(-74.5, 43.5, -73.5, 44.5)),
      },
    );

    expect((await list()).sort()).toEqual(['here', 'here-and-new-york']);
  });

  test('a zone whose box holds the lake and whose shape does not is not the lake’s', async () => {
    // A triangle over the south-west half of its box; the lake is in the north-east corner.
    const triangle: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [-73, 43],
          [-71.9, 43],
          [-73, 44.1],
          [-73, 43],
        ],
      ],
    };
    const { list } = await poll([zoned('next-valley', ['VTZ001'])], {
      VTZ001: () => zoneResponse('South-west', triangle),
    });

    expect(await list()).toEqual([]);
  });

  test('an alert naming a zone with no shape, or one not fetched yet, is shown', async () => {
    const { list } = await poll(
      [zoned('no-shape', ['VTZ001', 'VTZ002']), zoned('not-fetched', ['VTZ002', 'VTZ003'])],
      {
        VTZ002: () => zoneResponse('Far away', FAR_AWAY),
        VTZ003: () => new Response('nope', { status: 500 }),
      },
    );

    expect((await list()).sort()).toEqual(['no-shape', 'not-fetched']);
  });

  test('an alert with its own outline is placed by it, and the outline is not sent to the page', async () => {
    const { t, waterBodyId } = await poll([
      // Both are coded to the lake's county; only one is drawn over the lake.
      { ...zoned('this-reach', ['VTC017']), geometry: rect(-72.05, 43.95, -71.95, 44.05) },
      { ...zoned('another-river', ['VTC017']), geometry: rect(-71.6, 43.7, -71.5, 43.8) },
    ]);

    const alerts = await t.query(api.weatherAlerts.listForBody, { waterBodyId });

    expect(alerts.map((a) => a.id)).toEqual(['this-reach']);
    expect(alerts[0]).not.toHaveProperty('polygon');
  });

  test('an alert whose outline encloses nothing is placed by its zones, not hidden from every lake', async () => {
    // A ring that runs out along a line through the lake and back: it has a box and no area, so no
    // lake's box would ever touch it.
    const folded = {
      type: 'Polygon',
      coordinates: [
        [
          [-72.1, 43.9],
          [-71.9, 44.1],
          [-72.1, 43.9],
          [-71.9, 44.1],
          [-72.1, 43.9],
        ],
      ],
    };
    const { t, list } = await poll(
      [
        { ...zoned('here', ['VTZ001']), geometry: folded },
        { ...zoned('elsewhere', ['VTZ002']), geometry: folded },
      ],
      {
        VTZ001: () => zoneResponse('Around the lake', AROUND_LAKE),
        VTZ002: () => zoneResponse('Far away', FAR_AWAY),
      },
    );

    expect(await list()).toEqual(['here']);
    const rows = await t.run((ctx) => ctx.db.query('weatherAlerts').collect());
    expect(rows.filter((row) => row.polygon !== undefined)).toEqual([]);
  });

  test('a lake on two states is in an alert for either one’s zone', async () => {
    const { list } = await poll(
      [zoned('new-york-shore', ['NYZ035']), zoned('far-new-york', ['NYZ001'])],
      {
        NYZ035: () => zoneResponse('Eastern Essex', AROUND_LAKE),
        NYZ001: () => zoneResponse('Niagara', FAR_AWAY),
      },
      ['NY', 'VT'],
    );

    expect(await list()).toEqual(['new-york-shore']);
  });

  test('a zone row that lost its shape places nothing', async () => {
    const { t, list } = await poll([zoned('storm', ['VTZ001'])], {
      VTZ001: () => zoneResponse('Far away', rect(-72.5, 43.5, -72.2, 44.5)),
    });
    // The zone's box meets the lake's padded box only if it is read wider than it is; move it
    // over the lake, then drop the shape: the row now promises a shape that is not there.
    await t.run(async (ctx) => {
      const zone = await ctx.db.query('nwsZones').first();
      if (zone)
        await ctx.db.patch(zone._id, {
          bbox: { minLat: 43, minLng: -73, maxLat: 45, maxLng: -71 },
        });
      for (const shape of await ctx.db.query('nwsZoneShapes').collect())
        await ctx.db.delete(shape._id);
    });

    expect(await list()).toEqual(['storm']);
  });

  test('a state holding more zone rows than can be read whole shows every alert', async () => {
    const { t, list } = await poll([zoned('elsewhere', ['VTZ001'])], {
      VTZ001: () => zoneResponse('Far away', FAR_AWAY),
    });
    expect(await list()).toEqual([]);

    await t.run(async (ctx) => {
      for (let i = 0; i < 600; i++) {
        await ctx.db.insert('nwsZones', { zoneId: `VTZ9${i}`, state: 'VT', fetchedAt: 1 });
      }
    });

    expect(await list()).toEqual(['elsewhere']);
    // And nothing more is fetched into a state that is already past reading.
    expect(
      await t.query(internal.weatherAlerts.zonesOwed, { zoneIds: ['VTZ002'], now: Date.now() }),
    ).toEqual([]);
  });
});
