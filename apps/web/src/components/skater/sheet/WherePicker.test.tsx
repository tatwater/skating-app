import type { SheetLandmark, Where } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { SheetBody } from './useSheetBody';
import { whereClickOnWater } from './WhereCards';
import { WherePicker } from './WherePicker';

function lm(name: string, prominence: number, extra: Partial<SheetLandmark> = {}): SheetLandmark {
  return {
    _id: `id-${name}`,
    name,
    kind: 'island',
    point: { lat: 44.5, lng: -73.3 },
    aliases: [],
    prominence,
    ...extra,
  };
}

// Ten landmarks: the eight most prominent are chips, two wait behind the search.
const LANDMARKS = [
  lm('Apple Island', 9),
  ...Array.from({ length: 7 }, (_, i) => lm(`Rock ${i}`, 5)),
  lm('Cedar Island', 1, { aliases: ['Cedar Is'] }),
  lm('Gull Ledge', 1, { point: { lat: 44.6, lng: -73.4 } }),
];

const body: SheetBody = {
  waterBodyId: 'wb1',
  name: 'Lake Champlain',
  polygon: null,
  silhouette: null,
  frame: null,
  bays: [],
  landmarks: LANDMARKS,
  putIns: [],
  parking: [],
  hazards: [],
  recentCards: [],
  sunAt: () => null,
  timeZone: 'America/New_York',
};

function Harness({ initial }: { initial?: Where }) {
  const [where, setWhere] = useState<Where | undefined>(initial);
  return (
    <>
      <WherePicker where={where} body={body} onChange={setWhere} />
      <output data-testid="where">{JSON.stringify(where ?? null)}</output>
    </>
  );
}

const whereNow = () =>
  JSON.parse(screen.getByTestId('where').textContent ?? 'null') as Where | null;

describe('WherePicker landmarks (D202)', () => {
  it('offers the most prominent as chips, and the rest behind a search', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Apple Island' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cedar Island' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '2 more places…' }));
    fireEvent.change(screen.getByLabelText('Find a place on the lake'), {
      target: { value: 'cedar is' },
    });
    expect(screen.getByRole('button', { name: 'Cedar Island' })).toBeInTheDocument();
  });

  it('choosing a landmark is choosing its point, name and id — by name; choosing it again clears it', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Apple Island' }));
    expect(whereNow()?.point).toEqual({
      coord: { lat: 44.5, lng: -73.3 },
      radiusMeters: 75,
      name: 'Apple Island',
      landmarkId: 'id-Apple Island',
      byName: true,
    });
    expect(screen.getByText('Near Apple Island')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Apple Island' }));
    expect(whereNow()).toBeNull();
  });

  it('a tapped spot no landmark answers to can be named, and says the name will be proposed', () => {
    render(<Harness initial={{ point: { coord: { lat: 44.0, lng: -73.0 }, radiusMeters: 75 } }} />);
    fireEvent.change(screen.getByLabelText('Name this spot'), {
      target: { value: 'Bird Poop Rock' },
    });
    expect(whereNow()?.point).toEqual({
      coord: { lat: 44.0, lng: -73.0 },
      radiusMeters: 75,
      name: 'Bird Poop Rock',
    });
    expect(screen.getByText(/suggest “Bird Poop Rock” to the moderators/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name this spot'), { target: { value: '' } });
    expect(whereNow()?.point?.name).toBeUndefined();
  });

  it('a landmark’s own point offers no name field — it has one', () => {
    render(
      <Harness
        initial={{
          point: {
            coord: { lat: 44.5, lng: -73.3 },
            radiusMeters: 75,
            name: 'Apple Island',
            landmarkId: 'id-Apple Island',
          },
        }}
      />,
    );
    expect(screen.queryByLabelText('Name this spot')).toBeNull();
  });
});

