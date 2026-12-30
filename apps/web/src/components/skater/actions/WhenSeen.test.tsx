import { type SeenAnswer, STALE_SIGHTING_MESSAGE } from '@skating/core';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';

import { NOT_SEEN_YET_WORDS, WhenSeen, whenSeenLine } from './WhenSeen';

const HOUR = 3_600_000;
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Saturday, January 16, 2027, 3 PM where this runs. */
const NOW = new Date(2027, 0, 16, 15).getTime();
const on = (day: number, hour: number, minute = 0) =>
  new Date(2027, 0, day, hour, minute).getTime();

beforeAll(() => {
  // The day list scrolls to what's chosen as it opens.
  Element.prototype.scrollIntoView ??= () => {};
});

function open(
  initial?: SeenAnswer,
  { now = NOW, unanswered = undefined as number | undefined } = {},
) {
  const seen: { answer: SeenAnswer | undefined } = { answer: initial };
  function Host() {
    const [answer, setAnswer] = useState(initial);
    seen.answer = answer;
    return (
      <WhenSeen
        answer={answer}
        unanswered={unanswered}
        now={now}
        timeZone={ZONE}
        onAnswer={setAnswer}
      />
    );
  }
  render(<Host />);
  return seen;
}
const chip = (name: string) => screen.getByRole('button', { name });
const line = () => document.querySelector('[data-slot="hazard-seen-line"]')?.textContent;

describe('When did you see it?', () => {
  it('asks nothing of someone in front of it, and says what leaving it means', () => {
    const seen = open();
    expect(line()).toBe('Leave this and it goes up as seen just now.');
    expect(screen.queryByLabelText('The time you saw it')).toBeNull();
    expect(seen.answer).toBeUndefined();
  });

  it('one tap for a day, read back, and the same tap takes it off', () => {
    const seen = open();
    fireEvent.click(chip('Yesterday'));
    expect(seen.answer).toEqual({ at: on(15, 8), exact: false });
    expect(chip('Yesterday')).toHaveAttribute('aria-pressed', 'true');
    expect(chip('Yesterday')).toHaveAccessibleDescription(
      'Goes up as seen yesterday. We’ll count from 8:00 AM, so add the time if you know it.',
    );
    fireEvent.click(chip('Earlier today'));
    expect(seen.answer).toEqual({ at: on(16, 8), exact: false });
    expect(chip('Yesterday')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(chip('Earlier today'));
    expect(seen.answer).toBeUndefined();
  });

  it('a time goes with the day it’s on, and stays with it when the day changes', async () => {
    const seen = open();
    fireEvent.click(chip('Yesterday'));
    fireEvent.click(chip('Another time'));
    const time = screen.getByLabelText('The time you saw it');
    expect(time).toHaveValue('');
    fireEvent.change(time, { target: { value: '14:05' } });
    expect(seen.answer).toEqual({ at: on(15, 14, 5), exact: true });
    expect(line()).toBe('Goes up as seen yesterday, 2:05 PM.');

    await userEvent.click(screen.getByRole('combobox', { name: 'The day you saw it' }));
    const days = await screen.findAllByRole('option');
    expect(days.map((each) => each.textContent)).toEqual([
      'Today',
      'Yesterday',
      'Thursday',
      'Wednesday',
      'Tuesday',
      'Monday',
      'Sunday',
    ]);
    await userEvent.click(screen.getByRole('option', { name: 'Wednesday' }));
    expect(seen.answer).toEqual({ at: on(13, 14, 5), exact: true });

    // The time taken out leaves the day.
    fireEvent.change(screen.getByLabelText('The time you saw it'), { target: { value: '' } });
    expect(seen.answer).toEqual({ at: on(13, 8), exact: false });
    expect(chip('Another time')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip('Another time'));
    expect(seen.answer).toBeUndefined();
    expect(screen.queryByLabelText('The time you saw it')).toBeNull();
  });

  it('takes the time it asks for under the day that was tapped', () => {
    const seen = open();
    fireEvent.click(chip('Yesterday'));
    const time = screen.getByLabelText('The time you saw it');
    fireEvent.change(time, { target: { value: '16:20' } });
    expect(seen.answer).toEqual({ at: on(15, 16, 20), exact: true });
    // Still yesterday's, in the same field: the next digit goes where the last did.
    expect(chip('Yesterday')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('The time you saw it')).toBe(time);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(line()).toBe('Goes up as seen yesterday, 4:20 PM.');
  });

  it('says a time hasn’t come yet, and takes one rounded up as it was typed', () => {
    const seen = open();
    fireEvent.click(chip('Earlier today'));
    const time = screen.getByLabelText('The time you saw it');
    fireEvent.change(time, { target: { value: '23:15' } });
    expect(line()).toBe(NOT_SEEN_YET_WORDS);
    expect(time).toBeInvalid();
    fireEvent.change(time, { target: { value: '15:15' } });
    expect(seen.answer).toEqual({ at: on(16, 15, 15), exact: true });
    expect(time).toBeValid();
    expect(line()).toBe(
      'That’s a few minutes from now. It goes up as seen today, 3:15 PM, so change it if you saw it sooner.',
    );
    fireEvent.change(time, { target: { value: '15:16' } });
    expect(line()).toBe(NOT_SEEN_YET_WORDS);
    expect(whenSeenLine({ at: on(9, 13), exact: true }, undefined, NOW)).toBe(
      STALE_SIGHTING_MESSAGE,
    );
  });

  it('a draft that comes back shows its answer, or says when it was begun', () => {
    open({ at: on(16, 9, 30), exact: true });
    expect(screen.getByLabelText('The time you saw it')).toHaveValue('09:30');
    expect(chip('Earlier today')).toHaveAttribute('aria-pressed', 'true');
    expect(whenSeenLine(undefined, on(15, 15, 15), NOW)).toBe(
      'You started this yesterday, 3:15 PM. Leave this and it goes up as seen then.',
    );
  });

  it('offers no earlier today in the day’s first hour', () => {
    const { unmount } = render(
      <WhenSeen
        answer={{ at: on(16, 0, 10), exact: true }}
        unanswered={undefined}
        now={on(16, 0, 30)}
        timeZone={ZONE}
        onAnswer={() => {}}
      />,
    );
    // One given for today all the same is the picker's.
    expect(chip('Another time')).toHaveAttribute('aria-pressed', 'true');
    unmount();
    open(undefined, { now: on(16, 0, 30) });
    expect(screen.queryByRole('button', { name: 'Earlier today' })).toBeNull();
    expect(chip('Yesterday')).toBeInTheDocument();
  });

  it('promises nothing about the ice (D3)', () => {
    for (const words of [
      whenSeenLine(undefined, undefined, NOW),
      whenSeenLine(undefined, NOW - 5 * HOUR, NOW),
      whenSeenLine({ at: on(15, 8), exact: false }, undefined, NOW),
    ])
      expect(words).not.toMatch(/safe|clear|gone|fresh/i);
  });
});
