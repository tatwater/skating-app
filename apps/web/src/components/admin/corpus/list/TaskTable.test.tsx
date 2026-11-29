import { CORPUS_TASK_LANES } from '@skating/core';
import { render } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';

import { stubJsdomAnimations } from '../../body/tabs/jsdomStubs';

import { NAME_DECIDED_ROW, NOW } from '../corpusFixtures';
import { HEBRON, rowOf } from '../handlers/Bays/baysFixtures';
import { COLUMN_HEADS } from '../words/corpusWords';
import { TASK_COLUMNS, TaskTable } from './TaskTable';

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
});
