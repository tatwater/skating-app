import { CORPUS_TASK_LANES } from '@skating/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';

import { NAME_DECIDED_ROW, NOW } from '../corpusFixtures';
import { HEBRON, rowOf } from '../handlers/Bays/baysFixtures';
import { RECURRENCE_BOARD_ROWS } from '../handlers/Recurrence/recurrenceFixtures';
import { COLUMN_HEADS } from '../words/corpusWords';
import { TASK_COLUMNS, TaskTable, WIDE_TASK_COLUMNS } from './TaskTable';

/**
 * The list's per-lane column set (B01-7b's seam): every lane core builds has its columns, each under
 * its head, and the table draws as many cells, heads, skeleton cells and end-tab span as the set
 * holds — so a lane's builder fills its own columns without reshaping the table.
 */

const heads = (root: HTMLElement) =>
  [...root.querySelectorAll('[data-slot="corpus-task-heads"] th')].map((th) => th.textContent);

beforeAll(stubJsdomAnimations);

describe('the task table’s column sets', () => {
  it('gives every lane its columns, under its heads', () => {
    expect(Object.keys(TASK_COLUMNS).sort()).toEqual([...CORPUS_TASK_LANES].sort());
    for (const lane of CORPUS_TASK_LANES) {
      expect(TASK_COLUMNS[lane].map((c) => c.head)).toEqual([...COLUMN_HEADS[lane]]);
      // One column takes the rest; the others are fixed.
      expect(TASK_COLUMNS[lane].filter((c) => c.width === null)).toHaveLength(1);
    }
  });

  it('draws a lane’s heads, and spans its end tab across them', () => {
    const { container } = render(
      <TaskTable
        lane="orphanBays"
        label="Orphan bays"
        list={{ status: 'done', rows: [], pending: false }}
        emptyWords="Nothing open"
        selectedId={null}
        q=""
        now={NOW}
        onOpen={() => {}}
      />,
    );
    expect(heads(container)).toEqual(['Bay', 'Held most by', 'Acres']);
    expect(
      container.querySelector('[data-slot="corpus-end-row"] td')?.getAttribute('colspan'),
    ).toBe('3');
    expect(container.querySelectorAll('col')).toHaveLength(6);
  });

  it('draws one cell a column on every row, and a skeleton cell a column while loading', () => {
    const loaded = render(
      <TaskTable
        lane="nameConflicts"
        label="Name conflicts"
        list={{ status: 'done', rows: [NAME_DECIDED_ROW], pending: false }}
        emptyWords="Nothing open"
        selectedId={null}
        q=""
        now={NOW}
        onOpen={() => {}}
      />,
    );
    const row = loaded.container.querySelector(
      '[data-slot="corpus-task-grid"] tbody tr[role="row"]',
    );
    expect(row?.querySelectorAll('td')).toHaveLength(TASK_COLUMNS.nameConflicts.length);
    loaded.unmount();
    const loading = render(
      <TaskTable
        lane="classConflicts"
        label="Class conflicts"
        list={{ status: 'loading', rows: [], pending: false }}
        emptyWords="Nothing open"
        selectedId={null}
        q=""
        now={NOW}
        onOpen={() => {}}
      />,
    );
    const skeleton = loading.container.querySelector('[data-skeleton]');
    expect(skeleton?.querySelectorAll('td')).toHaveLength(TASK_COLUMNS.classConflicts.length);
  });

  it('turns Place names’ order from its Mentions head, by press or key, and no other head sorts (B01-7c)', async () => {
    const onChange = vi.fn();
    const props = {
      label: 'Place names',
      list: { status: 'done' as const, rows: [], pending: false },
      emptyWords: 'Nothing open',
      selectedId: null,
      q: '',
      now: NOW,
      onOpen: () => {},
    };
    const { container, rerender } = render(
      <TaskTable {...props} lane="placeNames" order={{ value: 'desc', onChange }} />,
    );
    // One sort button, on Mentions; the heads are read (a head that sorts is reachable).
    const mentions = screen.getByRole('button', { name: /Mentions/ });
    expect(container.querySelectorAll('[data-slot="table-sort-button"]')).toHaveLength(1);
    expect(mentions.closest('th')?.getAttribute('aria-sort')).toBe('descending');
    expect(
      container.querySelector('[data-slot="corpus-task-heads"]')?.hasAttribute('aria-hidden'),
    ).toBe(false);
    await userEvent.click(mentions);
    expect(onChange).toHaveBeenLastCalledWith('asc');
    rerender(<TaskTable {...props} lane="placeNames" order={{ value: 'asc', onChange }} />);
    const again = screen.getByRole('button', { name: /Mentions/ });
    expect(again.closest('th')?.getAttribute('aria-sort')).toBe('ascending');
    again.focus();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith('desc');
    // Without an order (and on every lane with a fixed one) the heads are plain words, hidden.
    rerender(<TaskTable {...props} lane="placeNames" />);
    expect(screen.queryByRole('button', { name: /Mentions/ })).toBeNull();
    rerender(<TaskTable {...props} lane="nameConflicts" order={{ value: 'desc', onChange }} />);
    expect(container.querySelectorAll('[data-slot="table-sort-button"]')).toHaveLength(0);
    expect(
      container.querySelector('[data-slot="corpus-task-heads"]')?.getAttribute('aria-hidden'),
    ).toBe('true');
    // Only Place names has a sortable column.
    for (const lane of CORPUS_TASK_LANES) {
      expect(TASK_COLUMNS[lane].filter((c) => c.sortable === true).length).toBe(
        lane === 'placeNames' ? 1 : 0,
      );
    }
  });

  it('draws an orphan bay’s Held most by bar with its tick at the Make-a-bay floor, as the inspector does', () => {
    const { container } = render(
      <TaskTable
        lane="orphanBays"
        label="Orphan bays"
        list={{ status: 'done', rows: [rowOf(HEBRON)], pending: false }}
        emptyWords="Nothing open"
        selectedId={null}
        q=""
        now={NOW}
        onOpen={() => {}}
      />,
    );
    const tick = container.querySelector<HTMLElement>(
      '[data-slot="corpus-row-held"] [data-slot="share-bar-tick"]',
    );
    expect(tick?.style.left).toBe('25%');
  });

  it('draws a lane’s wide table only where its list holds it, with rows in hand (B01-7d’s Recurrence)', () => {
    expect(Object.keys(WIDE_TASK_COLUMNS)).toEqual(['recurrence']);
    const list = { px: 0 };
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({ width: list.px }) as DOMRect);
    const props = {
      lane: 'recurrence' as const,
      label: 'Recurrence',
      emptyWords: 'Nothing open',
      selectedId: null,
      q: '',
      now: NOW,
      onOpen: () => {},
    };
    const done = { status: 'done' as const, rows: RECURRENCE_BOARD_ROWS, pending: false };
    try {
      list.px = 760;
      const wide = render(<TaskTable {...props} list={done} />);
      const slot = () => wide.container.querySelector('[data-slot="corpus-task-table"]');
      expect(slot()?.getAttribute('data-columns')).toBe('wide');
      expect(heads(wide.container)).toHaveLength(7);
      // While the list loads there are no winters to head: the lane's own columns stand.
      wide.rerender(
        <TaskTable {...props} list={{ status: 'loading', rows: [], pending: false }} />,
      );
      expect(slot()?.getAttribute('data-columns')).toBe('narrow');
      expect(heads(wide.container)).toEqual(['Pattern', 'Seen']);
      wide.unmount();
      // A list a rem short of the wide table's least: the lane's own columns.
      list.px = (43.5 - 1) * 16;
      const narrow = render(<TaskTable {...props} list={done} />);
      expect(
        narrow.container
          .querySelector('[data-slot="corpus-task-table"]')
          ?.getAttribute('data-columns'),
      ).toBe('narrow');
      narrow.unmount();
      // A lane with no wide table neither measures nor says which it draws.
      const other = render(
        <TaskTable
          {...props}
          lane="orphanBays"
          list={{ status: 'done', rows: [], pending: false }}
        />,
      );
      expect(
        other.container
          .querySelector('[data-slot="corpus-task-table"]')
          ?.hasAttribute('data-columns'),
      ).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
