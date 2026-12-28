import type { LatLng } from '@skating/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MapToolProvider, useMapJump } from '../frame/mapTool';
import { CoordinatesField, FAR_FROM_LAKE_M, metersOutside, readPoint } from './CoordinatesField';

/** The coordinates of a point being placed: what they say, what a paste does, what is refused. */

const BBOX = { minLat: 41.49, maxLat: 41.54, minLng: -74.56, maxLng: -74.5 };
const RAMP = { lat: 41.50222, lng: -74.5515 };
const onPoint = vi.fn();
const onSave = vi.fn();
const onRefused = vi.fn();
let moveDot: (p: LatLng | null) => void = () => {};

function Jumped() {
  const jump = useMapJump();
  return (
    <output>{jump === null ? 'still' : `${jump.point.lat} ${jump.point.lng} ${jump.n}`}</output>
  );
}

/** A task holding the point, as each of them does, with ⌘S on its frame. */
function Task({ at = null, disabled = false }: { at?: LatLng | null; disabled?: boolean }) {
  const [point, setPoint] = useState<LatLng | null>(at);
  moveDot = setPoint;
  return (
    <MapToolProvider bbox={BBOX}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the tasks' own key on their frame */}
      <div onKeyDown={(e) => e.metaKey && e.key === 's' && onSave()}>
        <CoordinatesField
          point={point}
          disabled={disabled}
          onRefused={onRefused}
          onPoint={(p) => {
            onPoint(p);
            setPoint(p);
          }}
        />
      </div>
      <button type="button">Elsewhere</button>
      <Jumped />
    </MapToolProvider>
  );
}

const field = () => screen.getByRole('textbox', { name: 'Coordinates' });
const refusal = () => document.querySelector('[data-slot="coordinates-refusal"]');
const jumped = () => screen.getByRole('status').textContent;

beforeEach(() => {
  onPoint.mockClear();
  onSave.mockClear();
  onRefused.mockClear();
});

