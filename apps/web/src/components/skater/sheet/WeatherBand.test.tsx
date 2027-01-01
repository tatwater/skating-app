import {
  emptySheet,
  type ReportConditionsInput,
  type SheetReport,
  sheetReducer,
  type WindowHour,
} from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PhoneWeather, WeatherBand } from './WeatherBand';

const TZ = 'America/New_York';
const local = (h: number) => Date.UTC(2026, 0, 10, h + 5);
const hour = (h: number, over: Partial<WindowHour> = {}): WindowHour => ({
  localHour: h,
  startMs: local(h),
  temperatureC: -7,
  windSpeedKph: 13,
  windDirectionDeg: 315,
  ...over,
});
const report: SheetReport = {
  id: 'r1',
  idempotencyKey: 'k',
  sheet: emptySheet(local(16), 'wb1'),
  photos: [],
  keptPhotoIds: [],
  bundleCandidateIds: [],
  unbundledHazardIds: [],
};
const sun = { sunriseMs: local(7), sunsetMs: local(16) + 31 * 60_000 };

describe('WeatherBand', () => {
  it('draws one card per hour the skate touched and says what the weather did', () => {
    const hours = [hour(13), hour(14), hour(15, { temperatureC: -8, windSpeedKph: 19 }), hour(17)];
    render(
      <WeatherBand
        hours={hours}
        windowHours={hours.slice(1, 3)}
        endMs={local(15) + 30 * 60_000}
        timeZone={TZ}
        sun={sun}
        fractionOf={(ms) => (ms - local(12)) / (6 * 3600_000)}
        report={report}
        dispatch={() => {}}
      />,
    );
    // Never "skated": a walker or an ice fisher may be the one reporting.
    expect(screen.getByText('While you were out')).toBeInTheDocument();
    const cards = screen.getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAccessibleName('2 PM, Clear, 19°F, wind NW 8 mph');
    expect(screen.getByText('19→18 °F')).toBeInTheDocument();
    expect(screen.getByText('wind NW 8→12 mph')).toBeInTheDocument();
    expect(screen.getByText('clear')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Correct it/ })).toBeInTheDocument();
  });

  it('says nobody was out, for a look from shore', () => {
    const shore = {
      ...report,
      sheet: sheetReducer(report.sheet, {
        type: 'select',
        field: 'observedFrom',
        key: 'shore',
        value: 'shore',
      }),
    };
    const hours = [hour(15)];
    const draw = (endMs?: number) =>
      render(
        <WeatherBand
          hours={hours}
          windowHours={hours}
          endMs={endMs}
          timeZone={TZ}
          sun={sun}
          fractionOf={() => 0}
          report={shore}
          dispatch={() => {}}
        />,
      );
    draw(local(15));
    expect(screen.getByText('The weather then')).toBeInTheDocument();
    expect(screen.queryByText('While you were out')).toBeNull();
  });

  it('is a row to scroll once an hour of the ruler is narrower than a card', () => {
    const hours = Array.from({ length: 24 }, (_, i) => hour(i - 7));
    const drawn = (across: number) => {
      const view = render(
        <WeatherBand
          hours={hours}
          windowHours={hours}
          endMs={local(16)}
          timeZone={TZ}
          sun={sun}
          fractionOf={(ms) => (ms - local(-8)) / (across * 3600_000)}
          report={report}
          dispatch={() => {}}
        />,
      );
      const row = view.container.querySelector('[data-slot="weather-cards"]')?.className ?? '';
      expect(screen.getAllByRole('listitem')).toHaveLength(24);
      view.unmount();
      return / overflow-x-auto/.test(row);
    };
    // The ruler is 800 px where nothing measures it.
    expect(drawn(12)).toBe(false);
    expect(drawn(26)).toBe(true);
  });

  it('stands a row’s cards together near their hours, where a day from midnight leaves each too little', () => {
    const drawn = (from: number, count: number) => {
      const hours = Array.from({ length: count }, (_, i) => hour(from + i));
      const view = render(
        <WeatherBand
          hours={hours}
          windowHours={hours}
          endMs={local(from + count - 1)}
          timeZone={TZ}
          sun={sun}
          // Midnight to midnight, so an hour is 33 of the ruler's 800 px.
          fractionOf={(ms) => (ms - local(0)) / (24 * 3600_000)}
          report={report}
          dispatch={() => {}}
        />,
      );
      const row = view.container.querySelector<HTMLElement>('[data-slot="weather-cards"]');
      const found = {
        left: row?.style.paddingLeft,
        cards: screen.getAllByRole('listitem').map((li) => / flex-1 /.test(` ${li.className} `)),
      };
      view.unmount();
      return found;
    };
    // The hour from 10 AM: its card's middle is under half past.
    expect(drawn(10, 1)).toEqual({ left: `${(10.5 / 24) * 800 - 28}px`, cards: [false] });
    // It never leaves the ruler, at either end.
    expect(drawn(0, 2)).toEqual({ left: '0px', cards: [false, false] });
    expect(drawn(23, 1)).toEqual({ left: '744px', cards: [false] });
    // More than fit in a row: they fill it, and scroll.
    expect(drawn(2, 15)).toEqual({ left: '', cards: Array(15).fill(true) });
  });

  it('measures the room its cards have once there are hours, however long that took', () => {
    const wide = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const hours = Array.from({ length: 12 }, (_, i) => hour(i + 4));
    const band = (known: WindowHour[] | null) => (
      <WeatherBand
        hours={known}
        windowHours={known ?? []}
        endMs={local(16)}
        timeZone={TZ}
        sun={sun}
        fractionOf={(ms) => (ms - local(4)) / (12 * 3600_000)}
        report={report}
        dispatch={() => {}}
      />
    );
    const { rerender, container } = render(band(null));
    expect(screen.getByText(/Reading the archive/)).toBeInTheDocument();
    rerender(band(hours));
    // An hour is 33 px of a ruler this wide.
    expect(container.querySelector('[data-slot="weather-cards"]')?.className).toMatch(
      / overflow-x-auto/,
    );
    wide.mockRestore();
  });

  it('says why there is nothing: no end time, the archive still reading, no hours', () => {
    const { rerender } = render(
      <WeatherBand
        hours={null}
        windowHours={[]}
        endMs={undefined}
        timeZone={TZ}
        sun={null}
        fractionOf={() => 0}
        report={report}
        dispatch={() => {}}
      />,
    );
    expect(screen.getByText(/Set when you got off/)).toBeInTheDocument();
    rerender(
      <WeatherBand
        hours={null}
        windowHours={[]}
        endMs={local(15)}
        timeZone={TZ}
        sun={null}
        fractionOf={() => 0}
        report={report}
        dispatch={() => {}}
      />,
    );
    expect(screen.getByText(/Reading the archive/)).toBeInTheDocument();
    rerender(
      <WeatherBand
        hours={[]}
        windowHours={[]}
        endMs={local(15)}
        timeZone={TZ}
        sun={null}
        fractionOf={() => 0}
        report={report}
        dispatch={() => {}}
      />,
    );
    expect(
      screen.getByText('No weather for these hours yet. We’ll look again when you post.'),
    ).toBeInTheDocument();
  });

  describe('weather the author gave', () => {
    const withWeather = (conditions: ReportConditionsInput): SheetReport => ({
      ...report,
      sheet: { ...report.sheet, scalars: { ...report.sheet.scalars, conditions } },
    });
    const mine = withWeather({ airTempC: -2, windSpeedKph: 8, windDir: 'W', source: 'user' });
    const draw = (r: SheetReport, hours: WindowHour[] | null, dispatch = vi.fn()) => {
      render(
        <WeatherBand
          hours={hours}
          windowHours={hours ?? []}
          endMs={local(15)}
          timeZone={TZ}
          sun={sun}
          fractionOf={() => 0}
          report={r}
          dispatch={dispatch}
        />,
      );
      return dispatch;
    };

    it('is the line, in place of the looked-up one, and says so', () => {
      draw(mine, [hour(15)]);
      expect(screen.getByText('What you gave')).toBeInTheDocument();
      expect(screen.getByText('28°F')).toBeInTheDocument();
      expect(screen.getByText('wind 5 mph W')).toBeInTheDocument();
      expect(screen.queryByText('While you were out')).toBeNull();
    });

    it('goes back to the looked-up weather in one press', () => {
      const dispatch = draw(mine, [hour(15)]);
      fireEvent.click(screen.getByRole('button', { name: 'Use the looked-up weather' }));
      expect(dispatch).toHaveBeenCalledWith({
        type: 'setScalar',
        key: 'conditions',
        value: undefined,
      });
    });

    it('is still there with no archive to stand beside', () => {
      draw(mine, null);
      expect(screen.getByText('What you gave')).toBeInTheDocument();
      expect(screen.queryByText(/Reading the archive/)).toBeNull();
    });

    it('is not the looked-up block an edit opened with, and a correction starts from the day as it is', () => {
      draw(withWeather({ airTempC: 13, windSpeedKph: 24, source: 'openmeteo' }), [hour(15)]);
      expect(screen.getByText('While you were out')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Use the looked-up weather' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /Correct it/ }));
      // The hour's −7 °C, never the 13 °C the edit opened with.
      expect(screen.getByLabelText('Air °F')).toHaveValue('19');
    });

    it('is on a phone’s one line too, archive or none, time or none', () => {
      const phone = (r: SheetReport, hours: WindowHour[] | null, endMs: number | undefined) => (
        <PhoneWeather
          hours={hours}
          windowHours={hours ?? []}
          endMs={endMs}
          timeZone={TZ}
          sun={sun}
          report={r}
          dispatch={() => {}}
        />
      );
      const { rerender, container } = render(phone(report, null, undefined));
      expect(container).toBeEmptyDOMElement();
      rerender(phone(report, [], local(15)));
      expect(
        screen.getByText('No weather for these hours yet. We’ll look again when you post.'),
      ).toBeInTheDocument();
      rerender(phone(report, [hour(15)], local(15)));
      expect(screen.getByText('While you were out')).toBeInTheDocument();
      rerender(phone(mine, [], undefined));
      expect(screen.getByText('What you gave')).toBeInTheDocument();
    });
  });
});
