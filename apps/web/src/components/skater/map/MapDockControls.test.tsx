import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAP_LAYERS, useSkaterMapStore } from '@/stores/skaterMapStore';

const capture = vi.fn();
vi.mock('@/lib/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/analytics')>()),
  useAnalytics: () => ({ capture }),
}));

const phone = vi.hoisted(() => ({ is: false }));
vi.mock('@/lib/usePhoneLayout', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/usePhoneLayout')>()),
  useIsPhone: () => phone.is,
}));

const { MapDockControls } = await import('./MapDockControls');
const { LOADING_MAP } = await import('../panels/pictureModel');
const { personNameClass } = await import('@/components/PersonName');
type Props = React.ComponentProps<typeof MapDockControls>;

const ALL = { zoom: true, layers: true, locate: true, imagery: true, cams: true, legend: true };

function dock(over: Partial<Props> = {}) {
  const props: Props = {
    controls: ALL,
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onLocate: vi.fn(),
    onOpenImagery: vi.fn(),
    depthShown: true,
    onReturnToRegion: vi.fn(),
    lakeName: 'Mascoma Lake',
    // The store's shape: `formatContourCredit` always closes with its own period.
    contourCredit: '5 ft contours, surveyed by NH GRANIT.',
    ...over,
  };
  render(<MapDockControls {...props} />);
  return props;
}

beforeEach(() => {
  capture.mockReset();
  phone.is = false;
  localStorage.clear();
  useSkaterMapStore.setState({ layers: { ...DEFAULT_MAP_LAYERS }, awayFromRegion: false });
});

