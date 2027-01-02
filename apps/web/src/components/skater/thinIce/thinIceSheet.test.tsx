import {
  inchesToCm,
  promiseNudge,
  type SheetAction,
  type SheetReport,
  sheetAudience,
  THIN_ICE_QUESTIONS,
  type ThicknessReadingInput,
  thinFigureNudge,
  thinIceAsks,
  thinIceOf,
  toReportInput,
  type Units,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UnitsProvider } from '@/lib/units';
import {
  NOTED_READING_KEY,
  NUDGE_ADD,
  NUDGE_ADDED,
  NUDGE_DEBOUNCE_MS,
  NUDGE_DISMISS,
  useDismissedNudges,
} from '../sheet/WritingNudges';
import { ThinIceSheet } from './thinIceStoryParts';

const reading = (inches: number, key = 'reading:1'): SheetAction => ({
  type: 'select',
  field: 'thickness',
  key,
  value: { method: 'measured', valueCm: inchesToCm(inches) },
});
const suits = (value: 'beginner_friendly' | 'dont_go'): SheetAction => ({
  type: 'select',
  field: 'suitability',
  key: value,
  value,
});

const saw = (value: 'on_ice' | 'shore' | 'secondhand'): SheetAction => ({
  type: 'select',
  field: 'observedFrom',
  key: value,
  value,
});

function open(start: SheetAction[] = [], id = 'r1', units: Units = 'us') {
  let latest: SheetReport | undefined;
  const view = render(
    <UnitsProvider units={units}>
      <ThinIceSheet
        id={id}
        start={start}
        onReport={(r) => {
          latest = r;
        }}
      />
    </UnitsProvider>,
  );
  const report = () => {
    if (latest === undefined) throw new Error('not rendered');
    return latest;
  };
  return { ...view, report, sheet: () => report().sheet };
}

const REASON =
  'The thinnest you found was under 2″, so we’ve set this to Experienced only. You can make it Don’t go.';

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));

beforeEach(() => {
  vi.useFakeTimers();
  useDismissedNudges.setState({ dismissed: {} });
});
afterEach(() => vi.useRealTimers());

const FIGURE = { valueCm: inchesToCm(1.5), asTyped: { unit: 'in', low: '1.5' } } as const;

