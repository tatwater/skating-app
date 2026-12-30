import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UnitsProvider } from '@/lib/units';
import { WeatherCorrection } from './WeatherCorrection';

describe('WeatherCorrection (5.22)', () => {
  it('starts from the archive’s hour and stores what the author saw, as theirs', () => {
    const onChange = vi.fn();
    const onDone = vi.fn();
    render(
      <WeatherCorrection
        initial={{ airTempC: -10, windSpeedKph: 16, windDir: 'NW', sky: 'clear', source: 'user' }}
        onChange={onChange}
        onDone={onDone}
      />,
    );
    expect(screen.getByLabelText('Air °F')).toHaveValue('14');
    expect(screen.getByLabelText('Wind mph')).toHaveValue('10');
    fireEvent.change(screen.getByLabelText('Air °F'), { target: { value: '16' } });
    expect(onChange.mock.lastCall?.[0]).toMatchObject({
      windDir: 'NW',
      sky: 'clear',
      source: 'user',
    });
    expect(onChange.mock.lastCall?.[0].airTempC).toBeCloseTo(-8.89, 1);
    fireEvent.change(screen.getByLabelText('Wind mph'), { target: { value: '14' } });
    expect(onChange.mock.lastCall?.[0].windSpeedKph).toBeCloseTo(22.5, 0);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: 'ne ' } });
    expect(onChange.mock.lastCall?.[0].windDir).toBe('NE');
    fireEvent.click(screen.getByRole('button', { name: 'Partly cloudy' }));
    expect(onChange.mock.lastCall?.[0].sky).toBe('partly_cloudy');
    fireEvent.click(screen.getByRole('button', { name: 'Partly cloudy' }));
    expect(onChange.mock.lastCall?.[0].sky).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Snow' }));
    expect(onChange.mock.lastCall?.[0].precip).toBe('snow');
    fireEvent.click(screen.getByRole('button', { name: 'Snow' }));
    expect(onChange.mock.lastCall?.[0].precip).toBeUndefined();
    // A number the author cleared, or one that isn't a number, is left out rather than guessed.
    fireEvent.change(screen.getByLabelText('Air °F'), { target: { value: 'x' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: ' ' } });
    expect(onChange.mock.lastCall?.[0].airTempC).toBeUndefined();
    expect(onChange.mock.lastCall?.[0].windDir).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalled();
  });

  it('asks in the units they read in, and keeps the exact figure of a box they leave alone', () => {
    const onChange = vi.fn();
    render(
      <UnitsProvider units="metric">
        <WeatherCorrection
          initial={{ airTempC: -9.7, windSpeedKph: 16.4, sky: 'clear', source: 'user' }}
          onChange={onChange}
          onDone={vi.fn()}
        />
      </UnitsProvider>,
    );
    expect(screen.getByLabelText('Air °C')).toHaveValue('-10');
    expect(screen.getByLabelText('Air °C')).toHaveAttribute('inputmode', 'text'); // a minus to hand
    expect(screen.getByLabelText('Wind km/h')).toHaveValue('16');
    fireEvent.click(screen.getByRole('button', { name: 'Snow' }));
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ airTempC: -9.7, windSpeedKph: 16.4 });
    fireEvent.change(screen.getByLabelText('Air °C'), { target: { value: '-12' } });
    expect(onChange.mock.lastCall?.[0]).toMatchObject({ airTempC: -12, windSpeedKph: 16.4 });
  });

  it('opens blank on an hour the archive doesn’t have', () => {
    render(<WeatherCorrection initial={{ source: 'user' }} onChange={vi.fn()} onDone={vi.fn()} />);
    expect(screen.getByLabelText('Air °F')).toHaveValue('');
    expect(screen.getByLabelText('Wind mph')).toHaveValue('');
  });
});