describe('MapDockControls', () => {
  it('shows only the controls the view asks for', () => {
    dock({
      controls: {
        zoom: true,
        layers: false,
        locate: false,
        imagery: false,
        cams: false,
        legend: false,
      },
    });
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Map layers' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Your location' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Latest imagery/ })).toBeNull();
    expect(screen.queryByRole('img', { name: /Depth bands/ })).toBeNull();
  });

  it('zooms, locates and opens the imagery, counting the imagery open', async () => {
    const user = userEvent.setup();
    const props = dock();
    await user.click(screen.getByRole('button', { name: 'Zoom in' }));
    await user.click(screen.getByRole('button', { name: 'Zoom out' }));
    await user.click(screen.getByRole('button', { name: 'Your location' }));
    await user.click(screen.getByRole('button', { name: /Latest imagery/ }));
    expect(props.onZoomIn).toHaveBeenCalledOnce();
    expect(props.onZoomOut).toHaveBeenCalledOnce();
    expect(props.onLocate).toHaveBeenCalledOnce();
    expect(props.onOpenImagery).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenCalledWith('imagery_opened', { band: 'tc' });
  });

  it('has the lake’s cameras, how many, and nothing new for a lake with none', async () => {
    const onOpenCams = vi.fn();
    const view = dock({ camCount: 3, onOpenCams });
    await userEvent.setup().click(screen.getByRole('button', { name: /^Lake cams.*3/ }));
    expect(onOpenCams).toHaveBeenCalledOnce();
    // An open isn't one of our analytics events: the server counts it.
    expect(capture).not.toHaveBeenCalled();
    cleanup();
    dock({ ...view, camCount: 0 });
    expect(screen.queryByRole('button', { name: /Lake cams/ })).toBeNull();
    cleanup();
    dock({ camCount: 3 });
    expect(screen.queryByRole('button', { name: /Lake cams/ })).toBeNull();
  });

  it('keeps the cameras’ button on a phone, where the imagery’s is the lake’s own', () => {
    phone.is = true;
    dock({ camCount: 1, onOpenCams: vi.fn() });
    expect(screen.getByRole('button', { name: /^Lake cams.*1/ })).toHaveClass('ph-no-capture');
  });

  it('rests a zoom button at the end of its range', () => {
    dock({ atMaxZoom: true });
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeEnabled();
  });

  it('shows no imagery entry without a flow to open, and no legend without contours', () => {
    dock({ onOpenImagery: undefined, depthShown: false });
    expect(screen.queryByRole('button', { name: /Latest imagery/ })).toBeNull();
    expect(screen.queryByRole('img', { name: /Depth bands/ })).toBeNull();
  });

  describe('an open report’s track key', () => {
    const TRACK = { title: 'Kate’s track', credit: 'Garmin fēnix 8' };
    const card = () => document.querySelector<HTMLElement>('[data-slot="map-legend"]');
    const key = () => document.querySelector<HTMLElement>('[data-slot="track-key"]');

    it('heads the depth’s card, over a rule, naming the track and the device in its own case', () => {
      dock({ trackKey: TRACK });
      expect(key()).toHaveTextContent('Kate’s trackRecorded on Garmin fēnix 8');
      const depth = screen.getByRole('img', { name: /Depth bands/ });
      expect(card()?.firstElementChild).toBe(key());
      expect(card()?.lastElementChild).toBe(depth);
      // One card: its border and ground are the card's, and the two sections share one rule.
      expect(card()).toHaveClass('border', 'border-line', 'bg-plate');
      expect(depth).toHaveClass('border-0', 'bg-transparent');
      expect(depth).not.toHaveClass('bg-plate');
      expect(key()).toHaveClass('border-b', 'border-line');
      const credit = key()?.querySelector('[data-slot="device-credit"]') as HTMLElement;
      expect(credit.className).not.toMatch(/uppercase|capitalize|lowercase/);
      // The title names a person: kept out of analytics, like every name.
      expect(screen.getByText('Kate’s track')).toHaveClass(personNameClass);
    });

    it('isn’t on a phone, where the report’s card covers the map', () => {
      phone.is = true;
      dock({ trackKey: TRACK });
      expect(key()).toBeNull();
      expect(card()).toBeNull();
    });

    it('is a card of its own on a lake with no depth, with no rule under it', () => {
      dock({ trackKey: TRACK, depthShown: false, onOpenImagery: undefined });
      expect(card()).toHaveClass('border', 'border-line', 'bg-plate');
      expect(card()?.children).toHaveLength(1);
      expect(key()).not.toHaveClass('border-b');
      expect(screen.queryByRole('img', { name: /Depth bands/ })).toBeNull();
    });

    it('names the track alone when no device is credited', () => {
      dock({ trackKey: { title: 'Kate’s track' } });
      expect(key()).toHaveTextContent(/^Kate’s track$/);
      expect(key()?.querySelector('[data-slot="device-credit"]')).toBeNull();
    });

    it('leaves the depth legend its own card when no track is open', () => {
      dock();
      expect(card()).toBeNull();
      expect(screen.getByRole('img', { name: /Depth bands/ })).toHaveClass('border', 'bg-plate');
    });
  });

  it('on a phone lays no key over the map: the depths are in the one along its foot', () => {
    phone.is = true;
    dock({ trackKey: { title: 'Kate’s track' }, onOpenImagery: undefined });
    expect(screen.queryByRole('img', { name: /Depth bands/ })).toBeNull();
    expect(document.querySelector('[data-slot="map-foot-controls"]')).toBeNull();
  });

  describe('with no hazard on an open report’s map', () => {
    const WORDS = 'No known hazards on this lake. That does not mean the ice is safe.';
    const words = () => document.querySelector('[data-slot="map-hazard-words"]');
    const card = () => document.querySelector<HTMLElement>('[data-slot="map-legend"]');
    const parts = () => [...(card()?.children ?? [])].map((el) => el.getAttribute('data-slot'));

    it('says so in the key, under whose track it is and over the depth', () => {
      dock({ trackKey: { title: 'Kate’s track' }, hazardWords: WORDS });
      expect(parts()).toEqual(['track-key', 'map-hazard-words', 'depth-legend']);
      expect(words()).toHaveTextContent(WORDS);
      expect(words()).toHaveClass('border-b');
    });

    it('says it alone where there’s nothing else to key', () => {
      dock({ hazardWords: WORDS, depthShown: false, onOpenImagery: undefined });
      expect(parts()).toEqual(['map-hazard-words']);
      expect(words()).toHaveTextContent(WORDS);
      expect(words()).not.toHaveClass('border-b');
    });

    it.each([
      WORDS,
      'This report has hazards that aren’t on the map.',
      '4 known hazards are outside this view',
    ])('on a phone lays no words over the map: %s', (said) => {
      phone.is = true;
      dock({ trackKey: { title: 'Kate’s track' }, hazardWords: said, onOpenImagery: undefined });
      expect(words()).toBeNull();
      expect(document.querySelector('[data-slot="map-foot-controls"]')).toBeNull();
    });

    it('on a phone says only that they’re loading', () => {
      phone.is = true;
      dock({ trackKey: { title: 'Kate’s track' }, hazardWords: LOADING_MAP });
      expect(parts()).toEqual(['map-hazard-words']);
      expect(words()).toHaveTextContent(LOADING_MAP);
    });
  });

  it('marks the locate button busy while it looks', () => {
    dock({ locating: true });
    expect(screen.getByRole('button', { name: 'Your location' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('offers the way back only once the region has left the screen, and counts its use', async () => {
    const user = userEvent.setup();
    const props = dock();
    expect(screen.queryByRole('button', { name: /Back to the Northeast/ })).toBeNull();
    expect(document.querySelector('[data-slot="map-foot-controls"]')).not.toHaveClass(
      'max-xl:hidden',
    );
    useSkaterMapStore.setState({ awayFromRegion: true });
    const back = await screen.findByRole('button', { name: /Back to the Northeast/ });
    // Centered on the map's foot, it has the foot to itself where the two would meet.
    expect(document.querySelector('[data-slot="map-foot-controls"]')).toHaveClass('max-xl:hidden');
    // Announced as it appears: it lives in a polite live region.
    expect(back.closest('[role="status"]')).toHaveAttribute('aria-live', 'polite');
    await user.click(back);
    expect(props.onReturnToRegion).toHaveBeenCalledOnce();
    expect(capture).toHaveBeenCalledWith('return_to_region_used');
  });
});

describe('the layers menu (board 3.16)', () => {
  it('opens from the keyboard, toggles a switch, persists it and counts it', async () => {
    const user = userEvent.setup();
    dock();
    const trigger = screen.getByRole('button', { name: 'Map layers' });
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Map layers', { selector: 'h2' })).toBeInTheDocument();
    expect(screen.getByText('On Mascoma Lake')).toBeInTheDocument();
    const depth = screen.getByRole('switch', { name: /Depth/ });
    expect(depth).toBeChecked();
    depth.focus();
    await user.keyboard(' ');
    expect(useSkaterMapStore.getState().layers.depth).toBe(false);
    expect(JSON.parse(localStorage.getItem('gli-map-layers') ?? '{}').depth).toBe(false);
    expect(capture).toHaveBeenCalledWith('map_layer_toggled', { layer: 'depth', on: false });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByText('On Mascoma Lake')).toBeNull());
  });

  it('keeps hazards locked on: the row is on and pressing it changes nothing (D3)', async () => {
    const user = userEvent.setup();
    dock();
    await user.click(screen.getByRole('button', { name: 'Map layers' }));
    const hazards = await screen.findByRole('switch', { name: /Hazards/ });
    expect(hazards).toBeChecked();
    expect(hazards).toHaveAttribute('aria-readonly', 'true');
    expect(screen.getByText('Always shown')).toBeInTheDocument();
    await user.click(hazards);
    expect(hazards).toBeChecked();
    expect(capture).not.toHaveBeenCalled();
  });

  it('counts every switch under its taxonomy name', async () => {
    const user = userEvent.setup();
    dock();
    await user.click(screen.getByRole('button', { name: 'Map layers' }));
    await user.click(await screen.findByRole('switch', { name: /Tracks/ }));
    expect(useSkaterMapStore.getState().layers.tracks).toBe(true);
    expect(capture).toHaveBeenCalledWith('map_layer_toggled', { layer: 'tracks', on: true });
  });

  it('names the open lake, or speaks of one in general, and credits the contours from the tile', async () => {
    const user = userEvent.setup();
    dock({ lakeName: null, contourCredit: null });
    await user.click(screen.getByRole('button', { name: 'Map layers' }));
    expect(await screen.findByText('On an open lake')).toBeInTheDocument();
    expect(screen.getByText('Basemap and water © OpenStreetMap contributors.')).toBeInTheDocument();
  });

  it('adds the contour credit when contours are drawn, with one period, not two', async () => {
    const user = userEvent.setup();
    dock();
    await user.click(screen.getByRole('button', { name: 'Map layers' }));
    expect(
      await screen.findByText(
        'Basemap and water © OpenStreetMap contributors. Contours: 5 ft contours, surveyed by NH GRANIT.',
      ),
    ).toBeInTheDocument();
  });
});
