import {
  ACCIDENT_OUTCOME_LABELS,
  ACCIDENT_QUESTIONS,
  ACCIDENT_WAIT,
  type SheetReport,
  sheetReducer,
  THIN_ICE_QUESTIONS,
} from '@skating/core';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { spotOf } from '@/lib/accidentSpot';
import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { ACCIDENT, accidentReport, OFF_ICE, WENT_IN, ZONE } from '../accident/accidentFixtures';
import { AccidentSheetPart } from '../accident/accidentStoryParts';
import { AccidentPanel } from './AccidentPanel';

const h = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock('@/lib/analytics', () => ({ useAnalytics: () => ({ capture: h.capture }) }));

const HOUR = 3_600_000;
let report: SheetReport;
const held = () => report.sheet.scalars.accident;
const show = (start: SheetReport, props: Partial<Parameters<typeof AccidentSheetPart>[0]> = {}) =>
  render(
    <AccidentSheetPart
      start={start}
      onReport={(r) => {
        report = r;
      }}
      {...props}
    />,
  );
const plain = (): SheetReport => {
  const { accident: _none, ...scalars } = accidentReport('r').sheet.scalars;
  return { ...accidentReport('r'), sheet: { ...accidentReport('r').sheet, scalars } };
};
const ended = (start: SheetReport, ms = OFF_ICE): SheetReport => ({
  ...start,
  sheet: sheetReducer(start.sheet, {
    type: 'select',
    field: 'endTime',
    key: 'chosen',
    value: { ms, precision: 'minute' },
  }),
});
const pressed = (name: string) =>
  screen.getByRole('button', { name }).getAttribute('aria-pressed') === 'true';
/** *Not sure* is an answer to why it was weak as well. */
const unsure = () =>
  within(screen.getByRole('group', { name: ACCIDENT_QUESTIONS.at })).getByRole('button', {
    name: ACCIDENT_QUESTIONS.atUnsure,
  });
const time = () => screen.getByLabelText(ACCIDENT_QUESTIONS.at, { selector: 'input' });

beforeEach(() => h.capture.mockReset());
afterEach(() => vi.useRealTimers());

describe('the row, before anyone went through', () => {
  it('is one quiet row, and Add opens the section with the keyboard in it', () => {
    show(plain());
    expect(screen.queryByText(ACCIDENT_QUESTIONS.emergency)).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: `${ACCIDENT_QUESTIONS.add}: ${ACCIDENT_QUESTIONS.row}` }),
    );
    expect(screen.getByText(ACCIDENT_QUESTIONS.emergency)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: ACCIDENT_QUESTIONS.row })).toHaveFocus();
    expect(held()).toEqual({ who: [] });
    // That it was added, and nothing it says.
    expect(h.capture.mock.calls).toEqual([['accident_section_added', { entry: 'report_sheet' }]]);
  });

  it('a sheet that opens with one already there keeps the keyboard where it was', () => {
    show(accidentReport('r'));
    expect(screen.getByRole('heading', { name: ACCIDENT_QUESTIONS.row })).not.toHaveFocus();
  });

  it('is off analytics altogether, the chips’ own words included', () => {
    show(accidentReport('r'));
    expect(document.querySelector('[data-slot="accident-section"]')).toHaveClass('ph-no-capture');
  });
});

