import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { CamMarkModel } from './camMarks';
import { MapMarksLayer, type ProjectingMap } from './MapMarksLayer';
import type { HazardMarkModel, LakeLabelModel } from './mapDerive';
import { forgetPress } from './openedPress';
import { boxAround, type PlacedTag } from './readingSpots';

/** A map 1000 × 800 whose projection is a plain scale: lng/lat × 100. */
function fakeMap(width = 1000, height = 800) {
  const handlers = new Map<string, Set<() => void>>();
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: width });
  Object.defineProperty(container, 'clientHeight', { value: height });
  let offset = 0;
  let scale = 100;
  const map: ProjectingMap & { pan(dx: number): void; zoom(to: number): void; rest(): void } = {
    project: ([lng, lat]) => ({ x: lng * scale + offset, y: lat * scale }),
    getContainer: () => container,
    // As if this scale were the furthest out, and eight zooms in the closest.
    getZoom: () => Math.log2(scale / 100),
    getMaxZoom: () => 8,
    on: (event, handler) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)?.add(handler);
    },
    off: (event, handler) => {
      handlers.get(event)?.delete(handler);
    },
    pan(dx) {
      offset += dx;
      for (const h of [...(handlers.get('move') ?? [])]) h();
    },
    zoom(to) {
      scale = to;
      map.pan(0);
    },
    rest() {
      for (const h of [...(handlers.get('moveend') ?? [])]) h();
    },
  };
  return { map, handlers };
}

const label = (over: Partial<LakeLabelModel> & { id: string }): LakeLabelModel => ({
  name: over.id,
  anchor: { lng: 3, lat: 4 },
  slug: null,
  favorite: false,
  openBounties: 0,
  inactive: false,
  dim: false,
  priority: 1,
  ...over,
});

const hazard = (over: Partial<HazardMarkModel> & { id: string }): HazardMarkModel => ({
  hazardType: 'open_water',
  lng: 5,
  lat: 5,
  tone: 'danger',
  provisional: false,
  ...over,
});

const node = (name: string) =>
  screen.getByText(name).closest('[data-slot="lake-label"]') as HTMLElement;

// One test's press is never the first half of the next one's.
beforeEach(forgetPress);