describe('who it is for, with nothing over 2″', () => {
  it('rests on Experienced only, with the other two unavailable and the reason said', () => {
    const s = open([saw('on_ice'), reading(1.5)]);
    expect(button('Experienced only')).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Not for beginners', 'Beginner-friendly']) {
      const chip = button(name);
      expect(chip).toHaveAttribute('aria-disabled', 'true');
      // Still reachable, so its reason can be heard.
      expect(chip).not.toBeDisabled();
      expect(chip).toHaveAccessibleDescription(REASON);
      fireEvent.click(chip);
    }
    expect(s.sheet().fields.suitability.chips).toEqual([]);
    expect(sheetAudience(s.sheet())).toBe('experienced_only');
  });

  it('looks and says that it was set for them, until they pick it', () => {
    open([saw('on_ice'), reading(1.5)]);
    expect(button('Experienced only')).toHaveAttribute('data-assumed');
    expect(button('Experienced only')).toHaveAccessibleDescription(REASON);
    click('Experienced only');
    expect(button('Experienced only')).not.toHaveAttribute('data-assumed');
    expect(screen.queryByText(REASON)).toBeNull();
    expect(
      screen.getByText(/so this goes out for experienced skaters, or as Don’t go/),
    ).toBeVisible();
    click("Don't go");
    expect(button("Don't go")).not.toHaveAttribute('data-assumed');
  });

  it('never says a range that goes over 2″ doesn’t', () => {
    open([saw('on_ice'), reading(1.5)]);
    const box = screen.getByLabelText('Thickness in inches');
    for (const typed of ['1-3', '1 1/2 - 3', '0-4']) {
      fireEvent.change(box, { target: { value: typed } });
      expect(screen.getByText(REASON)).toBeVisible();
    }
    fireEvent.change(box, { target: { value: '1+' } });
    expect(screen.getByText(/^At least 1″ could still be under 2″, so/)).toBeVisible();
    expect(screen.queryByText(/nothing over 2″/i)).toBeNull();
  });

  it('leaves How was it? alone: a thin skate can be Great', () => {
    const s = open([saw('on_ice'), reading(1.5)]);
    click('Great');
    expect(button('Great')).toHaveAttribute('aria-pressed', 'true');
    expect(toReportInput(s.sheet())).toMatchObject({
      skateQuality: 'great',
      suitability: 'experienced_only',
    });
  });

  it('takes Don’t go, and rests on Experienced only when it is taken back', () => {
    const s = open([saw('on_ice'), reading(1.5)]);
    click("Don't go");
    expect(sheetAudience(s.sheet())).toBe('dont_go');
    click("Don't go");
    expect(sheetAudience(s.sheet())).toBe('experienced_only');
    // A click on the one it rests on never leaves it with none.
    click('Experienced only');
    click('Experienced only');
    expect(sheetAudience(s.sheet())).toBe('experienced_only');
  });

  it('adds nothing for somebody who hasn’t said they were out there, and names the two to pick from', () => {
    const s = open([reading(1.5)]);
    expect(sheetAudience(s.sheet())).toBeUndefined();
    expect(button('Experienced only')).toHaveAttribute('aria-pressed', 'false');
    expect(button('Not for beginners')).toHaveAttribute('aria-disabled', 'true');
    expect(
      screen.getByText(
        'The thinnest you found was under 2″, so the two to pick from are Experienced only and Don’t go.',
      ),
    ).toBeVisible();
    click('Experienced only');
    expect(sheetAudience(s.sheet())).toBe('experienced_only');
    click('Experienced only');
    expect(sheetAudience(s.sheet())).toBeUndefined();
  });

  it('offers somebody who looked from shore Don’t go alone, and says what it took off', () => {
    const s = open([suits('beginner_friendly'), reading(1.5), saw('shore')]);
    for (const name of ['Experienced only', 'Not for beginners', 'Beginner-friendly'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(
      screen.getByText(
        'You looked from shore, so we’ve taken off Beginner-friendly. You can pick Don’t go, or leave it blank.',
      ),
    ).toBeVisible();
    expect(screen.queryByText(THIN_ICE_QUESTIONS.audienceMoved)).toBeNull();
    // The thin-ice questions are still asked: the warning goes out with it.
    expect(screen.getByText(THIN_ICE_QUESTIONS.title)).toBeVisible();
    expect(toReportInput(s.sheet()).suitability).toBeUndefined();
    click("Don't go");
    expect(toReportInput(s.sheet()).suitability).toBe('dont_go');
    click("Don't go");
    expect(toReportInput(s.sheet()).suitability).toBeUndefined();
  });

  it('gives their own answer back when the reading is corrected', () => {
    const s = open([suits('beginner_friendly'), reading(1.5)]);
    expect(sheetAudience(s.sheet())).toBe('experienced_only');
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '4.5' } });
    expect(sheetAudience(s.sheet())).toBe('beginner_friendly');
    expect(button('Beginner-friendly')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText(/under 2″, so/)).toBeNull();
    click('Beginner-friendly');
    expect(sheetAudience(s.sheet())).toBeUndefined();
  });

  it('is all the author’s with one thin spot on a thicker lake, and the warning still shows', () => {
    const s = open([reading(5), reading(1, 'reading:2')]);
    for (const name of ["Don't go", 'Experienced only', 'Not for beginners', 'Beginner-friendly']) {
      expect(button(name)).not.toHaveAttribute('aria-disabled');
    }
    expect(screen.queryByText(/under 2″, so/)).toBeNull();
    click('Beginner-friendly');
    const sent = toReportInput(s.sheet());
    expect(sent.suitability).toBe('beginner_friendly');
    expect(thinIceOf(sent.iceThickness)).toMatchObject({ found: '1″', throughout: false });
    // The optional questions are still asked: they are about the thin spot.
    expect(screen.getByRole('region', { name: THIN_ICE_QUESTIONS.title })).toBeInTheDocument();
    // Taking the thicker reading away leaves only thin ice, and holds it again.
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0] as HTMLElement);
    click('Remove reading');
    expect(sheetAudience(s.sheet())).toBe('experienced_only');
  });

  it('is open at exactly 2″, and for a spot that didn’t hold alone', () => {
    const spot: SheetAction = {
      type: 'select',
      field: 'thickness',
      key: 'reading:1',
      value: { method: 'estimated', supportable: false, where: { sector: 'N' } },
    };
    for (const start of [reading(2), spot]) {
      const { unmount } = open([start]);
      expect(button('Beginner-friendly')).not.toHaveAttribute('aria-disabled');
      unmount();
    }
  });
});