describe('who and how', () => {
  it('takes both, asks nobody for a name, and lets each go again', () => {
    show(accidentReport('r'));
    fireEvent.click(screen.getByRole('button', { name: 'Me' }));
    expect(screen.queryByText(ACCIDENT_QUESTIONS.companion)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Someone in my group' }));
    expect(screen.getByText(ACCIDENT_QUESTIONS.companion)).toBeInTheDocument();
    expect(held()?.who).toEqual(['me', 'companion']);
    fireEvent.click(screen.getByRole('button', { name: 'Me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Someone in my group' }));
    expect(held()?.who).toEqual([]);
    expect(screen.queryByRole('textbox', { name: /name/i })).toBeNull();
  });

  it('brings a refused Post to the question it needs, until it’s answered', () => {
    show(accidentReport('r'), { needsWho: true });
    expect(screen.getByRole('button', { name: 'Me' })).toHaveFocus();
    expect(screen.getByText('Needed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Me' }));
    expect(screen.queryByText('Needed')).toBeNull();
  });

  it('asks how everyone is, says who sees it, and lets it be taken back', () => {
    show(accidentReport('r'));
    const okay = screen.getByRole('button', { name: ACCIDENT_OUTCOME_LABELS.okay });
    expect(screen.getByText(ACCIDENT_QUESTIONS.outcomeHint)).toBeInTheDocument();
    fireEvent.click(okay);
    expect(held()?.outcome).toBe('okay');
    expect(document.querySelector('[data-slot="accident-wait"]')).toBeNull();
    fireEvent.click(okay);
    expect(held()).not.toHaveProperty('outcome');
  });

  it('for the hardest answer, says to wait if they can, and takes nothing away', () => {
    show(accidentReport('r'));
    const controls = screen.getAllByRole('button').length;
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_OUTCOME_LABELS.serious }));
    const note = document.querySelector('[data-slot="accident-wait"]') as HTMLElement;
    for (const line of [ACCIDENT_WAIT.sorry, ACCIDENT_WAIT.title, ...ACCIDENT_WAIT.reminders])
      expect(within(note).getByText(line)).toBeInTheDocument();
    expect(within(note).getByText(ACCIDENT_WAIT.spot)).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(controls);
  });

  it('asks what they had with them, keeping what was said under Thickness', () => {
    const start = accidentReport('r', { who: ['me'] });
    const scalars = { ...start.sheet.scalars, thinIceContext: { reach: 'near_shore' as const } };
    show({ ...start, sheet: { ...start.sheet, scalars } });
    const gear = within(screen.getByRole('group', { name: THIN_ICE_QUESTIONS.gear }));
    const said = () => report.sheet.scalars.thinIceContext;
    fireEvent.click(gear.getByRole('button', { name: 'Ice claws' }));
    fireEvent.click(gear.getByRole('button', { name: 'Throw rope' }));
    expect(said()).toEqual({ reach: 'near_shore', gear: ['ice_claws', 'throw_rope'] });
    expect(gear.getByRole('button', { name: 'Ice claws' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(gear.getByRole('button', { name: 'Ice claws' }));
    fireEvent.click(gear.getByRole('button', { name: 'Throw rope' }));
    // None picked is no answer, not "nothing with us".
    expect(said()).toEqual({ reach: 'near_shore' });
  });

  it('takes the reasons, the way out and the words, an emptied box being no answer', () => {
    show(accidentReport('r', { who: ['me'] }));
    fireEvent.click(screen.getByRole('button', { name: 'Current or a spring' }));
    fireEvent.click(screen.getByRole('button', { name: 'On their own' }));
    const box = (name: string) => screen.getByRole('textbox', { name });
    fireEvent.change(box(ACCIDENT_QUESTIONS.whyNote), { target: { value: 'The brook.' } });
    fireEvent.change(box(ACCIDENT_QUESTIONS.outNote), { target: { value: 'Ice claws.' } });
    fireEvent.change(box(ACCIDENT_QUESTIONS.rescue), { target: { value: 'A neighbor.' } });
    expect(held()).toEqual({
      who: ['me'],
      whyWeak: ['current'],
      whyNote: 'The brook.',
      gotOut: ['self'],
      gotOutNote: 'Ice claws.',
      rescue: 'A neighbor.',
    });
    fireEvent.change(box(ACCIDENT_QUESTIONS.rescue), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Current or a spring' }));
    expect(held()).not.toHaveProperty('rescue');
    expect(held()).not.toHaveProperty('whyWeak');
  });
});

describe('about when', () => {
  it('asks for a clock alone, and reads the day from when they got off', () => {
    show(ended(accidentReport('r')));
    expect(time()).toHaveAttribute('type', 'time');
    fireEvent.change(time(), { target: { value: '13:00' } });
    expect(held()?.at).toBe(WENT_IN);
    // The day is the report's, so none is said here.
    expect(screen.queryByText(/Jan 15/)).toBeNull();
    fireEvent.change(time(), { target: { value: '' } });
    expect(held()).not.toHaveProperty('at');
  });

  it('with no end time, is the last such clock', () => {
    vi.useFakeTimers({ now: OFF_ICE + 2 * HOUR, toFake: ['Date'] });
    show(accidentReport('r'));
    fireEvent.change(time(), { target: { value: '13:00' } });
    expect(held()?.at).toBe(WENT_IN);
  });

  it('takes Not sure, in place of a time or on its own, and a time after it', () => {
    show(ended(accidentReport('r', { who: ['me'], at: WENT_IN })));
    fireEvent.click(unsure());
    expect(held()).not.toHaveProperty('at');
    expect(unsure().getAttribute('aria-pressed') === 'true').toBe(true);
    fireEvent.click(unsure());
    expect(unsure().getAttribute('aria-pressed') === 'true').toBe(false);
    fireEvent.click(unsure());
    fireEvent.change(time(), { target: { value: '13:00' } });
    expect(unsure().getAttribute('aria-pressed') === 'true').toBe(false);
    expect(held()?.at).toBe(WENT_IN);
  });

  it('goes with the end time when that moves to another day', () => {
    function Moving() {
      const [r, setR] = useState(ended(accidentReport('r', { who: ['me'], at: WENT_IN })));
      report = r;
      return (
        <>
          <button type="button" onClick={() => setR((was) => ended(was, OFF_ICE - 48 * HOUR))}>
            Two days before
          </button>
          <AccidentPanel
            report={r}
            setReport={setR as never}
            dispatch={(action) =>
              setR((was) => ({ ...was, sheet: sheetReducer(was.sheet, action) }))
            }
            timeZone={ZONE}
            spot={{} as never}
            needsWho={false}
            canPin={false}
          />
        </>
      );
    }
    render(<Moving />);
    fireEvent.click(screen.getByRole('button', { name: 'Two days before' }));
    expect(held()?.at).toBe(WENT_IN - 48 * HOUR);
  });
});

describe('the spot', () => {
  it('is picked and goes with the report, with nothing more to press', () => {
    show(accidentReport('r'));
    fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.pickSpot }));
    expect(screen.getByText(ACCIDENT_QUESTIONS.spotPicked)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot })).toBeEnabled();
    expect(screen.queryByRole('button', { name: ACCIDENT_QUESTIONS.pinNow })).toBeNull();
  });

  it.each(['serious', 'died'] as const)(
    'can go up by itself when the answer is %s',
    async (outcome) => {
      show(accidentReport('r', { who: ['me'], outcome }));
      expect(screen.queryByRole('button', { name: ACCIDENT_QUESTIONS.pinNow })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.pickSpot }));
      expect(screen.getByText(ACCIDENT_QUESTIONS.spotPickedNow)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot })).toBeEnabled();
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: ACCIDENT_QUESTIONS.pinNow }));
      });
      expect(screen.getByRole('status')).toHaveTextContent(ACCIDENT_QUESTIONS.pinned);
      expect(screen.queryByRole('button', { name: ACCIDENT_WEB_WORDS.moveSpot })).toBeNull();
    },
  );

  it('isn’t asked of someone who can’t put hazards on the map', () => {
    show(accidentReport('r', { who: ['me'], outcome: 'serious' }), { canPin: false });
    expect(screen.queryByRole('group', { name: ACCIDENT_QUESTIONS.where })).toBeNull();
    expect(screen.queryByText(ACCIDENT_WAIT.spot)).toBeNull();
  });
});

