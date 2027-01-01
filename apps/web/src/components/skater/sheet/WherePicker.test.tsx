import { markSpot, type SheetLandmark, type Where } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import { type ComponentProps, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LONG_LAKE, landmarkNamed } from './longLakeStoryData';
import type { SheetBody } from './useSheetBody';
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

function Harness({
  initial,
  lake = body,
  ...rest
}: { initial?: Where; lake?: SheetBody } & Partial<ComponentProps<typeof WherePicker>>) {
  const [where, setWhere] = useState<Where | undefined>(initial);
  return (
    <>
      <WherePicker {...rest} where={where} body={lake} onChange={setWhere} />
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

describe('a lake too long for its parts to be a place', () => {
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const find = (value: string) =>
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a place on the lake' }), {
      target: { value },
    });

  it('asks for a place first, and of its parts offers only what’s true of any shore', () => {
    render(<Harness lake={LONG_LAKE} />);
    for (const gone of ['North end', 'South end', 'East side', 'West side', 'Middle'])
      expect(screen.queryByRole('button', { name: gone })).toBeNull();
    expect(screen.getByRole('button', { name: 'Near shore' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'In patches' })).toBeInTheDocument();
    const order = screen
      .getByRole('searchbox')
      .compareDocumentPosition(screen.getByRole('button', { name: 'In patches' }));
    expect(order).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('begins with the bay the lake was found by, then what’s nearest it, and waits for it to be read', () => {
    const box = { inland: [44.63, 44.93], malletts: [44.545, 44.62] } as Record<string, number[]>;
    const lake = (over: Partial<SheetBody> = {}): SheetBody => ({
      ...LONG_LAKE,
      bays: LONG_LAKE.bays.map((b) => ({
        ...b,
        bbox: {
          minLat: box[b.id]?.[0] ?? 0,
          maxLat: box[b.id]?.[1] ?? 0,
          minLng: -73.3,
          maxLng: -73.2,
        },
      })),
      bayId: 'inland',
      ...over,
    });
    const names = () => screen.getAllByRole('button').map((b) => b.textContent);
    const { rerender, unmount } = render(<Harness lake={lake({ bays: [], loading: true })} />);
    expect(names()).not.toContain('Burlington');
    rerender(<Harness lake={lake()} />);
    expect(names().slice(0, 4)).toEqual([
      'Inland Sea',
      'Malletts Bay',
      'Savage Island',
      'Providence Island',
    ]);
    // Over both lists, for as long as each has more in it than the bay's own.
    const said = () => screen.queryAllByText('Starts with the ones nearest Inland Sea');
    expect(said()).toHaveLength(2);
    // It's where to look first, and not an answer to the question.
    expect(whereNow()).toBeNull();
    press('Inland Sea');
    expect(said()).toHaveLength(1);
    press('Inland Sea');
    find('point');
    expect(said()).toHaveLength(0);
    unmount();
    // So a landmark in it, pressed for open water, is asked about as itself and not as a piece of the bay.
    render(<Harness lake={lake()} marksWater />);
    press('Savage Island');
    expect(whereNow()?.subAreaId).toBeUndefined();
    expect(screen.getByText(/Now click the water you mean by Savage Island/)).toBeInTheDocument();
  });

  it('one search finds its bays and its landmarks, and says how many', () => {
    render(<Harness lake={LONG_LAKE} />);
    // The least known of its landmarks waits behind the search.
    expect(screen.queryByRole('button', { name: 'Colchester Point' })).toBeNull();
    find('malletts');
    expect(screen.getByRole('button', { name: 'Malletts Bay' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Burlington' })).toBeNull();
    expect(screen.getByText('1 place found')).toBeInTheDocument();
    find('point');
    expect(screen.getByText('3 places found')).toBeInTheDocument();
    press('Colchester Point');
    expect(whereNow()?.point).toMatchObject({ name: 'Colchester Point', byName: true });
    // Nothing typed again, what they chose is still there to be seen and taken back.
    find('');
    expect(screen.getByRole('button', { name: 'Colchester Point' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    find('camel’s hump');
    expect(screen.getByText(/don’t have a place by that name/)).toHaveAttribute('role', 'status');
    // And the map is there to point at.
    expect(screen.getByRole('button', { name: 'A point on the lake' })).toBeInTheDocument();
  });

  it('a bay keeps its own ends and sides, unless it’s as long itself', () => {
    render(<Harness lake={LONG_LAKE} />);
    press('Malletts Bay');
    press('North end');
    expect(whereNow()).toEqual({ subAreaId: 'malletts', sector: 'N' });
    press('Inland Sea');
    // The part they'd said stays while it's the answer, by itself.
    expect(screen.getByRole('button', { name: 'North end' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'South end' })).toBeNull();
    press('North end');
    expect(screen.queryByRole('button', { name: 'North end' })).toBeNull();
  });

  it('offers no parts while its outline is on its way, so there are none to take back', () => {
    const coming = { ...body, outlinePending: true as const };
    const { rerender } = render(<WherePicker body={coming} onChange={() => {}} />);
    expect(screen.queryByRole('button', { name: 'North end' })).toBeNull();
    // Come, and short; or never to come, as far as anyone can tell.
    rerender(<WherePicker body={body} onChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'North end' })).toBeInTheDocument();
  });

  it('a landmark is a whole answer for ice; for open water, the water off it is asked for', () => {
    const { unmount } = render(<Harness lake={LONG_LAKE} />);
    press('Burlington');
    expect(screen.queryByText(/click the water you mean/)).toBeNull();
    unmount();
    render(<Harness lake={LONG_LAKE} marksWater />);
    press('Burlington');
    expect(screen.getByText(/Now click the water you mean by Burlington/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'How much water' })).toBeNull();
  });

  it('on a phone, the map is one press from the landmark', () => {
    const onOpenMap = vi.fn();
    render(<Harness lake={LONG_LAKE} marksWater onOpenMap={onOpenMap} />);
    expect(screen.queryByRole('button', { name: 'Mark the water' })).toBeNull();
    press('Burlington');
    press('Mark the water');
    expect(onOpenMap).toHaveBeenCalledTimes(1);
    expect(whereNow()?.point).toMatchObject({ name: 'Burlington', byName: true });
  });

  it('says so when the water they marked is too far off to be called by the landmark', () => {
    const burlington = landmarkNamed('Burlington');
    const far = { lat: 44.3, lng: -73.33 };
    const where = markSpot(undefined, far, LONG_LAKE);
    render(<Harness lake={LONG_LAKE} initial={where} marksWater letGo={burlington.name} />);
    expect(screen.getByText(/too far from Burlington/)).toBeInTheDocument();
  });
});

describe('how much water', () => {
  const at = { coord: { lat: 44.0, lng: -73.0 }, radiusMeters: 75 };
  const size = () => screen.getByRole('group', { name: 'How much water' });
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('a marked spot goes up and down in size, as far as 2 km about it, and says which', () => {
    render(<Harness initial={{ point: at }} marksWater />);
    expect(size()).toHaveTextContent('About 490 ft across');
    press('Smaller');
    expect(whereNow()?.point?.radiusMeters).toBe(50);
    for (let i = 0; i < 7; i++) press('Bigger');
    expect(whereNow()?.point?.radiusMeters).toBe(2_000);
    expect(size()).toHaveTextContent(/the biggest/);
    // Off, and still where the keyboard was.
    const bigger = screen.getByRole('button', { name: 'Bigger' });
    expect(bigger).toHaveAttribute('aria-disabled', 'true');
    expect(bigger).not.toHaveAttribute('disabled');
    press('Bigger');
    expect(whereNow()?.point?.radiusMeters).toBe(2_000);
  });

  it('isn’t asked of ice, which a spot is near enough for', () => {
    render(<Harness initial={{ point: at }} />);
    expect(screen.queryByRole('group', { name: 'How much water' })).toBeNull();
  });
});

describe('a place nobody can find', () => {
  const words = () => screen.getByRole('textbox', { name: 'Where it was, in your words' });

  it('is said in words, on any lake, and told it’s only in the report', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Can’t place it? Say it in words' }));
    expect(words()).toHaveFocus();
    expect(words()).toHaveAccessibleDescription('Your words go in your report, not on the map.');
    fireEvent.change(words(), { target: { value: 'off the red barn' } });
    expect(whereNow()).toEqual({ words: 'off the red barn' });
    fireEvent.change(words(), { target: { value: '' } });
    expect(whereNow()).toBeNull();
    expect(words()).toBeInTheDocument();
  });

  it('stays beside a place they then pick', () => {
    render(<Harness initial={{ words: 'off the red barn' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'North end' }));
    expect(whereNow()).toEqual({ words: 'off the red barn', sector: 'N' });
    expect(words()).toHaveAccessibleDescription(
      'Your words go in your report, beside the place you picked.',
    );
  });
});
