import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { DeviceCredit } from './DeviceCredit';

describe('DeviceCredit', () => {
  it('names the device after "via", the device set apart', () => {
    const { container } = render(<DeviceCredit credit="Garmin fēnix 8" />);
    const credit = container.querySelector('[data-slot="device-credit"]');
    expect(credit).toHaveTextContent('via Garmin fēnix 8');
    expect(screen.getByText('Garmin fēnix 8')).toHaveClass('font-medium');
  });

  it('reads "Recorded on" where it stands alone, and keeps a caller’s class', () => {
    const { container } = render(
      <DeviceCredit credit="Garmin" lead="recordedOn" className="text-assist" />,
    );
    const credit = container.querySelector('[data-slot="device-credit"]');
    expect(credit).toHaveTextContent('Recorded on Garmin');
    expect(credit).toHaveClass('text-assist');
  });

  it('draws the credit bare, exactly as served, with no lead words', () => {
    const { container } = render(
      <DeviceCredit credit="Garmin fēnix 8" lead="none" className="x" />,
    );
    const credit = container.querySelector('[data-slot="device-credit"]');
    expect(credit?.textContent).toBe('Garmin fēnix 8');
    expect(credit).toHaveClass('x');
    expect(credit?.className).not.toMatch(/uppercase|capitalize|font-medium/);
    expect(credit?.querySelector('span')).toBeNull();
    const { container: blank } = render(<DeviceCredit credit="  " lead="none" />);
    expect(blank).toBeEmptyDOMElement();
  });

  it('draws nothing without a credit: our own recordings and imports carry none', () => {
    for (const credit of [undefined, null, '', '   ']) {
      const { container } = render(<DeviceCredit credit={credit} />);
      expect(container).toBeEmptyDOMElement();
    }
  });

  it('is text, never markup', () => {
    const { container } = render(<DeviceCredit credit="<b>fēnix</b>" />);
    expect(container.querySelector('b')).toBeNull();
    expect(container).toHaveTextContent('via <b>fēnix</b>');
  });
});
