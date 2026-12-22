import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MapFloatContext } from '../map/MapFloat';
import { ReportTrackKey, TrackKeyPlate, trackKeyTitle } from './ReportTrackKey';

describe('trackKeyTitle', () => {
  it('names the author by first name, the viewer’s own as theirs, and nobody it can’t name', () => {
    expect(trackKeyTitle({ own: false, displayName: 'Kate Donovan' })).toBe('Kate’s track');
    expect(trackKeyTitle({ own: false, displayName: '  Pat  ' })).toBe('Pat’s track');
    expect(trackKeyTitle({ own: true, displayName: 'Kate Donovan' })).toBe('Your track');
    expect(trackKeyTitle({ own: false, displayName: null })).toBe('The skater’s track');
    expect(trackKeyTitle({ own: false, displayName: '   ' })).toBe('The skater’s track');
    expect(trackKeyTitle({ own: false, displayName: 'Kate Donovan', deleted: true })).toBe(
      'The skater’s track',
    );
  });
});

describe('TrackKeyPlate', () => {
  it('names the track and the device it was recorded on, the device in its own case', () => {
    render(<TrackKeyPlate title="Kate’s track" credit="Garmin fēnix 8" />);
    const key = document.querySelector<HTMLElement>('[data-slot="track-key"]') as HTMLElement;
    expect(key).toHaveTextContent('Kate’s trackRecorded on Garmin fēnix 8');
    const credit = key.querySelector<HTMLElement>('[data-slot="device-credit"]') as HTMLElement;
    expect(credit).toHaveTextContent('Recorded on Garmin fēnix 8');
    expect(credit.className).not.toMatch(/uppercase|capitalize|lowercase/);
    expect(screen.getByText('Garmin fēnix 8')).toBeInTheDocument();
  });

  it('names the track alone when no device is credited', () => {
    for (const credit of [undefined, null, '', '  ']) {
      const { container, unmount } = render(<TrackKeyPlate title="Kate’s track" credit={credit} />);
      expect(container).toHaveTextContent(/^Kate’s track$/);
      expect(container.querySelector('[data-slot="device-credit"]')).toBeNull();
      unmount();
    }
  });
});

describe('ReportTrackKey', () => {
  const author = { own: false, displayName: 'Kate Donovan' };

  it('floats over the map, into its float slot, only while there is a track', () => {
    const slot = document.createElement('div');
    document.body.append(slot);
    const { rerender } = render(
      <MapFloatContext.Provider value={slot}>
        <ReportTrackKey hasTrack author={author} credit="Garmin fēnix 8" />
      </MapFloatContext.Provider>,
    );
    const float = slot.querySelector<HTMLElement>('[data-slot="map-float"]') as HTMLElement;
    expect(float).toHaveClass('md:top-(--space-4)', 'md:bottom-auto');
    expect(float).toHaveTextContent('Kate’s trackRecorded on Garmin fēnix 8');
    rerender(
      <MapFloatContext.Provider value={slot}>
        <ReportTrackKey hasTrack={false} author={author} credit="Garmin fēnix 8" />
      </MapFloatContext.Provider>,
    );
    expect(slot).toBeEmptyDOMElement();
    slot.remove();
  });
});