describe('the coordinates of a point being placed', () => {
  it('a paste puts the dot there at once and takes the map to it', async () => {
    const user = userEvent.setup();
    render(<Task />);
    expect(field()).toHaveValue('');
    await user.click(field());
    await user.paste('(41.50222, -74.5515)');
    expect(onPoint).toHaveBeenCalledExactlyOnceWith(RAMP);
    expect(field()).toHaveValue('41.50222, -74.55150');
    expect(jumped()).toBe('41.50222 -74.5515 1');
    // The same again is a second look, over whatever the field held.
    await user.paste('41.50222, -74.5515');
    expect(jumped()).toBe('41.50222 -74.5515 2');
    expect(field()).toHaveValue('41.50222, -74.55150');
  });

  it('typed numbers wait for Enter, or for the field to be left', async () => {
    const user = userEvent.setup();
    render(<Task />);
    await user.type(field(), '41.5, -74.55');
    expect(onPoint).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(onPoint).toHaveBeenLastCalledWith({ lat: 41.5, lng: -74.55 });
    await user.clear(field());
    await user.type(field(), '41.51, -74.52');
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(onPoint).toHaveBeenLastCalledWith({ lat: 41.51, lng: -74.52 });
    expect(onPoint).toHaveBeenCalledTimes(2);
  });

  it('leaving it untouched, or empty, moves nothing and says where the dot is', async () => {
    const user = userEvent.setup();
    render(<Task at={RAMP} />);
    await user.click(field());
    await user.keyboard('{Enter}');
    await user.tab();
    await user.clear(field());
    await user.tab();
    expect(field()).toHaveValue('41.50222, -74.55150');
    expect(onPoint).not.toHaveBeenCalled();
    expect(jumped()).toBe('still');
  });

  it('a dot is where it is, not where its five decimals say, until the numbers change', async () => {
    const user = userEvent.setup();
    render(<Task at={{ lat: 41.502221234, lng: -74.551498765 }} />);
    await user.type(field(), ' {Backspace}');
    await user.tab();
    expect(onPoint).not.toHaveBeenCalled();
    expect(jumped()).toBe('still');
    await user.click(field());
    await user.paste('41.50222, -74.55150');
    expect(onPoint).not.toHaveBeenCalled();
    expect(jumped()).toBe('41.502221234 -74.551498765 1');
  });

  it('a press elsewhere is over before the field says anything', async () => {
    const user = userEvent.setup();
    render(<Task at={RAMP} />);
    await user.clear(field());
    await user.type(field(), 'abc');
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    await user.pointer({ keys: '[MouseLeft>]', target: elsewhere });
    expect(field()).not.toHaveFocus();
    expect(refusal()).toBeNull();
    await user.pointer({ keys: '[/MouseLeft]', target: elsewhere });
    expect(refusal()).not.toBeNull();
  });

  it('a press on a Save still resting reads the numbers', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Task at={RAMP} />
        <button type="button" disabled>
          <span>Save</span>
        </button>
      </>,
    );
    await user.clear(field());
    await user.type(field(), '41.51, -74.52');
    fireEvent.pointerUp(screen.getByText('Elsewhere'));
    expect(onPoint).not.toHaveBeenCalled();
    fireEvent.pointerUp(screen.getByText('Save'));
    expect(onPoint).toHaveBeenCalledExactlyOnceWith({ lat: 41.51, lng: -74.52 });
  });

  it('Esc puts back what the dot has', async () => {
    const user = userEvent.setup();
    render(<Task at={RAMP} />);
    await user.clear(field());
    await user.type(field(), '41.6{Escape}');
    expect(field()).toHaveValue('41.50222, -74.55150');
    await user.tab();
    expect(onPoint).not.toHaveBeenCalled();
    expect(refusal()).toBeNull();
  });

  it('⌘S on numbers still unread reads them first, and saves on the next', async () => {
    const user = userEvent.setup();
    render(<Task at={RAMP} />);
    await user.clear(field());
    await user.type(field(), '41.51, -74.52');
    await user.keyboard('{Meta>}s{/Meta}');
    expect(onPoint).toHaveBeenCalledExactlyOnceWith({ lat: 41.51, lng: -74.52 });
    expect(onSave).not.toHaveBeenCalled();
    await user.keyboard('{Meta>}s{/Meta}');
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('says what it can’t read, keeps it to fix, and lets go of it as it is retyped', async () => {
    const user = userEvent.setup();
    render(<Task at={RAMP} />);
    await user.clear(field());
    await user.paste('the boat ramp');
    await user.keyboard('{Enter}');
    expect(refusal()).toHaveTextContent('Use a latitude and longitude, like 41.50222, -74.55150.');
    expect(field()).toHaveValue('the boat ramp');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(onRefused.mock.calls).toEqual([[true]]);
    await user.type(field(), 's');
    expect(refusal()).toBeNull();
    expect(onRefused.mock.calls).toEqual([[true], [false]]);
    expect(onPoint).not.toHaveBeenCalled();
  });

  it('refuses a place far from the lake, asking after a lost minus sign', async () => {
    const user = userEvent.setup();
    render(<Task />);
    await user.click(field());
    await user.paste('41.50222, 74.5515');
    expect(refusal()?.textContent).toMatch(
      /^That’s [\d,]+ miles from this lake\. Is the longitude missing its minus sign\?$/,
    );
    await user.clear(field());
    await user.paste('-74.55150, 41.50222');
    expect(refusal()).toHaveTextContent('Those are the wrong way round. Try 41.50222, -74.55150.');
    await user.clear(field());
    await user.paste('43.5, -72.1');
    expect(refusal()?.textContent).toMatch(/miles from this lake\. Check the numbers\.$/);
    expect(onPoint).not.toHaveBeenCalled();
    expect(jumped()).toBe('still');
  });

  it('a dot moved on the map is what it says next, over anything half typed or refused', async () => {
    const user = userEvent.setup();
    render(<Task at={RAMP} />);
    await user.clear(field());
    await user.type(field(), 'nowhere{Enter}');
    expect(refusal()).not.toBeNull();
    act(() => moveDot({ lat: 41.52, lng: -74.51 }));
    expect(field()).toHaveValue('41.52000, -74.51000');
    expect(refusal()).toBeNull();
    await user.tab();
    expect(onPoint).not.toHaveBeenCalled();
  });

  it('says how far a trailhead lot is, and nothing beside the lake', () => {
    const { unmount } = render(<Task at={{ lat: 41.54, lng: -74.45 }} />);
    expect(document.querySelector('[data-slot="coordinates-away"]')).toHaveTextContent(
      '2.6 mi from the lake',
    );
    unmount();
    render(<Task at={RAMP} disabled />);
    expect(document.querySelector('[data-slot="coordinates-away"]')).toBeNull();
    expect(field()).toBeDisabled();
  });
});

describe('how far a coordinate is from a lake', () => {
  it('is nothing inside its bounds, and measured to the nearest side outside them', () => {
    expect(metersOutside(RAMP, BBOX)).toBe(0);
    expect(metersOutside({ lat: 41.55, lng: -74.53 }, BBOX)).toBeCloseTo(1_112, 0);
  });

  it('is only asked once the lake is read, and only refused past the limit', () => {
    const far = { lat: 42.5, lng: -74.53 };
    expect(metersOutside(far, BBOX)).toBeGreaterThan(FAR_FROM_LAKE_M);
    expect(readPoint('42.5, -74.53', null)).toEqual({ point: far });
    expect(readPoint('42.5, -74.53', BBOX)).toHaveProperty('refusal');
    expect(readPoint('41.85, -74.53', BBOX)).toHaveProperty('point');
  });
});
