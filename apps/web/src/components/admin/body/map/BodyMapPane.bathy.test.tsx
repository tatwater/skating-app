import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';

import { MASCOMA_CONTOURS } from '@/components/skater/map/mapStoryDepth';
import { MASCOMA_BOUNDS, MASCOMA_SCENE } from '../frame/bodyFixtures';
import { stubJsdomAnimations } from '../tabs/jsdomStubs';
import { BodyMapStillView } from './BodyMap';
import { BATHY_WORDS, bathyScene, withBathy } from './bathyContours';
import { tokenVar } from './bodyMapPalette';
import type { BodyMapScene } from './mapDescriptors';

/**
 * The rack's Bathy row as the Body console draws it, over a still that stands the archive's tiles
 * in with fixture lines: no row without an archive, a disabled row that says why on hover and focus,
 * and an offered row whose switch draws the body's lines.
 */

beforeAll(stubJsdomAnimations);

const ARCHIVE = 'https://tiles.example/dev/bathymetry.pmtiles';
const BODY = { _id: 'j57mascoma0000000000000000000000', externalId: 'way/123' };

function Still({ scene }: { scene: BodyMapScene }) {
  return (
    <BodyMapStillView
      bbox={MASCOMA_BOUNDS}
      scene={scene}
      resetKey="shape"
      width={656}
      height={830}
      contourLines={MASCOMA_CONTOURS}
    />
  );
}

const scene = (archive: string, coverage: Parameters<typeof bathyScene>[1]) =>
  withBathy(MASCOMA_SCENE, bathyScene(archive, coverage, BODY));
const bathy = () => screen.queryByRole('switch', { name: /Bathy/i });
const contours = () => document.querySelectorAll('[data-slot="body-map-contour"]');

describe('the rack’s Bathy row', () => {
  it('has no row at all where the deployment has no contour archive', () => {
    render(<Still scene={scene('', { hasBathymetry: true })} />);
    expect(bathy()).toBeNull();
    // Every other row stays.
    expect(screen.getByRole('switch', { name: /Outline/i })).toBeInTheDocument();
  });

  it('is disabled for a body with no contours on record, and says why on hover and on focus', async () => {
    const user = userEvent.setup();
    render(<Still scene={scene(ARCHIVE, { hasBathymetry: false })} />);
    const row = bathy() as HTMLElement;
    expect(row).toHaveAttribute('aria-disabled', 'true');
    // A screen reader hears the reason as the switch's description.
    const described = document.getElementById(row.getAttribute('aria-describedby') ?? '');
    expect(described).toHaveTextContent(BATHY_WORDS.none);
    // A keyboard reaches it: the row's box takes the focus the disabled switch can't.
    await user.tab();
    let reached = document.activeElement?.getAttribute('data-slot') === 'switch-row-hint';
    for (let i = 0; i < 12 && !reached; i++) {
      await user.tab();
      reached = document.activeElement?.getAttribute('data-slot') === 'switch-row-hint';
    }
    expect(reached).toBe(true);
    expect(document.activeElement).toContainElement(row);
    await waitFor(() =>
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        BATHY_WORDS.none,
      ),
    );
  });

  it('draws nothing of the lines while disabled', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    render(<Still scene={scene(ARCHIVE, { hasBathymetry: false })} />);
    await user.click(bathy() as HTMLElement);
    expect(bathy()).toHaveAttribute('aria-checked', 'false');
    expect(contours()).toHaveLength(0);
  });

  it('is offered, off, for a body with contours on record; on, it draws the body’s lines in the depth ramp', async () => {
    const user = userEvent.setup();
    render(<Still scene={scene(ARCHIVE, { hasBathymetry: true })} />);
    const row = bathy() as HTMLElement;
    expect(row).not.toHaveAttribute('aria-disabled');
    expect(row).toHaveAttribute('aria-checked', 'false');
    expect(row.closest('[data-slot="switch-row-hint"]')).toBeNull();
    expect(contours()).toHaveLength(0);
    await user.click(row);
    expect(row).toHaveAttribute('aria-checked', 'true');
    expect(contours()).toHaveLength(MASCOMA_CONTOURS.length);
    // The 50 ft line is an index line: the band's index ink, a touch heavier.
    const fifty = document.querySelector('[data-slot="body-map-contour"][data-depth="50"]');
    expect(fifty).toHaveAttribute('stroke', tokenVar('depth-5-index'));
    expect(fifty).toHaveAttribute('stroke-width', '1.2');
    await user.click(row);
    expect(contours()).toHaveLength(0);
  });
});
