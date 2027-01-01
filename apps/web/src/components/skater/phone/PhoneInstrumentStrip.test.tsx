import type { ObservedFrom, SheetReport } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { BOARD_NOW_NH } from '@/test/boardNow';
import type { SheetBody } from '../sheet/useSheetBody';
import { PhoneInstrumentStrip, whenLine } from './PhoneInstrumentStrip';

const NH = 'America/New_York';
// Saturday 16 January 2027, 11:52 AM in New Hampshire — the boards' "today".
const NOW = BOARD_NOW_NH;
const at = (h: number, m: number) => Date.UTC(2027, 0, 16, h + 5, m);

/** A Report with just what the strip reads: the end time's selected value and the start. */
function report(
  end?: number,
  start?: number,
  bodyName?: string,
  observedFrom?: ObservedFrom,
): SheetReport {
  return {
    id: 'r1',
    ...(bodyName ? { bodyName } : {}),
    photos: [],
    sheet: {
      fields: {
        observedFrom: {
          chips:
            observedFrom === undefined
              ? []
              : [{ key: observedFrom, value: observedFrom, tier: 'solid' }],
        },
      },
      scalars: start !== undefined ? { skateStartTime: start } : {},
      selections:
        end !== undefined ? { endTime: { chosen: { ms: end, precision: 'minute' } } } : {},
    },
  } as unknown as SheetReport;
}

const h = vi.hoisted(() => ({
  hours: null as unknown,
  windowHours: [] as unknown[],
  update: vi.fn(),
}));
vi.mock('../sheet/AddTrack', () => ({ AddTrack: () => null }));
vi.mock('@/lib/sheetStore', () => ({
  updateSheet: (change: (p: unknown) => unknown) => change({}),
  useSheet: () => null,
}));
vi.mock('../sheet/useSkateWeather', () => ({
  useSkateWeather: () => h.hours,
  useSkateWindowHours: () => h.windowHours,
}));

vi.mock('@skating/core', async (load) => {
  const core = await load<typeof import('@skating/core')>();
  return {
    ...core,
    // The strip's change to the sheet, seen as the action it sends.
    updateReport: (_post: unknown, _id: string, change: (r: SheetReport) => unknown) =>
      change(report()),
    sheetReducer: (_sheet: unknown, action: unknown) => h.update(action),
    reportEndMs: (r: SheetReport) =>
      (r.sheet as unknown as { selections: { endTime?: { chosen: { ms: number } } } }).selections
        .endTime?.chosen.ms,
  };
});

describe('whenLine', () => {
  it('says the span, dropping a shared AM/PM from its start', () => {
    expect(whenLine(report(at(11, 30), at(9, 30)), NH, NOW)).toMatch(/^Today · 9:30–11:30\sAM$/);
  });

  it('keeps both periods across noon, and a lone end on its own', () => {
    expect(whenLine(report(at(13, 0), at(11, 0)), NH, NOW)).toMatch(/11:00\sAM–1:00\sPM$/);
    expect(whenLine(report(at(11, 52)), NH, NOW)).toMatch(/^Today · 11:52\sAM$/);
  });

  it('says the one time for a look from shore', () => {
    const look = report(at(11, 30), at(9, 30), undefined, 'shore');
    expect(whenLine(look, NH, NOW)).toMatch(/^Today · 11:30\sAM$/);
  });

  it('names the day of a start that wasn’t on the end’s', () => {
    const lastNight = at(23, 0) - 24 * 3_600_000;
    expect(whenLine(report(at(1, 0), lastNight), NH, NOW)).toMatch(
      /^Today · [A-Z][a-z]{2} 11:00\sPM–1:00\sAM$/,
    );
    // Hours apart and the same side of noon, or it would read as one hour.
    expect(whenLine(report(at(9, 0), at(9, 30) - 24 * 3_600_000), NH, NOW)).toMatch(
      /^Today · [A-Z][a-z]{2} 9:30\sAM–9:00\sAM$/,
    );
  });

  it('says so when no time is set yet', () => {
    expect(whenLine(report(), NH, NOW)).toBe('When: not set yet');
  });

  it('says the day they’ve given when the time is still to come', () => {
    const r = report();
    const on = (endDayMs: number) => ({ ...r, sheet: { ...r.sheet, endDayMs } });
    expect(whenLine(on(at(12, 0)), NH, NOW)).toBe('Today · time not set yet');
    expect(whenLine(on(at(12, 0) - 24 * 3_600_000), NH, NOW)).toBe('Yesterday · time not set yet');
  });
});

