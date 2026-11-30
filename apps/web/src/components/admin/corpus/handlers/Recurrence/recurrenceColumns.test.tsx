import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { NAME_DECIDED_ROW } from '../../corpusFixtures';
import { taskRowView } from '../../list/taskRows';
import { COLUMN_HEADS } from '../../words/corpusWords';
import {
  RECURRENCE_COLUMNS,
  recurrenceWideColumns,
  sharedWinters,
  WIDE_WIDTHS,
} from './recurrenceColumns';
import {
  MASCOMA,
  RECURRENCE_BOARD_ROWS,
  RECURRENCE_NOW,
  RUN_WINDOW_ROWS,
  rowOf,
  STALE_OLDER_RUN,
  STALE_PATTERN,
  UNDATED,
} from './recurrenceFixtures';
import type { RecurrenceRow } from './recurrenceModel';

/**
 * Recurrence's two column sets (board 4.8, the library's layout): the wide table — a column a winter
 * of the rows' one window, its least width — and the narrow one, the strip in each row.
 */

const headText = (head: unknown) => {
  const { container } = render(<div>{head as never}</div>);
  return container.textContent;
};

const cellText = (row: RecurrenceRow, column: number, rows = [row]) => {
  const col = recurrenceWideColumns(rows)?.columns[column];
  const { container } = render(
    <div>{col?.cell({ view: taskRowView(row, RECURRENCE_NOW), row, q: '' })}</div>,
  );
  return container;
};

describe('the rows’ one window', () => {
  it('is the first row’s winters when every row shares them, oldest first', () => {
    const strips = sharedWinters(RECURRENCE_BOARD_ROWS);
    expect(strips).toHaveLength(RECURRENCE_BOARD_ROWS.length);
    expect(strips?.[0]?.map((c) => c.label)).toEqual(['2022–23', '2023–24', '2024–25', '2025–26']);
  });

  it('is none with no rows, a row of another lane, or rows whose windows differ', () => {
    expect(sharedWinters([])).toBeNull();
    expect(sharedWinters([NAME_DECIDED_ROW])).toBeNull();
    expect(sharedWinters([rowOf(STALE_PATTERN), rowOf(STALE_OLDER_RUN)])).toBeNull();
    // The same seasons in another order are the same window (each strip is drawn oldest first).
    const reversed = { ...rowOf(MASCOMA), winters: [...MASCOMA.winters].reverse() };
    expect(sharedWinters([rowOf(MASCOMA), reversed])).not.toBeNull();
  });

  it('is none where the same winters were under way for one row and over for another', () => {
    // Both computed for 2026–27: one while it ran (the July run), one after it ended (a run started
    // by hand for an older season) — a head can't say *Under way* for one and not the other.
    const during = RUN_WINDOW_ROWS[0] as RecurrenceRow;
    const after = {
      ...during,
      winters: during.winters.map((w) => ({ ...w, underway: false })),
    } as RecurrenceRow;
    expect(sharedWinters([during, after])).toBeNull();
    expect(recurrenceWideColumns([during, after])).toBeNull();
    expect(sharedWinters([during, during])).not.toBeNull();
  });
});

describe('the wide table', () => {
  it('heads the pattern, a column a winter, Seen and First reported', () => {
    const wide = recurrenceWideColumns(RECURRENCE_BOARD_ROWS);
    expect(wide?.columns.map((c) => headText(c.head))).toEqual([
      'Pattern',
      '2022–23NDJFM',
      '2023–24NDJFM',
      '2024–25NDJFM',
      '2025–26NDJFM',
      'Seen',
      'First reported',
    ]);
    // One column takes the rest: the pattern's.
    expect(wide?.columns.filter((c) => c.width === null)).toHaveLength(1);
  });

  it('needs the pattern’s least, a winter’s column each, Seen and First reported', () => {
    expect(recurrenceWideColumns(RECURRENCE_BOARD_ROWS)?.leastRem).toBe(
      WIDE_WIDTHS.patternLeast + 4 * WIDE_WIDTHS.winter + WIDE_WIDTHS.seen + WIDE_WIDTHS.first,
    );
    const three = RECURRENCE_BOARD_ROWS.map((r) => ({ ...r, winters: r.winters.slice(1) }));
    expect(recurrenceWideColumns(three)?.leastRem).toBe(
      WIDE_WIDTHS.patternLeast + 3 * WIDE_WIDTHS.winter + WIDE_WIDTHS.seen + WIDE_WIDTHS.first,
    );
  });

  it('marks the winter the run computed in as under way, and only that one', () => {
    const heads = recurrenceWideColumns(RUN_WINDOW_ROWS)?.columns.map((c) => headText(c.head));
    expect(heads?.filter((h) => h?.startsWith('Under way'))).toEqual(['Under way2026–27NDJFM']);
    expect(
      recurrenceWideColumns(RECURRENCE_BOARD_ROWS)?.columns.some((c) =>
        headText(c.head)?.startsWith('Under way'),
      ),
    ).toBe(false);
  });

  it('draws each winter’s cell alone, its words a reader’s', () => {
    const row = rowOf(MASCOMA);
    const third = cellText(row, 3);
    expect(third.querySelectorAll('[data-slot="winter-cell"]')).toHaveLength(1);
    expect(third.querySelector('[role="img"]')?.getAttribute('aria-label')).toBe(
      '2024–25: no pins of it reported',
    );
    // The winter is the head's; the cell writes none.
    expect(third.textContent).toBe('No pins');
  });

  it('says Seen as a figure and in words, and the first reports — or that they aren’t recorded', () => {
    const row = rowOf(MASCOMA);
    expect(cellText(row, 5).textContent).toBe('Reported in 3 of the last 4 winters3 / 4');
    // The heads aren't read (none sorts): the cell says what it is to a reader.
    expect(cellText(row, 6).textContent).toBe('First reported: Late Jan to early Feb');
    const undated = {
      ...rowOf(UNDATED),
      firstReported: { p25: null, p75: null },
    } as unknown as RecurrenceRow;
    expect(cellText(undated, 6).textContent).toBe('First reported: Not recorded');
  });

  it('draws nothing of another lane’s row', () => {
    const wide = recurrenceWideColumns(RECURRENCE_BOARD_ROWS);
    for (const col of wide?.columns ?? []) {
      const { container } = render(
        <div>
          {col.cell({
            view: taskRowView(NAME_DECIDED_ROW, RECURRENCE_NOW),
            row: NAME_DECIDED_ROW,
            q: '',
          })}
        </div>,
      );
      expect(container.textContent).toBe('');
    }
  });
});

describe('the narrow table', () => {
  it('keeps the pattern over its strip, then Seen over the first reports', () => {
    expect(RECURRENCE_COLUMNS.map((c) => c.head)).toEqual([...COLUMN_HEADS.recurrence]);
    const row = rowOf(MASCOMA);
    const view = taskRowView(row, RECURRENCE_NOW);
    const pattern = render(
      <div>{RECURRENCE_COLUMNS[0]?.cell({ view, row, q: '' })}</div>,
    ).container;
    // Each winter written under its cell.
    expect(pattern.querySelector('[data-slot="winter-strip"]')?.textContent).toContain('2022–23');
    const seen = render(<div>{RECURRENCE_COLUMNS[1]?.cell({ view, row, q: '' })}</div>).container;
    expect(seen.textContent).toBe('Reported in 3 of the last 4 winters3 / 4Late Jan to early Feb');
  });
});