describe('taking it off', () => {
  const remove = () =>
    fireEvent.click(
      screen.getByRole('button', {
        name: `${ACCIDENT_QUESTIONS.remove}: ${ACCIDENT_QUESTIONS.row}`,
      }),
    );

  it('goes back to the row, a spot nobody has seen with it', () => {
    show(accidentReport('r', ACCIDENT as never, {}));
    remove();
    expect(held()).toBeUndefined();
    expect(spotOf(report)).toBeUndefined();
    expect(screen.queryByText(ACCIDENT_WEB_WORDS.pinStays)).toBeNull();
  });

  it('says the spot stays once it’s on the map', () => {
    show(accidentReport('r', { who: ['me'] }, { hazardId: 'h1' }));
    remove();
    expect(screen.getByText(ACCIDENT_WEB_WORDS.pinStays)).toBeInTheDocument();
  });
});

describe('who it’s for, after someone went through', () => {
  const beginner = () => screen.getByRole('button', { name: 'Beginner-friendly' });

  it('can’t be Beginner-friendly, and says why; any other answer goes on and comes off', () => {
    show(accidentReport('r'));
    expect(beginner()).toHaveAttribute('aria-disabled', 'true');
    expect(beginner()).toHaveAccessibleDescription(ACCIDENT_QUESTIONS.audience);
    fireEvent.click(screen.getByRole('button', { name: 'Not for beginners' }));
    expect(pressed('Not for beginners')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Not for beginners' }));
    expect(pressed('Not for beginners')).toBe(false);
  });

  it('gives thin ice’s reason where that holds it tighter', () => {
    const start = accidentReport('r');
    show({
      ...start,
      sheet: sheetReducer(start.sheet, {
        type: 'select',
        field: 'thickness',
        key: 'reading:1',
        value: { method: 'measured', valueCm: 3.8 },
      }),
    });
    expect(beginner()).toHaveAccessibleDescription(/^The thinnest you found was under 2″, so/);
    expect(screen.queryByText(ACCIDENT_QUESTIONS.audience)).toBeNull();
  });

  it('is asked as ever on a report where nobody did', () => {
    show(plain());
    expect(beginner()).not.toHaveAttribute('aria-disabled', 'true');
  });
});