describe('PhoneInstrumentStrip', () => {
  beforeEach(() => {
    h.hours = null;
    h.windowHours = [];
    h.update.mockReset();
  });

  const body = {
    name: 'Mascoma Lake',
    timeZone: NH,
    silhouette: { bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 }, rings: [] },
    bays: [],
    sunAt: () => null,
  } as unknown as SheetBody;

  it('names the lake and the day, and Change asks first', () => {
    const onChange = vi.fn();
    render(
      <PhoneInstrumentStrip
        report={report(at(11, 52))}
        body={body}
        inert={false}
        onChange={onChange}
        now={NOW}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change lake' }));
    expect(onChange).toHaveBeenCalled();
  });

  it('without a body yet: the Report’s own name, no Change, dimmed while posting', () => {
    render(
      <PhoneInstrumentStrip
        report={report(undefined, undefined, 'Crystal Lake')}
        body={null}
        inert
      />,
    );
    expect(screen.getByRole('heading', { name: 'Crystal Lake' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change lake' })).toBeNull();
    expect(screen.getByRole('region', { name: 'The lake and the day' }).className).toContain(
      'opacity-50',
    );
  });

  it('says which town and state the lake is in, once known', () => {
    const { rerender } = render(
      <PhoneInstrumentStrip report={report()} body={body} inert={false} />,
    );
    expect(document.querySelector('[data-slot="lake-place"]')).toBeEmptyDOMElement();
    const place = { where: 'Enfield and Lebanon', states: 'NH' };
    rerender(<PhoneInstrumentStrip report={report()} body={{ ...body, place }} inert={false} />);
    expect(screen.getByText('Enfield and Lebanon, NH')).toBeInTheDocument();
  });

  it('says the bay it was found by, before the lake’s towns', () => {
    const bays = [
      { id: 'n', name: 'Mascoma North' },
      { id: 's', name: 'Mascoma South' },
    ] as SheetBody['bays'];
    const place = { where: 'Enfield and Lebanon', states: 'NH' };
    const shown = (more: Partial<SheetBody>) => (
      <PhoneInstrumentStrip report={report()} body={{ ...body, bays, ...more }} inert={false} />
    );
    const line = () => document.querySelector('[data-slot="lake-place"]')?.textContent;
    const { rerender } = render(shown({ place, bayId: 's' }));
    expect(screen.getByRole('heading', { name: 'Mascoma Lake' })).toBeInTheDocument();
    expect(line()).toBe('Mascoma South · Enfield and Lebanon, NH');
    rerender(shown({ bayId: 's' }));
    expect(line()).toBe('Mascoma South');
    // Found by its own name, or by a bay that isn't in yet.
    rerender(shown({ place }));
    expect(line()).toBe('Enfield and Lebanon, NH');
    rerender(shown({ place, bays: [], bayId: 's' }));
    expect(line()).toBe('Enfield and Lebanon, NH');
  });

  describe('the bay they found the lake by', () => {
    const square = (w: number, s: number, side: number) => ({
      type: 'Polygon' as const,
      coordinates: [
        [
          [w, s],
          [w, s + side],
          [w + side, s + side],
          [w + side, s],
          [w, s],
        ],
      ],
    });
    const lake = {
      ...body,
      polygon: square(0, 0, 1),
      silhouette: {
        bbox: { minLat: 0, minLng: 0, maxLat: 1, maxLng: 1 },
        rings: square(0, 0, 1).coordinates,
      },
      bays: [
        {
          id: 'north',
          name: 'North Bay',
          bbox: { minLat: 0.8, minLng: 0, maxLat: 1, maxLng: 0.2 },
        },
      ],
    } as unknown as SheetBody;
    const drawn = (of: SheetBody, r = report()) => {
      const { container, unmount } = render(
        <PhoneInstrumentStrip report={r} body={of} inert={false} />,
      );
      const d = container
        .querySelector('svg[aria-label="Where on the lake"] path')
        ?.getAttribute('d');
      unmount();
      return d;
    };

    it('is what the little map opens on, its shore drawn past the edges of the picture', () => {
      const whole = drawn(lake);
      const bay = drawn({ ...lake, bayId: 'north' });
      const numbers = (d: string | null | undefined) => (d?.match(/-?[\d.]+/g) ?? []).map(Number);
      expect(Math.max(...numbers(whole))).toBeLessThanOrEqual(82);
      expect(Math.max(...numbers(bay))).toBeGreaterThan(82);
    });

    it('is named under the lake whenever the map is on it, picked or come from', () => {
      const line = () => document.querySelector('[data-slot="lake-place"]')?.textContent;
      const place = { where: 'Enfield and Lebanon', states: 'NH' };
      const of = { ...lake, waterBodyId: 'mascoma', place } as SheetBody;
      const whole = drawn(of);
      const show = (b: SheetBody) =>
        render(<PhoneInstrumentStrip report={report()} body={b} inert={false} />);
      const picked = { ...of, bayId: 'north' };
      expect(drawn(picked)).not.toBe(whole);
      const { unmount } = show(picked);
      expect(line()).toBe('North Bay · Enfield and Lebanon, NH');
      unmount();
      // From the bay's own page, with nothing picked in the sheet's search.
      const { specs } = useSkaterMapStore.getState();
      const view = { focus: { bodyId: 'mascoma', subAreaId: 'north' } } as typeof specs.view;
      useSkaterMapStore.setState({ specs: { ...specs, view } });
      const from = drawn(of);
      const shown = show(of);
      const said = line();
      shown.unmount();
      useSkaterMapStore.setState({ specs });
      expect(from).toBe(drawn(picked));
      expect(said).toBe('North Bay · Enfield and Lebanon, NH');
    });

    it('gives way to the whole lake for a track, which may leave it, and for one it doesn’t know', () => {
      const whole = drawn(lake);
      const track = { ...report(), activityId: 'a1' } as SheetReport;
      expect(drawn({ ...lake, bayId: 'north' }, track)).toBe(whole);
      expect(drawn({ ...lake, bayId: 'gone' })).toBe(whole);
    });
  });

  it('falls back to "This lake"', () => {
    render(<PhoneInstrumentStrip report={report()} body={null} inert={false} />);
    expect(screen.getByRole('heading', { name: 'This lake' })).toBeInTheDocument();
  });

  describe('the weather (D9)', () => {
    const hour = {
      localHour: 11,
      startMs: at(11, 0),
      temperatureC: -7,
      windSpeedKph: 13,
      windDirectionDeg: 315,
    };
    const strip = (r: SheetReport) =>
      render(<PhoneInstrumentStrip report={r} body={body} inert={false} now={NOW} />);

    it('says what the weather did, and takes a correction', () => {
      h.hours = [hour];
      h.windowHours = [hour];
      strip(report(at(11, 52)));
      expect(screen.getByText('While you were out')).toBeInTheDocument();
      expect(screen.getByText('19 °F')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Not what you saw? Correct it' }));
      expect(screen.getByLabelText('Air °F')).toHaveValue('19');
      fireEvent.change(screen.getByLabelText('Air °F'), { target: { value: '24' } });
      const sent = h.update.mock.lastCall?.[0] as { value: { airTempC: number; source: string } };
      expect(sent.value.source).toBe('user');
      expect(sent.value.airTempC).toBeCloseTo(-4.4, 1);
    });

    it('waits for a time, then for the archive, in words', () => {
      const { unmount } = strip(report());
      expect(screen.queryByText(/archive/i)).toBeNull();
      unmount();
      strip(report(at(11, 52)));
      expect(screen.getByText('Reading the archive…')).toBeInTheDocument();
    });
  });
});