describe('MapMarksLayer', () => {
  it('places each label on its projected anchor and keeps it there as the camera moves', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[label({ id: 'Mascoma Lake' })]}
        putIns={[]}
        hazards={[]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    const el = node('Mascoma Lake');
    expect(el.style.transform).toBe('translate(300px, 400px)');
    expect(el.style.visibility).toBe('');
    act(() => map.pan(50));
    expect(el.style.transform).toBe('translate(350px, 400px)');
  });

  it('mirrors a label near the right edge', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[label({ id: 'Crystal Lake', anchor: { lng: 9.95, lat: 4 } })]}
        putIns={[]}
        hazards={[]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    const el = node('Crystal Lake');
    expect(el).toHaveAttribute('data-mirrored');
    const lockup = el.querySelector('[data-slot="lake-label-lockup"]') as HTMLElement;
    expect(lockup.style.right).toBe('18px');
    expect(lockup.style.left).toBe('');
    act(() => map.pan(-500));
    expect(el).not.toHaveAttribute('data-mirrored');
    expect(lockup.style.left).toBe('18px');
  });

  it('moves a label a hazard mark is in the way of, its leader with it, and back once it’s clear', () => {
    const { map } = fakeMap();
    const marks = (hazards: HazardMarkModel[]) => (
      <MapMarksLayer
        map={map}
        labels={[
          label({ id: 'Mascoma Lake', slug: '3 reports · today', anchor: { lng: 5, lat: 5 } }),
        ]}
        putIns={[]}
        hazards={hazards}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />
    );
    // Up to the right of the dot, then up to the left of it too.
    const right = hazard({ id: 'right', lng: 5.3, lat: 4.7 });
    const left = hazard({ id: 'left', lng: 4.7, lat: 4.7, hazardType: 'thin_ice' });
    const { rerender } = render(marks([]));
    const el = node('Mascoma Lake');
    const lockup = el.querySelector('[data-slot="lake-label-lockup"]') as HTMLElement;
    const place = () => [
      el.hasAttribute('data-mirrored'),
      el.hasAttribute('data-below'),
      lockup.style.left,
      lockup.style.right,
      lockup.style.top,
    ];
    expect(place()).toEqual([false, false, '18px', '', '-53px']);
    rerender(marks([right]));
    expect(el.style.visibility).toBe('');
    expect(place()).toEqual([true, false, '', '18px', '-53px']);
    rerender(marks([right, left]));
    expect(el.style.visibility).toBe('');
    expect(place()).toEqual([false, true, '18px', '', '16px']);
    rerender(marks([]));
    expect(place()).toEqual([false, false, '18px', '', '-53px']);
  });

  it('hides a label that would cover a hazard mark, or that the camera has left behind', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[
          label({ id: 'Covering', anchor: { lng: 5, lat: 5.1 } }),
          label({ id: 'Offscreen', anchor: { lng: -3, lat: 4 } }),
        ]}
        putIns={[]}
        hazards={[hazard({ id: 'h1' })]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    expect(node('Covering').style.visibility).toBe('hidden');
    expect(node('Offscreen').style.visibility).toBe('hidden');
  });

  it('keeps clear of the reserved boxes (the dock)', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[label({ id: 'Under the dock' })]}
        putIns={[]}
        hazards={[]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
        reserved={() => [{ left: 250, top: 300, right: 500, bottom: 450 }]}
      />,
    );
    expect(node('Under the dock').style.visibility).toBe('hidden');
  });

  it('centers marks on their points and opens a hazard from its mark', () => {
    const { map } = fakeMap();
    const onOpenHazard = vi.fn();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[
          { id: 'p1', lng: 2, lat: 2, name: 'Mascoma Lake Boat Launch' },
          { id: 'p2', lng: 1, lat: 1 },
        ]}
        hazards={[hazard({ id: 'h1', provisional: true }), hazard({ id: 'h2', lng: 6, lat: 6 })]}
        selectedHazardId="h2"
        onOpenHazard={onOpenHazard}
        onChooseHazard={vi.fn()}
      />,
    );
    const put = screen.getByRole('img', { name: 'Put-in: Mascoma Lake Boat Launch' });
    expect(put.style.transform).toBe('translate(183px, 183px)');
    // Each mark names its own id and kind, for what highlights it from elsewhere.
    expect(put).toHaveAttribute('data-pin', 'p1');
    expect(put.querySelector('svg')).toHaveAttribute('data-kind', 'put-in');
    expect(screen.getByRole('img', { name: 'Put-in' })).toBeInTheDocument();
    const h1 = screen.getByRole('button', { name: 'Hazard: Open water / lead, not yet confirmed' });
    const h2 = screen.getByRole('button', { name: /Hazard: Open water \/ lead$/ });
    expect(h2).toHaveAttribute('aria-current', 'true');
    expect(h2).toHaveAttribute('data-pin', 'h2');
    // The other hazard recedes behind the chosen one, never below half.
    expect(h1.querySelector('svg')?.getAttribute('class')).toContain('opacity-55');
    fireEvent.click(h1);
    expect(onOpenHazard).toHaveBeenCalledWith('h1');
  });

  it('says a crossing has been called dicey, to whoever points at it and whoever hears it', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[
          hazard({
            id: 'x1',
            hazardType: 'ridge_crossing',
            tone: 'passage',
            answered: 'Reported dicey',
            provisional: true,
          }),
        ]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    const mark = screen.getByRole('button', {
      name: 'Hazard: Ridge crossing, Reported dicey, not yet confirmed',
    });
    fireEvent.pointerEnter(mark, { pointerType: 'mouse' });
    expect(screen.getByText('Ridge crossing · Reported dicey · Not yet confirmed')).toBeVisible();
  });

  describe('where hazards crowd', () => {
    /** Three on one spot, and one well away from it. */
    const spot = [
      hazard({ id: 'ridge', hazardType: 'pressure_ridge', lng: 5.0003 }),
      hazard({ id: 'water', memberIds: ['water', 'folded'] }),
      hazard({ id: 'way', hazardType: 'ridge_crossing', tone: 'passage' }),
      hazard({ id: 'far', lng: 8 }),
    ];
    const crowded = (over: Partial<Parameters<typeof MapMarksLayer>[0]> = {}) => {
      const { map } = fakeMap();
      const onOpenHazard = vi.fn();
      const onChooseHazard = vi.fn();
      const layer = (more: Partial<Parameters<typeof MapMarksLayer>[0]> = {}) => (
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={spot}
          onOpenHazard={onOpenHazard}
          onChooseHazard={onChooseHazard}
          {...over}
          {...more}
        />
      );
      const { rerender } = render(layer());
      return {
        map,
        onOpenHazard,
        onChooseHazard,
        redraw: (more: Partial<Parameters<typeof MapMarksLayer>[0]>) => rerender(layer(more)),
      };
    };
    const one = () => screen.getByRole('button', { name: /3 hazards here/ });

    it('says a press goes in closer only where it can, and that it asks which where it can’t', () => {
      // Not together, and on top of each other from here.
      const apart = (east: number) => [hazard({ id: 'one' }), hazard({ id: 'two', lng: 5 + east })];
      const mark = () =>
        screen.getByRole('button', { name: /^2 hazards in this part of the lake/ });
      crowded({ hazards: apart(0.05) });
      expect(mark()).toHaveAccessibleName(/Press to look closer$/);
      expect(mark()).not.toHaveAttribute('aria-haspopup');
      cleanup();
      const near = fakeMap().map;
      near.getMaxZoom = () => 1;
      render(
        <MapMarksLayer
          map={near}
          labels={[]}
          putIns={[]}
          hazards={apart(0.05)}
          onOpenHazard={() => {}}
          onChooseHazard={() => {}}
        />,
      );
      expect(mark()).not.toHaveAccessibleName(/look closer/);
      expect(mark()).toHaveAttribute('aria-haspopup', 'dialog');
    });

    it('one mark says how many, on the point of one, and asks which', () => {
      const { onOpenHazard, onChooseHazard } = crowded();
      expect(screen.getAllByRole('button')).toHaveLength(2);
      expect(one()).toHaveAccessibleName(
        '3 hazards here: Pressure ridge, Open water / lead, Ridge crossing',
      );
      expect(one().style.transform).toBe('translate(483.03px, 483px)');
      expect(one()).toHaveTextContent('3');
      // The worst of them is its color, not the crossing's.
      expect(one().querySelector('svg')).toHaveAttribute('data-tone', 'danger');
      fireEvent.click(one(), { detail: 1, clientX: 502, clientY: 500 });
      expect(onChooseHazard).toHaveBeenCalledExactlyOnceWith(
        ['ridge', 'water', 'way'],
        { x: expect.closeTo(500, 0), y: 500 },
        false,
      );
      // By a key too.
      fireEvent.click(one(), { detail: 0 });
      expect(onChooseHazard).toHaveBeenCalledTimes(2);
      expect(onOpenHazard).not.toHaveBeenCalled();
    });

    it('says a crossing in it has been warned about, and never that it’s healing', () => {
      crowded({
        hazards: spot.map((h) =>
          h.hazardType === 'ridge_crossing' ? { ...h, answered: 'Reported dicey' } : h,
        ),
      });
      expect(one()).toHaveAccessibleName(
        '3 hazards here: Pressure ridge, Open water / lead, Ridge crossing (reported dicey)',
      );
      fireEvent.pointerEnter(one(), { pointerType: 'mouse' });
      const plate = document.querySelector('[data-slot="map-hover-plate"]');
      expect(plate).toHaveTextContent('Ridge crossing (reported dicey)');
      expect(plate).not.toHaveTextContent(/heal/i);
    });

    it('its plate says how many and what kinds', () => {
      crowded();
      fireEvent.pointerEnter(one(), { pointerType: 'mouse' });
      const plate = document.querySelector('[data-slot="map-hover-plate"]');
      expect(plate).toHaveTextContent('3 hazards here');
      expect(plate).toHaveTextContent('Pressure ridge, Open water / lead, Ridge crossing');
    });

    it('its plate says what the mark is now, once a zoom has parted them or brought them back', () => {
      const { map } = crowded();
      const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
      fireEvent.pointerEnter(one(), { pointerType: 'mouse' });
      act(() => map.zoom(100_000));
      act(() => map.rest());
      expect(plate()).toHaveTextContent('Pressure ridge');
      expect(plate()).not.toHaveTextContent('hazards here');
      // Its small print, too: that was of the three.
      expect(plate()).not.toHaveTextContent('Ridge crossing');
      act(() => map.zoom(100));
      act(() => map.rest());
      expect(plate()).toHaveTextContent('3 hazards here');
      expect(plate()).toHaveTextContent('Pressure ridge, Open water / lead, Ridge crossing');
    });

    it('its plate goes when what it’s of comes off the map', () => {
      const { redraw } = crowded();
      const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
      fireEvent.pointerEnter(one(), { pointerType: 'mouse' });
      expect(plate()).toBeInTheDocument();
      redraw({ hazards: [hazard({ id: 'far', lng: 8 })] });
      expect(plate()).toBeNull();
    });

    it('its plate goes with the press that takes the map in, and isn’t put back where it stops', () => {
      const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
      const { map, onChooseHazard } = crowded({
        hazards: [hazard({ id: 'one' }), hazard({ id: 'two', lng: 5.05 })],
      });
      const mark = () =>
        screen.getByRole('button', { name: /^2 hazards in this part of the lake/ });
      // Pointed at, pressed and focused, as a mouse does it.
      fireEvent.pointerEnter(mark(), { pointerType: 'mouse' });
      act(() => mark().focus());
      expect(plate()).toHaveTextContent('2 hazards in this part of the lake');
      fireEvent.click(mark(), { detail: 1, clientX: 500, clientY: 500 });
      expect(onChooseHazard).toHaveBeenCalledOnce();
      expect(plate()).toBeNull();
      act(() => map.zoom(110));
      act(() => map.rest());
      expect(plate()).toBeNull();
      // Pointed at again, it says what it is.
      fireEvent.pointerEnter(mark(), { pointerType: 'mouse' });
      expect(plate()).toHaveTextContent('2 hazards in this part of the lake');
    });

    it('nor does the mark that takes the focus over, when the zoom puts them together the other way', () => {
      const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
      const { redraw } = crowded({
        hazards: [hazard({ id: 'one' }), hazard({ id: 'two', lng: 5.05 })],
      });
      const mark = () => screen.getByRole('button', { name: /^2 hazards/ });
      act(() => mark().focus());
      fireEvent.click(mark(), { detail: 1, clientX: 500, clientY: 500 });
      redraw({ selectedHazardId: mark().dataset.pin === 'one' ? 'two' : 'one' });
      expect(mark()).toHaveFocus();
      expect(plate()).toBeNull();
    });

    it('is the open one’s, on that one’s own point, when one of them is open', () => {
      const { redraw } = crowded();
      expect(one()).not.toHaveAttribute('aria-current');
      // Opened by the pin that was folded into it.
      redraw({ selectedHazardId: 'folded' });
      expect(one()).toHaveAttribute('aria-current', 'true');
      expect(one()).toHaveAttribute('data-pin', 'water');
      expect(one().style.transform).toBe('translate(483px, 483px)');
    });

    it('comes apart as the map zooms in, and keeps the focus as it closes up again', () => {
      const { map } = crowded();
      const near = map.project;
      map.project = ([lng, lat]) => ({
        x: 500 + (lng - 5) * 100_000,
        y: 500 + (lat - 5) * 100_000,
      });
      act(() => map.pan(0));
      // The two on one point are still one; the ridge is thirty px off.
      const ridge = screen.getByRole('button', { name: 'Hazard: Pressure ridge' });
      expect(ridge.style.transform).toBe('translate(513px, 483px)');
      expect(screen.getByRole('button', { name: /2 hazards here/ })).toBeInTheDocument();
      const water = screen.getByRole('button', { name: /2 hazards here/ });
      act(() => water.focus());
      map.project = near;
      act(() => map.pan(0));
      expect(water).not.toBeVisible();
      expect(one()).toHaveFocus();
    });

    it('side by side where that’s only a few meters', () => {
      const { map } = fakeMap();
      // Zoomed in as far as the map goes: about a fifth of a meter to a px.
      map.project = ([lng, lat]) => ({
        x: 500 + (lng - 5) * 500_000,
        y: 500 + (lat - 5) * 500_000,
      });
      const onOpenHazard = vi.fn();
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[hazard({ id: 'water' }), hazard({ id: 'thin', hazardType: 'thin_ice' })]}
          onOpenHazard={onOpenHazard}
          onChooseHazard={vi.fn()}
        />,
      );
      const water = screen.getByRole('button', { name: 'Hazard: Open water / lead' });
      const thin = screen.getByRole('button', { name: 'Hazard: Thin ice' });
      expect(water.style.transform).toBe('translate(466px, 483px)');
      expect(thin.style.transform).toBe('translate(500px, 483px)');
      fireEvent.click(thin);
      expect(onOpenHazard).toHaveBeenCalledWith('thin');
    });
  });

  it('marks a group as the open one when any report in it is open', () => {
    const { map } = fakeMap();
    const drawn = (selectedHazardId: string) => (
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[hazard({ id: 'first', memberIds: ['first', 'second'] })]}
        selectedHazardId={selectedHazardId}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />
    );
    const { rerender } = render(drawn('second'));
    expect(screen.getByRole('button')).toHaveAttribute('aria-current', 'true');
    rerender(drawn('another'));
    expect(screen.getByRole('button')).not.toHaveAttribute('aria-current');
  });

  it('names a hazard type it doesn’t know plainly', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[hazard({ id: 'h', hazardType: 'mystery' })]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Hazard: Hazard' })).toBeInTheDocument();
  });

  it('shows a put-in’s name on hover, in the one hover plate', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[
          { id: 'p', lng: 2, lat: 2, name: 'Shakoma Beach' },
          { id: 'q', lng: 1, lat: 1 },
        ]}
        hazards={[]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    fireEvent.pointerEnter(screen.getByRole('img', { name: 'Put-in: Shakoma Beach' }));
    expect(screen.getByText('Shakoma Beach')).toBeInTheDocument();
    fireEvent.pointerLeave(screen.getByRole('img', { name: 'Put-in: Shakoma Beach' }));
    expect(screen.queryByText('Shakoma Beach')).toBeNull();
    // A nameless marker answers too. It used to answer with nothing at all, which on a lake where
    // most launches are unnamed (Mascoma: five, two named) read as half the pins being broken.
    fireEvent.pointerEnter(screen.getByRole('img', { name: 'Put-in' }));
    expect(screen.getByText('Unnamed')).toBeInTheDocument();
  });

  it('shows a hazard’s own line on hover — the pins that most need a word before a click', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[hazard({ id: 'h', hazardType: 'open_water' })]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    const mark = screen.getByRole('button', { name: /^Hazard: / });
    fireEvent.pointerEnter(mark);
    expect(screen.getByText('Hazard')).toBeInTheDocument();
    expect(screen.getByText('Open water / lead')).toBeInTheDocument();
    fireEvent.pointerLeave(mark);
    expect(screen.queryByText('Open water / lead')).toBeNull();
  });

  it('an unconfirmed hazard says so, and never that it is probably fine (D3)', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[hazard({ id: 'h', hazardType: 'open_water', provisional: true })]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    fireEvent.pointerEnter(screen.getByRole('button', { name: /^Hazard: / }));
    const plate = document.querySelector('[data-slot="map-hover-plate"]') as HTMLElement;
    expect(plate.textContent).toContain('Not yet confirmed');
    expect(plate.textContent).not.toMatch(/safe|fine|clear|ok\b/i);
  });

  it('the plate opens on keyboard focus too — a hazard mark is a button', () => {
    const { map } = fakeMap();
    render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[hazard({ id: 'h' })]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    const mark = screen.getByRole('button', { name: /^Hazard: / });
    fireEvent.keyDown(document.body, { key: 'Tab' });
    fireEvent.focus(mark);
    expect(document.querySelector('[data-slot="map-hover-plate"]')).not.toBeNull();
    fireEvent.blur(mark);
    expect(document.querySelector('[data-slot="map-hover-plate"]')).toBeNull();
  });

  it('a plate goes with the page it was on, and doesn’t come back with the focus a closing card hands over', () => {
    const { map } = fakeMap();
    const on = (page: string) => (
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        // Two on one spot: one mark, that says there are two hazards here.
        hazards={[hazard({ id: 'a' }), hazard({ id: 'b' })]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
        page={page}
      />
    );
    const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
    const { rerender } = render(on('/report/r1'));
    const mark = screen.getByRole('button', { name: /^2 hazards/ });
    fireEvent.pointerEnter(mark, { pointerType: 'mouse' });
    expect(plate()).toHaveTextContent('2 hazards');
    rerender(on('/hazard/a'));
    expect(plate()).toBeNull();
    // Waiting for the map to stop, it doesn't outlive its page either.
    fireEvent.pointerEnter(mark, { pointerType: 'mouse' });
    act(() => map.pan(40));
    rerender(on('/report/r1'));
    act(() => map.rest());
    expect(plate()).toBeNull();
    // The card's Escape, or the press of its way back, and then the focus.
    fireEvent.keyDown(document.body, { key: 'Tab' });
    for (const closes of [
      () => fireEvent.keyDown(document.body, { key: 'Escape' }),
      () => fireEvent.pointerDown(document.body),
    ]) {
      closes();
      act(() => mark.focus());
      expect(plate()).toBeNull();
      act(() => mark.blur());
    }
  });

  describe('going to a mark that can’t be seen', () => {
    const DOCK = { left: 940, top: 0, right: 1000, bottom: 300 };
    const setup = () => {
      const { map } = fakeMap();
      const panBy = vi.fn();
      const isMoving = vi.fn(() => false);
      Object.assign(map, { panBy, isMoving });
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[
            hazard({ id: 'here' }),
            hazard({ id: 'off', lng: 13, lat: 4 }),
            hazard({ id: 'under', lng: 9.6, lat: 1 }),
          ]}
          covers={() => [DOCK]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      const mark = (id: string) => document.querySelector(`[data-pin="${id}"]`) as HTMLElement;
      return { map, panBy, isMoving, mark };
    };

    it('by a key, the map slides to it, clear of what lies over the map', () => {
      const { panBy, mark } = setup();
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => mark('here').focus());
      expect(panBy).not.toHaveBeenCalled();
      act(() => mark('off').focus());
      expect(panBy).toHaveBeenLastCalledWith([340, 0]);
      act(() => mark('under').focus());
      expect(panBy).toHaveBeenLastCalledWith([48, 0]);
    });

    it('handed back the focus by a card that closes, the map stays where it is', () => {
      const { panBy, mark } = setup();
      fireEvent.pointerDown(document.body);
      act(() => mark('off').focus());
      expect(panBy).not.toHaveBeenCalled();
    });

    it('zooming out until the one in focus goes in with another moves nothing else', () => {
      const { map } = fakeMap();
      const panBy = vi.fn();
      Object.assign(map, { panBy, isMoving: () => false });
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[
            hazard({ id: 'worse', lng: 0.3, lat: 5 }),
            hazard({ id: 'mine', lng: 0.9, lat: 5, tone: 'healing' }),
          ]}
          covers={() => [{ left: 0, top: 0, right: 12, bottom: 800 }]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      const mark = (id: string) => document.querySelector(`[data-pin="${id}"]`) as HTMLElement;
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => mark('mine').focus());
      act(() => map.zoom(10));
      expect(mark('worse')).toHaveFocus();
      expect(panBy).not.toHaveBeenCalled();
    });

    it('waits for a map that’s on its way somewhere, and then only for the one still in focus', () => {
      const { map, panBy, isMoving, mark } = setup();
      isMoving.mockReturnValue(true);
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => mark('off').focus());
      act(() => mark('under').focus());
      expect(panBy).not.toHaveBeenCalled();
      act(() => map.rest());
      expect(panBy).toHaveBeenCalledExactlyOnceWith([48, 0]);
      // In plain view as the last slide began, and off the edge by its end: the map goes back for it.
      panBy.mockClear();
      act(() => mark('here').focus());
      expect(panBy).not.toHaveBeenCalled();
      act(() => map.pan(-700));
      act(() => map.rest());
      expect(panBy).toHaveBeenCalledExactlyOnceWith([-240, 0]);
      act(() => map.pan(700));
      // Its own slide is no move to wait for: the next one takes over from it.
      act(() => mark('off').focus());
      expect(panBy).toHaveBeenLastCalledWith([340, 0]);
      // Once that has ended, somebody else's is.
      act(() => map.pan(-340));
      isMoving.mockReturnValue(false);
      act(() => map.rest());
      act(() => map.pan(340));
      isMoving.mockReturnValue(true);
      panBy.mockClear();
      act(() => mark('under').focus());
      act(() => mark('under').blur());
      act(() => map.rest());
      expect(panBy).not.toHaveBeenCalled();
    });
  });

  describe('a plate over a map that moves under it', () => {
    const plateOf = () => document.querySelector<HTMLElement>('[data-slot="map-hover-plate"]');
    const setup = () => {
      const { map } = fakeMap();
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[hazard({ id: 'a' }), hazard({ id: 'b', lng: 7, hazardType: 'pressure_ridge' })]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      const [a, b] = screen.getAllByRole('button') as [HTMLElement, HTMLElement];
      return { map, a, b };
    };

    it('comes off as the map goes, and is back on its mark where it stops', () => {
      const { map, a } = setup();
      fireEvent.pointerEnter(a, { pointerType: 'mouse' });
      const was = Number.parseFloat(plateOf()?.style.left ?? '');
      act(() => map.pan(40));
      expect(plateOf()).toBeNull();
      act(() => map.pan(20));
      act(() => map.rest());
      expect(plateOf()).toHaveTextContent('Open water / lead');
      expect(Number.parseFloat(plateOf()?.style.left ?? '')).toBe(was + 60);
    });

    it('stays off once the pointer has left the mark', () => {
      const { map, a } = setup();
      fireEvent.pointerEnter(a, { pointerType: 'mouse' });
      act(() => map.pan(40));
      fireEvent.pointerLeave(a, { pointerType: 'mouse' });
      act(() => map.rest());
      expect(plateOf()).toBeNull();
    });

    it('is the mark’s the pointer came to since', () => {
      const { map, a, b } = setup();
      fireEvent.pointerEnter(a, { pointerType: 'mouse' });
      act(() => map.pan(40));
      fireEvent.pointerEnter(b, { pointerType: 'mouse' });
      act(() => map.rest());
      expect(plateOf()).toHaveTextContent('Pressure ridge');
    });
  });

  it('over imagery, fades the one hazard the mouse rests on, and only then', () => {
    const { map } = fakeMap();
    const props = {
      map,
      labels: [],
      putIns: [],
      hazards: [hazard({ id: 'a' }), hazard({ id: 'b', lng: 7, hazardType: 'pressure_ridge' })],
      onOpenHazard: vi.fn(),
      onChooseHazard: vi.fn(),
    };
    const { rerender } = render(<MapMarksLayer {...props} />);
    const [a, b] = screen.getAllByRole('button') as [HTMLElement, HTMLElement];
    const faded = () => screen.getAllByRole('button').filter((el) => el.hasAttribute('data-peek'));

    // No picture up: a hover is only a hover, the mark stays at full strength.
    fireEvent.pointerEnter(a, { pointerType: 'mouse' });
    expect(faded()).toEqual([]);

    // The picture comes up under a resting mouse: that mark fades, and eases while it does.
    rerender(<MapMarksLayer {...props} imagery />);
    expect(faded()).toEqual([a]);
    expect(a.className).toContain('opacity-35');
    expect(a.className).toContain('transition-opacity');
    expect(b.className).not.toContain('opacity-35');

    // Moving to the next mark hands the fade over — never two at once.
    fireEvent.pointerEnter(b, { pointerType: 'mouse' });
    fireEvent.pointerLeave(a, { pointerType: 'mouse' });
    expect(faded()).toEqual([b]);

    fireEvent.pointerLeave(b, { pointerType: 'mouse' });
    expect(faded()).toEqual([]);

    // Focus is inspecting the mark itself, and a tap opens it: neither fades it.
    act(() => a.focus());
    expect(faded()).toEqual([]);
    fireEvent.pointerEnter(a, { pointerType: 'touch' });
    expect(faded()).toEqual([]);
  });

  describe('a report’s thickness readings', () => {
    const readings = [
      { letter: 'A', text: '4″', said: '4″ (measured)', thin: false, inches: 4, lng: 5, lat: 5 },
      {
        letter: 'B',
        text: '1.5″',
        said: '1.5″ (estimated)',
        thin: true,
        inches: 1.5,
        lng: 7,
        lat: 5,
      },
    ];
    const draw = (over: Partial<Parameters<typeof MapMarksLayer>[0]> = {}) => {
      const { map, handlers } = fakeMap();
      const view = render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[]}
          readings={readings}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
          {...over}
        />,
      );
      return { map, handlers, ...view };
    };
    const tag = (name: string) => screen.getByRole('img', { name });

    it('are plates on their spots, in full to whoever hears them, and nothing to press', () => {
      const { map } = draw();
      const a = tag('Thickness reading A: 4″ (measured)');
      expect(a.style.transform).toBe('translate(500px, 500px)');
      expect(a).toHaveTextContent('A4″');
      expect(
        tag('Thickness reading B: 1.5″ (estimated)').querySelector('[data-thin]'),
      ).not.toBeNull();
      expect(screen.queryByRole('button')).toBeNull();
      expect(a.closest('.pointer-events-auto')).toBeNull();
      act(() => map.pan(50));
      expect(a.style.transform).toBe('translate(550px, 500px)');
    });

    it('lie under every hazard and put-in', () => {
      draw({ hazards: [hazard({ id: 'h1' })], putIns: [{ id: 'p', lng: 5, lat: 5 }] });
      const plates = document.querySelector('[data-slot="reading-tags"]') as HTMLElement;
      for (const slot of ['hazard', 'put-in'])
        expect(
          plates.compareDocumentPosition(
            document.querySelector(`[data-slot="${slot}"]`) as HTMLElement,
          ),
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('are out from under a hazard or a camera, wherever the map is moved to', () => {
      const clear = (hazards: HazardMarkModel[], cams: CamMarkModel[] = []) => {
        const placedReadings = { current: [] as readonly PlacedTag[] };
        const { map, unmount } = draw({ hazards, cams, placedReadings });
        act(() => map.pan(40));
        const { box } = placedReadings.current.find(({ id }) => id === 'A') as PlacedTag;
        unmount();
        return box;
      };
      // Straight over its spot, where its plate goes with nothing in the way.
      const alone = clear([]);
      const middle = { x: (alone.left + alone.right) / 2, y: (alone.top + alone.bottom) / 2 };
      expect(middle.x).toBe(540);
      const mark = boxAround(middle, 10);
      const there = { lng: 5, lat: middle.y / 100 };
      for (const over of [
        clear([hazard({ id: 'h1', ...there })]),
        clear([], [{ id: 'c1', ...there, off: false, cams: [] }]),
      ]) {
        const meets =
          over.left < mark.right &&
          mark.left < over.right &&
          over.top < mark.bottom &&
          mark.top < over.bottom;
        expect(meets).toBe(false);
      }
    });

    it('are no longer there to press once the report closes', () => {
      const placedReadings = { current: [] as readonly PlacedTag[] };
      const { rerender, map } = draw({ placedReadings });
      expect(placedReadings.current).toHaveLength(2);
      rerender(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[]}
          readings={[]}
          placedReadings={placedReadings}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      expect(placedReadings.current).toEqual([]);
    });

    it('keep a lake’s name off them, and leave nothing listening', () => {
      const { handlers, unmount } = draw({
        labels: [label({ id: 'Covering', anchor: { lng: 5, lat: 4.8 } })],
      });
      expect(node('Covering').style.visibility).toBe('hidden');
      unmount();
      expect([...handlers.values()].every((heard) => heard.size === 0)).toBe(true);
    });
  });

  describe('a report’s photos', () => {
    const pins = [
      { id: 'f1', n: 1, lng: 5, lat: 5, also: [2] },
      { id: 'f2', n: 2, lng: 5, lat: 5, also: [1] },
      { id: 'f3', n: 3, lng: 7, lat: 5, also: [] },
    ];
    it('on a spot with two others, its name says so', () => {
      const three = [{ id: 'f1', n: 1, lng: 5, lat: 5, also: [2, 3] }];
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[]}
          hazards={[]}
          photos={three}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      expect(screen.getByRole('button')).toHaveAccessibleName(
        'Open photo number 1, on the same spot as numbers 2 and 3',
      );
    });

    const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
    const draw = (hazards: HazardMarkModel[] = []) => {
      const onOpenPhoto = vi.fn();
      const onOpenHazard = vi.fn();
      const onChooseHazard = vi.fn();
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[]}
          hazards={hazards}
          photos={pins}
          onOpenPhoto={onOpenPhoto}
          onOpenHazard={onOpenHazard}
          onChooseHazard={onChooseHazard}
        />,
      );
      const pin = (id: string) => document.querySelector(`[data-pin="${id}"]`) as HTMLElement;
      return { onOpenPhoto, onOpenHazard, onChooseHazard, pin };
    };

    it('are pins on their spots that say what they open, the first of two on a spot on top', () => {
      const { pin } = draw();
      expect(pin('f3')).toHaveAccessibleName('Open photo number 3');
      expect(pin('f3').style.transform).toBe('translate(683px, 483px)');
      expect(pin('f1')).toHaveAccessibleName('Open photo number 1, on the same spot as number 2');
      expect(Number(pin('f1').style.zIndex)).toBeGreaterThan(Number(pin('f2').style.zIndex));
    });

    it('open by a mouse and by a key, each its own', () => {
      const { onOpenPhoto, pin } = draw();
      fireEvent.pointerEnter(pin('f1'), { pointerType: 'mouse' });
      expect(plate()).toHaveTextContent('Numbers 1 and 2');
      fireEvent.click(pin('f1'), { detail: 1, clientX: 500, clientY: 500 });
      expect(onOpenPhoto).toHaveBeenLastCalledWith('f1', pin('f1'));
      // Its name doesn't wait over the map for the viewer to close.
      expect(plate()).toBeNull();
      fireEvent.click(pin('f2'), { detail: 0 });
      expect(onOpenPhoto).toHaveBeenLastCalledWith('f2', pin('f2'));
    });

    it('a mouse on two that touch means the one whose middle it’s nearest, in its name and its press', () => {
      const onOpenPhoto = vi.fn();
      // 16 px apart, and the third is drawn over the fourth, its box past the fourth's middle.
      const close = [
        { id: 'f3', n: 3, lng: 5, lat: 5, also: [] },
        { id: 'f4', n: 4, lng: 5.16, lat: 5, also: [] },
      ];
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[]}
          hazards={[]}
          photos={close}
          onOpenPhoto={onOpenPhoto}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      const over = document.querySelector('[data-pin="f3"]') as HTMLElement;
      const at = (clientX: number) => ({ pointerType: 'mouse', clientX, clientY: 500 });
      fireEvent.pointerEnter(over, at(516));
      expect(plate()).toHaveTextContent('Number 4');
      fireEvent.pointerMove(over, at(502));
      expect(plate()).toHaveTextContent('Number 3');
      fireEvent.click(over, { detail: 1, clientX: 516, clientY: 500 });
      expect(onOpenPhoto).toHaveBeenLastCalledWith('f4', document.querySelector('[data-pin="f4"]'));
      forgetPress();
      fireEvent.click(over, { detail: 1, clientX: 507, clientY: 500 });
      expect(onOpenPhoto).toHaveBeenLastCalledWith('f3', over);
    });

    it('a mouse left lying on the map takes nothing from the one a key goes to', () => {
      const { pin } = draw([hazard({ id: 'h', lng: 1, lat: 1 })]);
      const at = { pointerType: 'mouse', clientX: 500, clientY: 500 };
      fireEvent.pointerMove(pin('f1'), at);
      fireEvent.pointerEnter(pin('f1'), at);
      expect(plate()).toHaveTextContent('Numbers 1 and 2');
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => pin('f3').focus());
      expect(plate()).toHaveTextContent('Number 3');
      // The map slides to it, and others go by under the mouse.
      fireEvent.pointerLeave(pin('f1'), at);
      for (const id of ['h', 'f2']) {
        fireEvent.pointerEnter(pin(id), at);
        expect(plate()).toHaveTextContent('Number 3');
        fireEvent.pointerLeave(pin(id), at);
        expect(plate()).toHaveTextContent('Number 3');
      }
      // Moved, it points again, at whatever had slid under it.
      fireEvent.pointerEnter(pin('h'), at);
      fireEvent.pointerMove(pin('h'), at);
      expect(plate()).toHaveTextContent('Number 3');
      fireEvent.pointerMove(pin('h'), { ...at, clientX: 501 });
      expect(plate()).toHaveTextContent('Open water');
      fireEvent.pointerMove(pin('f1'), { ...at, clientX: 502 });
      expect(plate()).toHaveTextContent('Numbers 1 and 2');
    });

    it('a drag that began on one keeps its name away', () => {
      const { pin } = draw();
      const at = { pointerType: 'mouse', clientX: 700, clientY: 500 };
      fireEvent.pointerMove(pin('f3'), { ...at, buttons: 1 });
      expect(plate()).toBeNull();
      fireEvent.pointerMove(pin('f3'), at);
      expect(plate()).toHaveTextContent('Number 3');
    });

    it('say their number to a key that comes to them', () => {
      const { pin } = draw();
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => pin('f3').focus());
      expect(plate()).toHaveTextContent('Number 3');
      act(() => pin('f3').blur());
      expect(plate()).toBeNull();
    });

    it('a mouse on one from skaters’ reports is told so, as a finger is (D758)', () => {
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[
            { id: 'r', lng: 2, lat: 2, name: 'South side launch', fromReports: true },
            { id: 's', lng: 1, lat: 1, name: 'Far ramp' },
          ]}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      const point = (name: string) =>
        fireEvent.pointerEnter(screen.getByRole('img', { name }), { pointerType: 'mouse' });
      point('Put-in: South side launch');
      expect(document.querySelector('[data-slot="map-hover-plate"]')).toHaveTextContent(
        /South side launch\s*From skaters’ reports$/,
      );
      point('Put-in: Far ramp');
      expect(document.querySelector('[data-slot="map-hover-plate"]')).toHaveTextContent(
        /^Put-in\s*Far ramp$/,
      );
    });

    describe('under a finger', () => {
      const wasMedia = window.matchMedia;
      beforeEach(() => {
        window.matchMedia = ((query: string) => ({
          ...wasMedia(query),
          matches: query === '(pointer: coarse)',
          addEventListener: () => {},
          removeEventListener: () => {},
        })) as typeof window.matchMedia;
      });
      afterEach(() => {
        window.matchMedia = wasMedia;
      });
      const press = (el: HTMLElement, x: number) =>
        fireEvent.click(el, { detail: 1, clientX: x, clientY: 500 });

      it('of two on a spot, the one on top is the one that opens, whichever way the finger leans', () => {
        const { onOpenPhoto, pin } = draw();
        press(pin('f1'), 520);
        expect(onOpenPhoto).toHaveBeenLastCalledWith('f1', pin('f1'));
        forgetPress();
        // The second is over it while it has the focus.
        press(pin('f2'), 480);
        expect(onOpenPhoto).toHaveBeenLastCalledWith('f2', pin('f2'));
      });

      it('a press on any of a hazard is the hazard’s, its corner and a number’s edge too (D3)', () => {
        const at = (el: HTMLElement, clientX: number, clientY: number) =>
          fireEvent.click(el, { detail: 1, clientX, clientY });
        // 16 px across and down from the third photo: its corner is nearer the photo's middle than its own.
        const one = draw([hazard({ id: 'h', lng: 7.16, lat: 5.16 })]);
        at(one.pin('h'), 707, 507);
        expect(one.onOpenHazard).toHaveBeenCalledExactlyOnceWith('h');
        expect(one.onOpenPhoto).not.toHaveBeenCalled();
        cleanup();
        forgetPress();
        // Two on one spot: one mark, with the edge of another behind it.
        const two = draw([
          hazard({ id: 'h', lng: 7.2, lat: 5 }),
          hazard({ id: 'i', lng: 7.2, lat: 5 }),
        ]);
        at(two.pin('h'), 708, 500);
        expect(two.onChooseHazard).toHaveBeenCalledOnce();
        expect(two.onOpenPhoto).not.toHaveBeenCalled();
        cleanup();
        forgetPress();
        // On a number's edge, with another hazard's middle nearer: no photo's either.
        const three = draw([
          hazard({ id: 'h', lng: 6.86, lat: 4.86 }),
          hazard({ id: 'i', lng: 6.86, lat: 4.86 }),
          hazard({ id: 'j', lng: 7.14, lat: 5.04 }),
        ]);
        at(three.pin('j'), 700, 500);
        expect(three.onOpenPhoto).not.toHaveBeenCalled();
      });

      it('a press near a hazard is the hazard’s, unless it’s on a photo and not on the hazard (D3)', () => {
        // 16 px from the third photo, and drawn over it.
        const { onOpenPhoto, onOpenHazard, pin } = draw([hazard({ id: 'h', lng: 7.16, lat: 5 })]);
        press(pin('h'), 707);
        expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('h');
        forgetPress();
        press(pin('h'), 740);
        expect(onOpenHazard).toHaveBeenCalledTimes(2);
        forgetPress();
        press(pin('h'), 698);
        expect(onOpenHazard).toHaveBeenCalledTimes(2);
        expect(onOpenPhoto).toHaveBeenCalledExactlyOnceWith('f3', pin('f3'));
      });
    });
  });

  describe('under a finger', () => {
    const wasMedia = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({
        ...wasMedia(query),
        matches: query === '(pointer: coarse)',
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as typeof window.matchMedia;
    });
    afterEach(() => {
      window.matchMedia = wasMedia;
    });

    /** Where a mark's center is, from the transform that put its box there. */
    const centerOf = (el: Element) => {
      const [x, y] = ((el as HTMLElement).style.transform.match(/-?[\d.]+/g) ?? []).map(Number);
      return { clientX: (x ?? 0) + 17, clientY: (y ?? 0) + 17 };
    };
    /**
     * What a tap sends: the finger's arrival, its press and leaving, then the focus and the click.
     * `el` is what the browser hit; the finger is at its center unless `at` says where.
     */
    const tap = (el: Element, at = centerOf(el)) => {
      for (const type of ['pointerEnter', 'pointerDown', 'pointerUp', 'pointerLeave'] as const) {
        fireEvent[type](el, { pointerType: 'touch', ...at });
      }
      // The browser focuses what it hit, unless the press said not to.
      if (fireEvent.mouseDown(el, at)) act(() => (el as HTMLElement).focus());
      fireEvent.click(el, { detail: 1, ...at });
    };
    const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
    const putIns = [
      { id: 'p', lng: 2, lat: 2, name: 'Shakoma Beach', opens: true },
      { id: 'q', lng: 1, lat: 1, opens: true },
    ];

    it('one with no card on Getting there never says a second tap opens it, and it doesn’t (D745)', () => {
      const onOpenPutIn = vi.fn();
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[
            { id: 'r', lng: 2, lat: 2, name: 'South side launch', fromReports: true },
            { id: 's', lng: 1, lat: 1, name: 'Far ramp' },
          ]}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
          onOpenPutIn={onOpenPutIn}
        />,
      );
      const spot = screen.getByRole('button', { name: 'Put-in: South side launch' });
      for (const _ of ['first', 'second']) {
        tap(spot);
        expect(plate()).toHaveTextContent('From skaters’ reports');
        expect(plate()).not.toHaveTextContent('Tap again');
      }
      // A launch off the bay that's open: its name, and nothing it can't do.
      tap(screen.getByRole('button', { name: 'Put-in: Far ramp' }));
      expect(plate()).toHaveTextContent(/^Put-in\s*Far ramp$/);
      expect(onOpenPutIn).not.toHaveBeenCalled();
    });

    it('says a mark stands for several launches, under a mouse and a finger alike', () => {
      const together = '3 launches here';
      const layer = (opens: boolean) => (
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[{ id: 'd', lng: 2, lat: 2, name: 'Alton Bay launch', together, opens }]}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
          onOpenPutIn={vi.fn()}
        />
      );
      const { unmount } = render(layer(true));
      const docks = screen.getByRole('button', { name: /^Put-in: Alton Bay launch/ });
      fireEvent.pointerEnter(docks, { pointerType: 'mouse' });
      expect(plate()).toHaveTextContent(/Alton Bay launch\s*3 launches here$/);
      fireEvent.pointerLeave(docks, { pointerType: 'mouse' });
      tap(docks);
      expect(plate()).toHaveTextContent('3 launches here · Tap again for getting there');
      unmount();
      forgetPress();
      // One with no card to open says only what it is.
      render(layer(false));
      tap(screen.getByRole('button', { name: /^Put-in: Alton Bay launch/ }));
      expect(plate()).toHaveTextContent(/Alton Bay launch\s*3 launches here$/);
    });

    it('a tap on a put-in shows its name until the next one, and a second tap opens it', () => {
      const { map } = fakeMap();
      const onOpenPutIn = vi.fn();
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={putIns}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
          onOpenPutIn={onOpenPutIn}
        />,
      );
      const beach = screen.getByRole('button', { name: 'Put-in: Shakoma Beach' });
      tap(beach);
      expect(plate()).toHaveTextContent('Shakoma Beach');
      expect(plate()).toHaveTextContent('Tap again for getting there');
      expect(onOpenPutIn).not.toHaveBeenCalled();
      // Another one takes the plate over: a first tap, not a second.
      tap(screen.getByRole('button', { name: 'Put-in' }));
      expect(plate()).toHaveTextContent('Unnamed');
      expect(onOpenPutIn).not.toHaveBeenCalled();
      tap(beach);
      tap(beach);
      expect(onOpenPutIn).toHaveBeenCalledExactlyOnceWith(putIns[0]);
      expect(plate()).toBeNull();
    });

    it('a finger that slid the map a little as it tapped still has its second tap', () => {
      const { map } = fakeMap();
      const onOpenPutIn = vi.fn();
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={putIns}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
          onOpenPutIn={onOpenPutIn}
        />,
      );
      const beach = screen.getByRole('button', { name: 'Put-in: Shakoma Beach' });
      tap(beach);
      act(() => map.pan(4));
      expect(plate()).toHaveTextContent('Shakoma Beach');
      tap(beach);
      expect(onOpenPutIn).toHaveBeenCalledExactlyOnceWith(putIns[0]);
    });

    it('a put-in keeps its place as the pointer turns from a mouse to a finger', () => {
      let coarse = false;
      const heard = new Set<() => void>();
      window.matchMedia = ((query: string) => ({
        ...wasMedia(query),
        matches: coarse && query === '(pointer: coarse)',
        addEventListener: (_: string, tell: () => void) => heard.add(tell),
        removeEventListener: (_: string, tell: () => void) => heard.delete(tell),
      })) as unknown as typeof window.matchMedia;
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={putIns}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      expect(screen.getByRole('img', { name: 'Put-in: Shakoma Beach' })).toBeInTheDocument();
      coarse = true;
      act(() => {
        for (const tell of heard) tell();
      });
      const beach = screen.getByRole('button', { name: 'Put-in: Shakoma Beach' });
      expect(beach.style.transform).toBe('translate(183px, 183px)');
    });

    it('a key shows a put-in’s name and then opens it too: it has no finger to tap again', () => {
      const onOpenPutIn = vi.fn();
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={putIns}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
          onOpenPutIn={onOpenPutIn}
        />,
      );
      const beach = screen.getByRole('button', { name: 'Put-in: Shakoma Beach' });
      fireEvent.click(beach, { detail: 0 });
      expect(plate()).toHaveTextContent('Tap again for getting there');
      expect(onOpenPutIn).not.toHaveBeenCalled();
      fireEvent.click(beach, { detail: 0 });
      expect(onOpenPutIn).toHaveBeenCalledExactlyOnceWith(putIns[0]);
    });

    describe('where marks crowd, and each one’s room is over its neighbor’s', () => {
      // 30 px apart: `far` is drawn last, so the browser gives it all of the overlap.
      const crowd = [
        hazard({ id: 'mine', lng: 5, lat: 5, hazardType: 'pressure_ridge' }),
        hazard({ id: 'far', lng: 5.3, lat: 5 }),
      ];
      const crowded = (over: Partial<Parameters<typeof MapMarksLayer>[0]> = {}) => {
        const { map } = fakeMap();
        const onOpenHazard = vi.fn();
        const onOpenPutIn = vi.fn();
        render(
          <MapMarksLayer
            map={map}
            labels={[]}
            putIns={[]}
            hazards={crowd}
            onOpenHazard={onOpenHazard}
            onChooseHazard={vi.fn()}
            onOpenPutIn={onOpenPutIn}
            {...over}
          />,
        );
        return { onOpenHazard, onOpenPutIn };
      };
      const far = () => screen.getByRole('button', { name: 'Hazard: Open water / lead' });
      const mine = () => screen.getByRole('button', { name: 'Hazard: Pressure ridge' });

      it('a tap opens the nearest, whichever the browser says it hit', () => {
        const { onOpenHazard } = crowded();
        tap(far(), { clientX: 506, clientY: 500 });
        expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('mine');
        // …and it's the nearest that's focused, never the neighbor.
        expect(mine()).toHaveFocus();
        // Later than a double tap's second would be.
        const later = vi
          .spyOn(Event.prototype, 'timeStamp', 'get')
          .mockReturnValue(Number.MAX_SAFE_INTEGER);
        onTestFinished(() => later.mockRestore());
        tap(far(), { clientX: 524, clientY: 500 });
        expect(onOpenHazard).toHaveBeenLastCalledWith('far');
        // Its page says what it is: nothing would put a name away over it.
        expect(plate()).toBeNull();
      });

      it('names the nearest while the finger is still down', () => {
        crowded();
        fireEvent.pointerEnter(far(), { pointerType: 'touch', clientX: 506, clientY: 500 });
        expect(plate()).toHaveTextContent('Pressure ridge');
      });

      it('a put-in beside a hazard takes both its taps, though the hazard is over it', () => {
        const beside = { id: 'p', lng: 4.7, lat: 5, name: 'Shakoma Beach', opens: true };
        const { onOpenHazard, onOpenPutIn } = crowded({ putIns: [beside] });
        const at = { clientX: 480, clientY: 500 };
        tap(mine(), at);
        expect(plate()).toHaveTextContent('Shakoma Beach');
        tap(mine(), at);
        expect(onOpenPutIn).toHaveBeenCalledExactlyOnceWith(beside);
        expect(onOpenHazard).not.toHaveBeenCalled();
      });

      describe.each([
        ['on its middle', { clientX: 500, clientY: 500 }],
        ['low on it, nearer the put-in', { clientX: 500, clientY: 509 }],
        ['on its corner', { clientX: 509, clientY: 509 }],
      ])('a hazard over a put-in, pressed %s', (_where, at) => {
        // 6 px below the hazard's middle: what a launch and the ice beside it come to, a lake framed.
        const under = { id: 'p', lng: 5, lat: 5.06, name: 'Shakoma Beach' };
        it.each(['Hazard: Pressure ridge', 'Put-in: Shakoma Beach'])(
          'opens the hazard, whichever the browser says it hit: %s',
          (name) => {
            const { onOpenHazard, onOpenPutIn } = crowded({ putIns: [under] });
            tap(screen.getByRole('button', { name }), at);
            expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('mine');
            expect(onOpenPutIn).not.toHaveBeenCalled();
            expect(plate()).toBeNull();
          },
        );
      });

      it('a put-in under a hazard is still had past the hazard’s edge', () => {
        const under = { id: 'p', lng: 5, lat: 5.06, name: 'Shakoma Beach' };
        const { onOpenHazard } = crowded({ putIns: [under] });
        tap(mine(), { clientX: 500, clientY: 514 });
        expect(plate()).toHaveTextContent('Shakoma Beach');
        expect(onOpenHazard).not.toHaveBeenCalled();
      });

      it('a key opens the mark it’s on, with no point to measure from', () => {
        const { onOpenHazard } = crowded();
        fireEvent.click(far(), { detail: 0 });
        expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('far');
      });

      it('a mouse has no room to overlap: it opens what it points at', () => {
        window.matchMedia = wasMedia;
        const { onOpenHazard } = crowded();
        fireEvent.click(far(), { detail: 1, clientX: 514, clientY: 500 });
        expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('far');
      });
    });

    it('a press anywhere else, or the map moving, puts the name away', () => {
      const { map } = fakeMap();
      render(
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={putIns}
          hazards={[]}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />,
      );
      const beach = screen.getByRole('button', { name: 'Put-in: Shakoma Beach' });
      tap(beach);
      // Nowhere to go from here, so nothing says a second tap would.
      expect(plate()).not.toHaveTextContent('Tap again');
      fireEvent.pointerDown(document.body, { pointerType: 'touch' });
      expect(plate()).toBeNull();
      tap(beach);
      expect(plate()).not.toBeNull();
      act(() => map.pan(20));
      expect(plate()).toBeNull();
    });
  });

  describe('a hazard pressed twice in one go', () => {
    const twice = () => {
      const onOpenHazard = vi.fn();
      const elsewhere = vi.fn();
      render(
        <>
          <MapMarksLayer
            map={fakeMap().map}
            labels={[]}
            putIns={[]}
            hazards={[
              hazard({ id: 'a' }),
              hazard({ id: 'b', lng: 7, hazardType: 'pressure_ridge' }),
            ]}
            onOpenHazard={onOpenHazard}
            onChooseHazard={vi.fn()}
          />
          <button type="button" onClick={elsewhere}>
            Come up over it
          </button>
        </>,
      );
      const a = screen.getByRole('button', { name: 'Hazard: Open water / lead' });
      const b = screen.getByRole('button', { name: 'Hazard: Pressure ridge' });
      const over = screen.getByRole('button', { name: 'Come up over it' });
      return { onOpenHazard, elsewhere, a, b, over };
    };
    const at = (x: number, detail = 1) => ({ detail, clientX: x, clientY: 500 });

    it('opens once, whatever is under the second press by then', () => {
      const { onOpenHazard, elsewhere, a, b, over } = twice();
      fireEvent.click(a, at(500));
      for (const el of [a, b, over]) fireEvent.click(el, at(503, 2));
      expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('a');
      expect(elsewhere).not.toHaveBeenCalled();
    });

    it('keeps the plate of the one it opened, whatever slid under the second press', () => {
      const { a, b } = twice();
      const finger = (x: number) => ({ pointerType: 'touch', clientX: x, clientY: 500 });
      fireEvent.keyDown(document.body, { key: 'Tab' });
      act(() => a.focus());
      fireEvent.click(a, at(500));
      const plate = () => document.querySelector('[data-slot="map-hover-plate"]');
      expect(plate()).toHaveTextContent('Open water');
      fireEvent.pointerEnter(b, finger(503));
      fireEvent.pointerLeave(b, finger(503));
      expect(plate()).toHaveTextContent('Open water');
      // `fireEvent` says whether the press was left to the browser, which would focus the neighbor.
      expect(fireEvent.mouseDown(b, at(503, 2))).toBe(false);
      expect(a).toHaveFocus();
      // One further off is a press of its own.
      expect(fireEvent.mouseDown(b, at(700))).toBe(true);
      fireEvent.pointerEnter(b, finger(700));
      expect(plate()).toHaveTextContent('Pressure ridge');
      fireEvent.pointerLeave(b, finger(700));
    });

    it('is still a double, a slow one, where the map moved between the two', () => {
      const { map } = fakeMap();
      const onOpenHazard = vi.fn();
      const layer = (key: string) => (
        <MapMarksLayer
          key={key}
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[hazard({ id: 'a' }), hazard({ id: 'b', lng: 7 })]}
          onOpenHazard={onOpenHazard}
          onChooseHazard={vi.fn()}
        />
      );
      const { rerender } = render(layer('first'));
      const pin = (id: string) => document.querySelector(`[data-pin="${id}"]`) as HTMLElement;
      const now = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000);
      onTestFinished(() => now.mockRestore());
      fireEvent.click(pin('a'), at(500));
      // The page it opened took the marks down and put them back, `b` where `a` was.
      rerender(layer('again'));
      act(() => map.pan(-200));
      now.mockReturnValue(1700);
      fireEvent.click(pin('b'), at(500, 1));
      expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('a');
      now.mockReturnValue(2200);
      fireEvent.click(pin('b'), at(500, 1));
      expect(onOpenHazard).toHaveBeenLastCalledWith('b');
    });

    it('is still a double where only the mark moved, back to its place as it opened', () => {
      const { map } = fakeMap();
      const onOpenHazard = vi.fn();
      // Zoomed in to where two on one spot stand side by side, `c` a little past them.
      map.project = ([lng, lat]) => ({
        x: 500 + (lng - 5) * 500_000,
        y: 500 + (lat - 5) * 500_000,
      });
      const layer = (openId: string | null) => (
        <MapMarksLayer
          map={map}
          labels={[]}
          putIns={[]}
          hazards={[hazard({ id: 'a' }), hazard({ id: 'b' }), hazard({ id: 'c', lng: 5.0001 })]}
          selectedHazardId={openId}
          onOpenHazard={onOpenHazard}
          onChooseHazard={vi.fn()}
        />
      );
      const { rerender } = render(layer(null));
      const pin = (id: string) => document.querySelector(`[data-pin="${id}"]`) as HTMLElement;
      const now = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000);
      onTestFinished(() => now.mockRestore());
      expect(pin('b').style.transform).toBe('translate(500px, 483px)');
      fireEvent.click(pin('b'), at(517));
      rerender(layer('b'));
      expect(pin('b').style.transform).toBe('translate(483px, 483px)');
      now.mockReturnValue(1700);
      fireEvent.click(pin('c'), at(535));
      expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('b');
    });

    it('is a press of its own that late where nothing moved', () => {
      const { onOpenHazard, a, b } = twice();
      const now = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000);
      onTestFinished(() => now.mockRestore());
      fireEvent.click(a, at(500));
      now.mockReturnValue(1700);
      fireEvent.click(b, at(510));
      expect(onOpenHazard).toHaveBeenLastCalledWith('b');
    });

    it('but a press elsewhere, a key or a later one is its own', () => {
      const { onOpenHazard, elsewhere, a, b, over } = twice();
      const now = vi.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000);
      onTestFinished(() => now.mockRestore());
      fireEvent.click(a, at(500));
      fireEvent.click(over, at(503, 0));
      expect(elsewhere).toHaveBeenCalledOnce();
      fireEvent.click(b, at(700));
      expect(onOpenHazard).toHaveBeenLastCalledWith('b');
      now.mockReturnValue(1500);
      fireEvent.click(over, at(700));
      expect(elsewhere).toHaveBeenCalledTimes(2);
      // A key opens one with no point for a second press to be near.
      fireEvent.click(a, at(0, 0));
      fireEvent.click(over, at(0));
      expect(elsewhere).toHaveBeenCalledTimes(3);
    });
  });

  describe('a lake’s cameras', () => {
    const wasMedia = window.matchMedia;
    afterEach(() => {
      window.matchMedia = wasMedia;
    });
    const byFinger = () => {
      window.matchMedia = ((query: string) => ({
        ...wasMedia(query),
        matches: query === '(pointer: coarse)',
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as typeof window.matchMedia;
    };
    const placed = (id: string, off = false) => ({
      id,
      name: id,
      pin: { lat: 5, lng: 5 },
      facing: null,
      off,
      added: false,
    });
    const one = { id: 'Dock', lng: 5, lat: 5, off: false, cams: [placed('Dock')] };
    const draw = (
      over: Partial<React.ComponentProps<typeof MapMarksLayer>> = {},
      hazards: HazardMarkModel[] = [],
    ) => {
      const onOpenCams = vi.fn();
      const onOpenHazard = vi.fn();
      render(
        <MapMarksLayer
          map={fakeMap().map}
          labels={[]}
          putIns={[]}
          cams={[one]}
          onOpenCams={onOpenCams}
          hazards={hazards}
          onOpenHazard={onOpenHazard}
          onChooseHazard={vi.fn()}
          {...over}
        />,
      );
      return { onOpenCams, onOpenHazard };
    };
    const cam = () => screen.getByRole('button', { name: /^Lake cam: Dock/ });
    const press = (el: HTMLElement, clientX: number, clientY = 500) =>
      fireEvent.click(el, { detail: 1, clientX, clientY });

    it('are marks to press, by a mouse or a key, each saying what it opens', () => {
      const { onOpenCams } = draw();
      expect(cam().style.transform).toBe('translate(483px, 483px)');
      press(cam(), 500);
      expect(onOpenCams).toHaveBeenLastCalledWith(['Dock']);
      forgetPress();
      cam().focus();
      fireEvent.click(cam(), { detail: 0 });
      expect(onOpenCams).toHaveBeenCalledTimes(2);
    });

    it('open all of those on one spot, from a mark that counts them', () => {
      const several = { ...one, cams: [placed('Dock'), placed('Beach')] };
      const { onOpenCams } = draw({ cams: [several], openCamId: 'Beach' });
      const mark = screen.getByRole('button', { name: '2 lake cams: Dock, Beach' });
      // Whose camera somebody opens stays out of analytics.
      expect(mark).toHaveClass('ph-no-capture');
      expect(mark).toHaveTextContent('2');
      // The open one is in it.
      expect(mark).toHaveAttribute('aria-current', 'true');
      press(mark, 500);
      expect(onOpenCams).toHaveBeenCalledExactlyOnceWith(['Dock', 'Beach']);
    });

    it('say their name to a mouse, and that one’s off to a reader too', () => {
      draw({ cams: [{ ...one, off: true, cams: [placed('Dock', true)] }] });
      expect(cam()).toHaveAccessibleName('Lake cam: Dock, off');
      expect(cam()).not.toHaveAttribute('aria-current');
      fireEvent.pointerEnter(cam(), { pointerType: 'mouse' });
      expect(document.querySelector('[data-slot="map-hover-plate"]')).toHaveTextContent(
        'Dock · Off',
      );
      fireEvent.pointerLeave(cam(), { pointerType: 'mouse' });
      expect(document.querySelector('[data-slot="map-hover-plate"]')).toBeNull();
    });

    it('hand on the focus when one’s mark joins another’s, and take none they didn’t have', () => {
      const props = { labels: [], putIns: [], hazards: [], onOpenCams: vi.fn() };
      const { map } = fakeMap();
      const layer = (cams: React.ComponentProps<typeof MapMarksLayer>['cams']) => (
        <MapMarksLayer
          {...props}
          map={map}
          cams={cams}
          onOpenHazard={vi.fn()}
          onChooseHazard={vi.fn()}
        />
      );
      const beach = { ...one, id: 'Beach', lng: 5.5, cams: [placed('Beach')] };
      const both = { ...one, cams: [placed('Dock'), placed('Beach')], off: true };
      const { rerender } = render(layer([one, beach]));
      const button = (name: string) => screen.getByRole('button', { name });
      button('Lake cam: Beach').focus();
      rerender(layer([both]));
      expect(button('2 lake cams: Dock, Beach, all off')).toHaveFocus();
      rerender(layer([one, beach]));
      button('Lake cam: Beach').focus();
      button('Lake cam: Beach').blur();
      rerender(layer([both]));
      expect(document.body).toHaveFocus();
    });

    it('are drawn under every hazard, whatever order they came in', () => {
      draw({}, [hazard({ id: 'h' })]);
      const marks = screen.getAllByRole('button').map((el) => el.getAttribute('aria-label'));
      expect(marks).toEqual([expect.stringMatching(/^Lake cam/), expect.stringMatching(/^Hazard/)]);
    });

    it('lose a finger’s tap to a hazard beside them, whichever mark the browser says it hit (D3)', () => {
      byFinger();
      const { onOpenCams, onOpenHazard } = draw({}, [hazard({ id: 'h', lng: 5.24 })]);
      // 11 px from the camera's middle and 13 from the hazard's: nearer the camera, and off its face.
      press(cam(), 511);
      expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('h');
      forgetPress();
      press(screen.getByRole('button', { name: /^Hazard/ }), 511);
      expect(onOpenHazard).toHaveBeenCalledTimes(2);
      expect(onOpenCams).not.toHaveBeenCalled();
    });

    it('lose it where the hazard lies over them, all of it (D3)', () => {
      byFinger();
      const { onOpenCams, onOpenHazard } = draw({}, [hazard({ id: 'h', lng: 5.08 })]);
      press(cam(), 502);
      expect(onOpenHazard).toHaveBeenCalledExactlyOnceWith('h');
      expect(onOpenCams).not.toHaveBeenCalled();
    });

    it('take a tap on the camera itself, and any with no hazard in a finger’s reach', () => {
      byFinger();
      const { onOpenCams, onOpenHazard } = draw({}, [hazard({ id: 'h', lng: 5.24 })]);
      press(cam(), 498);
      forgetPress();
      press(cam(), 486);
      expect(onOpenCams).toHaveBeenCalledTimes(2);
      expect(onOpenHazard).not.toHaveBeenCalled();
    });
  });

  it('stops following the camera when it unmounts', () => {
    const { map, handlers } = fakeMap();
    const { unmount } = render(
      <MapMarksLayer
        map={map}
        labels={[]}
        putIns={[]}
        hazards={[]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    expect(handlers.get('move')?.size).toBe(1);
    unmount();
    expect(handlers.get('move')?.size).toBe(0);
  });

  it('re-lays out once the fonts land', async () => {
    const { map } = fakeMap();
    let ready: () => void = () => {};
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: new Promise<void>((r) => (ready = r)) },
    });
    render(
      <MapMarksLayer
        map={map}
        labels={[label({ id: 'Late font' })]}
        putIns={[]}
        hazards={[]}
        onOpenHazard={vi.fn()}
        onChooseHazard={vi.fn()}
      />,
    );
    await act(async () => {
      ready();
      await Promise.resolve();
    });
    expect(node('Late font').style.transform).toBe('translate(300px, 400px)');
    Reflect.deleteProperty(document, 'fonts');
  });
});