describe('a part of the lake, by its chip', () => {
  const HERE = { coord: { lat: 44.0, lng: -73.0 }, radiusMeters: 75 };

  it('takes the place of a spot with no name of its own, as an arc of the ring does', () => {
    render(<Harness initial={{ point: HERE, extent: 'patches' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    expect(whereNow()).toEqual({ sector: 'N', extent: 'patches' });
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    expect(whereNow()).toEqual({ extent: 'patches' });
  });

  it('takes the place of a spot that only happened to be near a landmark', () => {
    const point = { ...HERE, name: 'Gull Ledge', landmarkId: 'id-Gull Ledge' };
    render(<Harness initial={{ point }} />);
    fireEvent.click(screen.getByRole('button', { name: 'South end' }));
    expect(whereNow()).toEqual({ sector: 'S' });
  });

  it('goes with a landmark, which is asked for by name too', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Apple Island' }));
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    expect(whereNow()).toMatchObject({ sector: 'N', point: { landmarkId: 'id-Apple Island' } });
  });
});

describe('whereClickOnWater', () => {
  it('names a click near a landmark for it, and leaves a click in open water a bare point', () => {
    expect(whereClickOnWater({ sector: 'N' }, { lat: 44.6003, lng: -73.4 }, LANDMARKS)).toEqual({
      point: {
        coord: { lat: 44.6003, lng: -73.4 },
        radiusMeters: 75,
        name: 'Gull Ledge',
        landmarkId: 'id-Gull Ledge',
      },
    });
    expect(whereClickOnWater(undefined, { lat: 44.0, lng: -73.0 })).toEqual({
      point: { coord: { lat: 44.0, lng: -73.0 }, radiusMeters: 75 },
    });
  });
});

describe('a tap that took a landmark’s name', () => {
  it('can be let go of, and named something else', () => {
    render(
      <Harness
        initial={{
          point: {
            coord: { lat: 44.6003, lng: -73.4 },
            radiusMeters: 75,
            name: 'Gull Ledge',
            landmarkId: 'id-Gull Ledge',
          },
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Not Gull Ledge — name this spot' }));
    expect(whereNow()?.point).toEqual({ coord: { lat: 44.6003, lng: -73.4 }, radiusMeters: 75 });
    expect(screen.getByLabelText('Name this spot')).toBeInTheDocument();
  });

  it('pressing its lit chip toggles the name, never the tap — the spot is what pins', () => {
    render(
      <Harness
        initial={{
          point: {
            coord: { lat: 44.5005, lng: -73.3 },
            radiusMeters: 75,
            name: 'Apple Island',
            landmarkId: 'id-Apple Island',
          },
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Apple Island' }));
    expect(whereNow()?.point).toEqual({ coord: { lat: 44.5005, lng: -73.3 }, radiusMeters: 75 });
    // Pressed again, the tap takes the name back, still where it landed.
    fireEvent.click(screen.getByRole('button', { name: 'Apple Island' }));
    expect(whereNow()?.point).toEqual({
      coord: { lat: 44.5005, lng: -73.3 },
      radiusMeters: 75,
      name: 'Apple Island',
      landmarkId: 'id-Apple Island',
    });
  });
});

describe('the parts of a lake', () => {
  // Two arms to the north: no one north end, and its middle is dry land.
  const horseshoe: [number, number][] = [
    [-72.4, 44],
    [-72.32, 44],
    [-72.32, 44.08],
    [-72.34, 44.08],
    [-72.34, 44.02],
    [-72.38, 44.02],
    [-72.38, 44.08],
    [-72.4, 44.08],
    [-72.4, 44],
  ];
  const bent: SheetBody = {
    ...body,
    bays: [{ id: 'b1', name: 'Long Bay' }],
    silhouette: {
      rings: [horseshoe],
      bbox: { minLat: 44, maxLat: 44.08, minLng: -72.4, maxLng: -72.32 },
      origin: { lat: 44.01, lng: -72.36 },
    },
  };
  const parts = (where?: Where) => {
    const { unmount } = render(<WherePicker where={where} body={bent} onChange={() => {}} />);
    const names = screen.getAllByRole('button').map((b) => b.textContent);
    unmount();
    return names;
  };

  it('leaves out the ones this lake’s shape gives no one place to', () => {
    const names = parts();
    expect(names).toEqual(expect.arrayContaining(['South end', 'East side', 'Near shore']));
    // It lies as wide as it is tall, so what's between two words is a side of it.
    expect(names).toContain('Northwest side');
    expect(names).not.toContain('North end');
    expect(names).not.toContain('Middle');
  });

  it('keeps one that is already the answer, and offers them all inside a bay', () => {
    expect(parts({ sector: 'N' })).toContain('North end');
    expect(parts({ subAreaId: 'b1' })).toEqual(expect.arrayContaining(['North end', 'Middle']));
  });
});