describe('the optional questions', () => {
  const questions = () => screen.queryByRole('region', { name: THIN_ICE_QUESTIONS.title });

  it.each([
    ['2', 'inches', true],
    ['2.01', 'inches', false],
    ['5', 'centimeters', true],
    ['5.08', 'centimeters', true],
    ['5.1', 'centimeters', false],
  ] as const)('come with the warning, never without it: %s %s', (typed, word, thin) => {
    const s = open([reading(6)], 'r1', word === 'centimeters' ? 'metric' : 'us');
    fireEvent.change(screen.getByLabelText(`Thickness in ${word}`), { target: { value: typed } });
    expect(questions() !== null).toBe(thin);
    expect(thinIceOf(toReportInput(s.sheet()).iceThickness) !== null).toBe(thin);
  });

  it('come for a spot that didn’t hold, which the report warns of too', () => {
    const s = open([
      {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: inchesToCm(5), supportable: false },
      },
    ]);
    expect(questions()).toBeInTheDocument();
    expect(thinIceOf(toReportInput(s.sheet()).iceThickness)).not.toBeNull();
  });

  it('come at 2″ or less, and say when the author’s own audience was changed', () => {
    open([reading(2.1)]);
    expect(questions()).toBeNull();
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '1.96' } });
    expect(questions()).toBeInTheDocument();
    expect(
      within(questions() as HTMLElement).queryByText(THIN_ICE_QUESTIONS.audienceMoved),
    ).toBeNull();
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '3' } });
    click('Beginner-friendly');
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '1' } });
    expect(
      within(questions() as HTMLElement).getByText(THIN_ICE_QUESTIONS.audienceMoved),
    ).toBeInTheDocument();
    // The reason itself is said once, beside the row it holds.
    expect(screen.getAllByText(REASON)).toHaveLength(1);
  });

  it('go with the report, take back one at a time, and leave nothing behind', () => {
    const s = open([reading(1.5)]);
    const sent = () => toReportInput(s.sheet()).thinIceContext;
    expect(sent()).toBeUndefined();
    click('Stayed near shore');
    click('Ice claws');
    click('Throw rope');
    click('With others');
    expect(sent()).toEqual({
      reach: 'near_shore',
      gear: ['ice_claws', 'throw_rope'],
      company: 'with_others',
    });
    click('On my own');
    click('Ice claws');
    expect(sent()).toEqual({ reach: 'near_shore', gear: ['throw_rope'], company: 'alone' });
    click('On my own');
    click('Throw rope');
    click('Stayed near shore');
    expect(sent()).toBeUndefined();
  });

  it('ask somebody who was told of it about whoever was out there', () => {
    const s = open([reading(1.5), saw('secondhand')]);
    const region = within(questions() as HTMLElement);
    const { questions: words } = thinIceAsks('secondhand');
    for (const line of [words.lead, words.reach, words.gear, words.company])
      expect(region.getByText(line)).toBeVisible();
    expect(region.queryByRole('button', { name: 'On my own' })).toBeNull();
    fireEvent.click(region.getByRole('button', { name: 'On their own' }));
    expect(toReportInput(s.sheet()).thinIceContext).toEqual({ company: 'alone' });
  });

  it('leave what they had with them to the accident part, when someone went through', () => {
    const gear = () => screen.queryByRole('group', { name: THIN_ICE_QUESTIONS.gear });
    const { unmount } = open([reading(1.5)]);
    expect(gear()).toBeInTheDocument();
    unmount();
    const told = { type: 'setScalar', key: 'accident', value: { who: ['me'] } } as const;
    open([reading(1.5), told]);
    expect(questions()).toBeInTheDocument();
    expect(gear()).toBeNull();
  });

  it('are kept but not sent once the reading is no longer thin', () => {
    const s = open([reading(1.5)]);
    click('Skated it');
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '4' } });
    expect(toReportInput(s.sheet()).thinIceContext).toBeUndefined();
    fireEvent.change(screen.getByLabelText('Thickness in inches'), { target: { value: '1' } });
    expect(toReportInput(s.sheet()).thinIceContext).toEqual({ reach: 'skated_it' });
  });
});

