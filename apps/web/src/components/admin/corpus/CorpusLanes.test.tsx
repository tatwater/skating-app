import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  CorpusLanes,
  type SidebarGroupShape,
  type SidebarLane,
  sidebarGroups,
} from './CorpusLanes';
import { PASS_GROUP } from './words/corpusWords';

/** The sidebar's lanes as `sidebarLanes` orders them: the task lanes, the pass's, the library's. */
const LANES: SidebarLane[] = [
  {
    id: 'name-conflicts',
    group: 'Tasks',
    label: 'Name conflicts',
    count: { count: 412, capped: false },
  },
  { id: 'recurrence', group: PASS_GROUP, label: 'Recurrence', count: { count: 7, capped: false } },
  { id: 'promotion', group: PASS_GROUP, label: 'Promotion candidates', count: null },
  { id: 'known-features', group: PASS_GROUP, label: 'Known features', count: null },
  { id: 'opened', group: 'Views', label: 'Opened recently', count: null },
  { id: 'active', group: 'Standing', label: 'Active', count: { count: 0, capped: false } },
];

const labels = (shapes?: Partial<Record<string, SidebarGroupShape>>) =>
  sidebarGroups(LANES, shapes).map((g) => g.label);

const kickers = () =>
  [
    ...screen
      .getByRole('navigation', { name: 'Corpus' })
      .querySelectorAll('[data-slot="lanes-kicker"], [data-slot="lanes-line"] [id]'),
  ].map((k) => k.textContent);

describe('sidebarGroups — a group’s place follows its shape (B01-7d, D302 amended)', () => {
  it('keeps every group in its first lane’s place while none is shaped', () => {
    expect(labels()).toEqual(['Tasks', PASS_GROUP, 'Views', 'Standing']);
    expect(sidebarGroups(LANES).every((g) => g.shape.kind === 'plain')).toBe(true);
  });

  it('draws a dressed group first, and a collapsed one at the foot, the rest in place', () => {
    expect(labels({ [PASS_GROUP]: { kind: 'dressed', dress: 'bracketed' } })).toEqual([
      PASS_GROUP,
      'Tasks',
      'Views',
      'Standing',
    ]);
    const collapsed: SidebarGroupShape = {
      kind: 'collapsed',
      collapsible: { open: false, onOpenChange: () => {}, summary: '14 Sep' },
    };
    expect(labels({ [PASS_GROUP]: collapsed })).toEqual(['Tasks', 'Views', 'Standing', PASS_GROUP]);
    // A shape names a group by its kicker; one no lane carries changes nothing.
    expect(labels({ Elsewhere: collapsed })).toEqual(['Tasks', PASS_GROUP, 'Views', 'Standing']);
  });
});

describe('CorpusLanes — the group API passes the dress, the foot and the fold through to the kit', () => {
  it('draws the three plain groups as before: no dress, no group foot, no fold', () => {
    const { container } = render(
      <CorpusLanes
        lanes={LANES.filter((l) => l.group !== PASS_GROUP)}
        selected="name-conflicts"
        onSelect={() => {}}
      />,
    );
    expect(container.querySelector('[data-dress], [data-collapsible]')).toBeNull();
    expect(container.querySelector('[data-slot="lanes-group-foot"]')).toBeNull();
    expect(kickers()).toEqual(['Tasks', 'Views', 'Standing']);
  });

  it('dresses the pass first, its foot under its lanes', () => {
    const { container } = render(
      <CorpusLanes
        lanes={LANES}
        groupShapes={{
          [PASS_GROUP]: { kind: 'dressed', dress: 'bracketed', foot: <span>3 of 10 decided</span> },
        }}
        selected="name-conflicts"
        onSelect={() => {}}
      />,
    );
    const card = container.querySelector('[data-dress="bracketed"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('[data-slot="lanes-group-foot"]')?.textContent).toBe(
      '3 of 10 decided',
    );
    expect(kickers()).toEqual([PASS_GROUP, 'Tasks', 'Views', 'Standing']);
    expect(container.querySelector('[data-collapsible]')).toBeNull();
  });

  it('folds a done pass to one line at the foot, its open state the caller’s', () => {
    const onOpenChange = vi.fn();
    const { container } = render(
      <CorpusLanes
        lanes={LANES}
        groupShapes={{
          [PASS_GROUP]: {
            kind: 'collapsed',
            collapsible: { open: false, onOpenChange, summary: 'No tasks' },
          },
        }}
        selected="name-conflicts"
        onSelect={() => {}}
      />,
    );
    expect(kickers()).toEqual(['Tasks', 'Views', 'Standing', PASS_GROUP]);
    expect(container.querySelector('[data-dress]')).toBeNull();
    const line = screen.getByRole('button', { name: /Pre-Season Pass/ });
    expect(line.textContent).toBe(`${PASS_GROUP}No tasks`);
    expect(screen.queryByRole('button', { name: /Recurrence/ })).toBeNull();
    fireEvent.click(line);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });
});
