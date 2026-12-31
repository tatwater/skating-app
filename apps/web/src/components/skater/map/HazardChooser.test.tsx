import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HazardChooser, hazardChoiceLine } from './HazardChooser';
import type { HazardMarkModel } from './mapDerive';
import { forgetPress, pressOpened } from './openedPress';

const NOW = new Date(2027, 0, 16, 12).getTime();
const DAY = 86_400_000;
const hazard = (id: string, over: Partial<HazardMarkModel> = {}): HazardMarkModel => ({
  id,
  hazardType: 'open_water',
  lng: 0,
  lat: 0,
  tone: 'danger',
  provisional: false,
  ...over,
});
const seen = (first: number, last = first) => ({
  type: 'open_water' as const,
  firstReportedAt: NOW - first * DAY,
  createdAt: NOW - first * DAY,
  lastConfirmedAt: NOW - last * DAY,
  confirmCount: 0,
});

beforeEach(forgetPress);

const show = (over: Partial<Parameters<typeof HazardChooser>[0]> = {}) => {
  const onChoose = vi.fn();
  const onClose = vi.fn();
  render(
    <HazardChooser
      hazards={[
        hazard('old', { seen: seen(4), geometryKind: 'polygon', memberIds: ['old', 'folded'] }),
        hazard('new', { seen: seen(1), geometryKind: 'line', provisional: true }),
      ]}
      at={{ x: 100, y: 100 }}
      openId={null}
      now={NOW}
      onChoose={onChoose}
      onClose={onClose}
      {...over}
    />,
  );
  const rows = () =>
    within(screen.getByRole('dialog', { name: '2 hazards here' }))
      .getAllByRole('button')
      .filter((row) => row.hasAttribute('data-choice'));
  return { onChoose, onClose, rows };
};

describe('HazardChooser', () => {
  it('has a row for each, the latest seen first, saying what tells them apart', () => {
    const { rows, onChoose } = show();
    expect(rows().map((row) => row.dataset.choice)).toEqual(['new', 'old']);
    expect(rows()[0]).toHaveTextContent(
      'Open water / leadReported yesterday · nobody else has confirmed it yet · A line',
    );
    expect(rows()[1]).toHaveTextContent(
      /Reported \w+day · nobody else has confirmed it yet · An area$/,
    );
    fireEvent.click(rows()[1] as HTMLElement);
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('old', expect.anything());
  });

  it('two leads by one bridge say which is which, and how big each was drawn', () => {
    const lead = (id: string, lat: number, radiusMeters: number) =>
      hazard(id, {
        geometryKind: 'point_radius',
        tell: {
          bbox: { minLat: lat, maxLat: lat, minLng: -72, maxLng: -72 },
          shape: {
            geometryKind: 'point_radius',
            geometry: { type: 'Point', coordinates: [-72, lat] },
            radiusMeters,
          },
        },
      });
    const { rows } = show({
      hazards: [lead('n', 43.6002, 6), lead('s', 43.6, 30)],
      place: { landmarks: [{ name: 'Shaker Bridge', point: { lat: 43.6, lng: -72 } }] },
    });
    expect(rows().map((row) => row.textContent)).toEqual([
      'Open water / leadBy Shaker Bridge, the north one · A spot about 40 ft across',
      'Open water / leadBy Shaker Bridge, the south one · A spot about 195 ft across',
    ]);
  });

  it('counts one, once the others have come off the map with it open', () => {
    show({ hazards: [hazard('left')] });
    expect(screen.getByRole('dialog', { name: '1 hazard here' })).toBeInTheDocument();
  });

  it('marks the one whose page is open, by a pin folded into it too', () => {
    const { rows } = show({ openId: 'folded' });
    expect(rows().map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true']);
  });

  it('goes with a press beside it or Escape, but not with a double tap’s second', () => {
    const { onClose } = show();
    pressOpened(new MouseEvent('click', { clientX: 100, clientY: 100 }), () => null);
    const second = { clientX: 101, clientY: 100, button: 0, detail: 2 };
    act(() => {
      fireEvent.pointerDown(document.body, { ...second, pointerType: 'mouse' });
      fireEvent.mouseDown(document.body, second);
      fireEvent.click(document.body, second);
    });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });
});

describe('hazardChoiceLine', () => {
  it('says a crossing somebody warned about has been warned about, before when it was seen', () => {
    const way = hazard('way', {
      hazardType: 'ridge_crossing',
      tone: 'passage',
      answered: 'Reported dicey',
      geometryKind: 'point_radius',
      seen: { ...seen(4, 0), type: 'ridge_crossing' },
    });
    expect(hazardChoiceLine(way, NOW)).toMatch(/^Reported dicey · Reported .* · A spot$/);
    expect(hazardChoiceLine(way, NOW)).not.toMatch(/heal/i);
  });

  it('says only what’s known, and never that one is fine (D3)', () => {
    expect(hazardChoiceLine(hazard('a'), NOW)).toBe('');
    expect(
      hazardChoiceLine(hazard('a', { geometryKind: 'point_radius', seen: seen(4, 0) }), NOW),
    ).toMatch(/^Reported \w+day · last seen today · nobody else has confirmed it yet · A spot$/);
  });
});