describe('the nudges under the note', () => {
  const note = () => screen.getByRole('textbox', { name: 'Anything else about this lake' });
  const write = (value: string) => fireEvent.change(note(), { target: { value } });
  const rest = () => act(() => vi.advanceTimersByTime(NUDGE_DEBOUNCE_MS));

  it('waits for a pause, quotes the promise, and is heard politely', () => {
    open();
    write('Should be good to go tomorrow');
    act(() => vi.advanceTimersByTime(NUDGE_DEBOUNCE_MS - 1));
    expect(screen.queryByText(/can sound like a promise/)).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    const words = screen.getByText(/can sound like a promise/);
    expect(words).toHaveAttribute('role', 'status');
    expect(words.textContent).toBe(promiseNudge('good to go tomorrow'));
    // Taken out of the writing, it goes at once.
    write('Glass all morning');
    expect(screen.queryByText(/can sound like a promise/)).toBeNull();
  });

  it('turned down, it stays down for this report, and focus goes back to the writing', () => {
    const first = open();
    write('Should be good to go tomorrow');
    rest();
    click(NUDGE_DISMISS.promise);
    expect(note()).toHaveFocus();
    write('Should be good to go Friday');
    rest();
    expect(screen.queryByText(/can sound like a promise/)).toBeNull();
    first.unmount();
    // Another report's writing is asked about on its own.
    open([], 'r2');
    write('Should be good to go tomorrow');
    rest();
    expect(screen.getByText(/can sound like a promise/)).toBeInTheDocument();
  });

  it('offers a thin figure as an estimate, which brings the thin ice questions with it', () => {
    const s = open();
    write('About 1.5" by the ramp');
    rest();
    expect(screen.getByText(thinFigureNudge(FIGURE))).toBeInTheDocument();
    click(NUDGE_ADD);
    const [chip] = s.sheet().fields.thickness.chips;
    expect(chip?.key).toBe(NOTED_READING_KEY);
    const value = chip?.value as ThicknessReadingInput;
    expect(value.method).toBe('estimated');
    expect(value.valueCm).toBeCloseTo(inchesToCm(1.5), 5);
    expect(screen.getByText(NUDGE_ADDED)).toHaveAttribute('role', 'status');
    expect(note()).toHaveFocus();
    expect(screen.getByRole('region', { name: THIN_ICE_QUESTIONS.title })).toBeInTheDocument();
    // The writing is theirs, untouched.
    expect(s.sheet().scalars.notes).toBe('About 1.5" by the ramp');
    // Taken off the sheet and another given instead, "added" would be about a reading that is gone.
    click('Remove');
    click('Remove reading');
    click('Under 2"');
    expect(screen.queryByText(NUDGE_ADDED)).toBeNull();
  });

  it('asks nothing about a figure once a reading was given, or it was turned down', () => {
    open([reading(3)]);
    write('About 1.5" by the ramp');
    rest();
    expect(screen.queryByText(thinFigureNudge(FIGURE))).toBeNull();
    click('Remove');
    click('Remove reading');
    expect(screen.getByText(thinFigureNudge(FIGURE))).toBeInTheDocument();
    click(NUDGE_DISMISS.figure);
    expect(screen.queryByText(thinFigureNudge(FIGURE))).toBeNull();
  });
});
