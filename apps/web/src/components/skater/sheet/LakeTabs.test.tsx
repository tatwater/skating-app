import { emptySheet, type SheetReport, sheetReducer } from '@skating/core';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LakeTabs, topWords } from './LakeTabs';

const NOW = new Date(2027, 0, 20, 12, 0).getTime();
const at = (day: number, hour: number) => new Date(2027, 0, day, hour, 0).getTime();

/** A report on a lake, with its hours; `start` as *How long* works it out. */
function report(id: string, end: number, start?: number, bodyName = 'Mascoma Lake'): SheetReport {
  const ended = sheetReducer(emptySheet(end, 'b1'), {
    type: 'select',
    field: 'endTime',
    key: 'chosen',
    value: { ms: end, precision: 'minute' },
  });
  const sheet =
    start === undefined
      ? ended
      : sheetReducer(ended, {
          type: 'setScalar',
          key: 'skateStartTime',
          value: start,
        });
  return { id, bodyName, sheet, photos: [] } as unknown as SheetReport;
}

function row(ordered: SheetReport[]) {
  render(
    <LakeTabs
      phone={false}
      ordered={ordered}
      activeId="a"
      refusals={[]}
      standing={[]}
      editing={false}
      inert={false}
      brought={0}
      onSelect={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
  return screen.getAllByRole('tab').map((t) => t.textContent);
}

beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

describe('what a tab says of its time', () => {
  it('the hours, once', () => {
    expect(row([report('a', at(20, 11), at(20, 9))])[0]).toContain('Mascoma Lake9:00–11:00 AM');
  });

  it('both days of a skate over midnight, each once, whatever the other lakes’ days', () => {
    const over = report('a', at(19, 1), at(18, 22));
    expect(row([over])[0]).toContain('Mon–Tue 10:00 PM–1:00 AM');
    expect(row([over, report('b', at(20, 11))])[1]).toContain('Mon–Tue 10:00 PM–1:00 AM');
  });

  it('no start that can’t stand beside its end', () => {
    expect(row([report('a', at(20, 9), at(20, 11))])[0]).toMatch(/Mascoma Lake9:00 AM/);
  });
});

describe('the words at the head', () => {
  const words = (phone: boolean, editing: boolean, of: number) =>
    topWords({ phone, editing, at: 1, of });
  it('count the reports once there’s more than one, and say it’s an edit', () => {
    expect(words(false, false, 1)).toBe('New report');
    expect(words(true, true, 1)).toBe('Editing a post');
    expect(words(false, false, 10)).toBe('Report 1 of 10');
    expect(words(true, false, 10)).toBe('10 reports');
    expect(words(false, true, 3)).toBe('Editing 1 of 3');
    expect(words(true, true, 3)).toBe('Editing 3 reports');
  });
});
