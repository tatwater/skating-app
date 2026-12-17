import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { statusDate } from '../../frame/bodyModel';
import { stubJsdomAnimations } from '../jsdomStubs';
import { HazardsTabView, type HazardsTabViewProps } from './HazardsTabView';
import {
  BODY_NOW,
  FEB_ARCHIVED,
  FEB_HAZARDS,
  FEB_NOW,
  MASCOMA_FEATURE_ROWS,
  MASCOMA_WINTERS,
  SEASON,
  TAKEN_DOWN_PAGE,
  WATCH_OPENED,
} from './hazardsFixtures';
import { archivedRows, hazardRows, type TakenDownPage, takenDownRows } from './hazardsModel';
import { LAKE_CLAIM, TAKEDOWN_WORDS } from './hazardsWords';

/**
 * Body › Hazards' taken-down pins (Bo45): their words, and the group the tab draws them in — apart
 * from the lake's reports, never counted among them, never read as the lake being clear.
 */

beforeAll(stubJsdomAnimations);

const TZ = 'America/New_York';
const ROWS = takenDownRows(TAKEN_DOWN_PAGE, BODY_NOW, TZ);
const [WITHDRAWN, REMOVED, HIDDEN] = TAKEN_DOWN_PAGE.rows;
const day = (at: number) => statusDate(at, TZ);

describe('takenDownRows', () => {
  it('says how each came down: its author’s withdrawal, or a decision with who, when and why', () => {
    expect(ROWS.capped).toBe(false);
    expect(ROWS.rows.map((r) => r.id)).toEqual([
      'h-down-withdrawn',
      'h-down-removed',
      'h-down-hidden',
    ]);
    const [w, r, h] = ROWS.rows;
    expect(w).toEqual({
      id: 'h-down-withdrawn',
      type: 'Thin ice',
      place: 'North basin',
      reported: `Reported ${day(WITHDRAWN?.reportedAt ?? 0)} by Sam`,
      down: `Withdrawn by Sam, its author, ${day(WITHDRAWN?.withdrawnAt ?? 0)}`,
      reason: null,
      note: `To be erased ${day(WITHDRAWN?.eraseAt ?? 0)}`,
      restorable: false,
    });
    // A deleted account is named by the tombstone; staff by first name.
    expect(r).toMatchObject({
      type: 'Open water / lead',
      place: null,
      reported: `Reported ${day(REMOVED?.reportedAt ?? 0)} by Deleted Skater`,
      down: `Removed by Avery ${day(REMOVED?.decision?.at ?? 0)}`,
      reason: '“Posted twice from the same phone”',
      note: null,
      restorable: true,
    });
    // Archived by skaters' votes too: said, as a fact about the report.
    expect(h).toMatchObject({
      down: `Hidden by Avery ${day(HIDDEN?.decision?.at ?? 0)}`,
      reason: '“Test pin”',
      note: 'Also archived by skaters’ votes',
    });
  });

  it('a decision with who or when not on record, a withdrawal held from erasure, a blank reason', () => {
    const page: TakenDownPage = {
      capped: true,
      rows: [
        {
          ...(REMOVED as TakenDownPage['rows'][number]),
          reportedBy: null,
          decision: { kind: 'hidden', at: null, by: null, reason: '  ' },
        },
        {
          ...(WITHDRAWN as TakenDownPage['rows'][number]),
          reportedBy: null,
          eraseAt: null,
          // Removed by a moderator and then withdrawn: both are said, the withdrawal first.
          decision: {
            kind: 'removed',
            at: null,
            by: { name: 'Avery Chen', deleted: false },
            reason: null,
          },
        },
        {
          ...(REMOVED as TakenDownPage['rows'][number]),
          decision: null,
        },
      ],
    };
    const [a, b, c] = takenDownRows(page, BODY_NOW, TZ).rows;
    expect(a?.reported).toBe(`Reported ${day(REMOVED?.reportedAt ?? 0)}`);
    expect(a?.down).toBe('Hidden · who and when aren’t on record');
    expect(a?.reason).toBeNull();
    expect(b?.down).toBe(
      `Withdrawn by its author ${day(WITHDRAWN?.withdrawnAt ?? 0)} · Removed by Avery`,
    );
    expect(b?.note).toBe('No erasure date set while something holds it');
    // Nothing on record at all: still never on the map.
    expect(c?.down).toBe('Not on the map');
    expect(takenDownRows(page, BODY_NOW, TZ).capped).toBe(true);
  });

  it('a withdrawn pin is never said to be erased: its day to come, a day gone by the sweep hasn’t reached, or held', () => {
    const withdrawn = WITHDRAWN as TakenDownPage['rows'][number];
    const at = (eraseAt: number | null) =>
      takenDownRows({ capped: false, rows: [{ ...withdrawn, eraseAt }] }, BODY_NOW, TZ).rows[0]
        ?.note;
    const later = BODY_NOW + 3 * 86_400_000;
    const gone = BODY_NOW - 2 * 86_400_000;
    expect(at(later)).toBe(`To be erased ${day(later)}`);
    // Its day has passed and the sweep hasn't reached it: still on the list, so not erased yet.
    expect(at(gone)).toBe(`Due to be erased ${day(gone)}, not erased yet`);
    expect(at(BODY_NOW)).toBe(`Due to be erased ${day(BODY_NOW)}, not erased yet`);
    // A decision or a flag holds it: no clock, so no date at all.
    expect(at(null)).toBe('No erasure date set while something holds it');
    fc.assert(
      fc.property(fc.option(fc.integer({ min: -400, max: 400 })), (days) => {
        const note = at(days === null ? null : BODY_NOW + days * 86_400_000) ?? '';
        expect(note).not.toMatch(/^Erased/);
        if (days === null) expect(note).not.toMatch(/\d/);
      }),
    );
  });

  it('nothing the group says reads as the lake being clear (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.nat(100),
        fc.boolean(),
        fc.integer({ min: 2000, max: 2100 }),
        fc.option(fc.constantFrom('12 Jan 2027', '3 Feb 2027')),
        fc.option(fc.constantFrom('Sam', 'Avery')),
        (n, current, season, when, who) => {
          const said = [
            TAKEDOWN_WORDS.group(current, season),
            TAKEDOWN_WORDS.count(n, current),
            TAKEDOWN_WORDS.offMap,
            TAKEDOWN_WORDS.capped(n, current),
            TAKEDOWN_WORDS.notOnMap,
            TAKEDOWN_WORDS.reported(when ?? '1 Jan 2027', who),
            TAKEDOWN_WORDS.decision('hidden', when, who),
            TAKEDOWN_WORDS.decision('removed', when, who),
            TAKEDOWN_WORDS.withdrawn(when ?? '1 Jan 2027', who),
            TAKEDOWN_WORDS.toBeErased(when, false),
            TAKEDOWN_WORDS.toBeErased(when, true),
            TAKEDOWN_WORDS.archived,
            TAKEDOWN_WORDS.restore,
            TAKEDOWN_WORDS.restoreLabel('Thin ice'),
            TAKEDOWN_WORDS.failed,
            TAKEDOWN_WORDS.what,
            TAKEDOWN_WORDS.receipt,
          ];
          for (const s of said) {
            expect(s).not.toMatch(LAKE_CLAIM);
            expect(s.length).toBeGreaterThan(0);
          }
        },
      ),
    );
    expect(TAKEDOWN_WORDS.count(20, true)).toBe('20+');
  });
});

const base: HazardsTabViewProps = {
  season: SEASON,
  currentSeason: SEASON,
  onSeasonChange: vi.fn(),
  bodyName: 'Mascoma',
  watchOpenedAt: WATCH_OPENED,
  hazards: [],
  archived: [],
  features: MASCOMA_FEATURE_ROWS,
  winters: MASCOMA_WINTERS,
  patternsWaiting: { inPass: 2, waiting: 0, capped: false },
  onRetry: vi.fn(),
  lit: null,
  onLitChange: vi.fn(),
};

const group = () => document.querySelector<HTMLElement>('[data-slot="taken-down"]');
const open = async () =>
  userEvent.click(screen.getByRole('button', { name: /Taken down this winter/ }));

describe('the taken-down group', () => {
  it('stands apart from the lake’s reports: its own count, never the section’s', async () => {
    const hazards = hazardRows(FEB_HAZARDS, FEB_NOW);
    render(
      <HazardsTabView
        {...base}
        hazards={hazards}
        archived={archivedRows(FEB_ARCHIVED)}
        takenDown={ROWS}
      />,
    );
    // The section counts the reports on the lake alone.
    const count = document.querySelector('[data-slot="section-count"]');
    expect(count?.textContent).toBe(String(hazards.length));
    expect(within(group() as HTMLElement).getByText('3')).toBeVisible();
    // Collapsed until asked; then each row says it is not on the map.
    expect(screen.queryByRole('list', { name: 'Pins taken down' })).toBeNull();
    await open();
    const list = screen.getByRole('list', { name: 'Pins taken down' });
    expect(within(list).getAllByText('Not on the map')).toHaveLength(3);
    expect(
      screen.getByText('Not on the map for skaters, and not counted under On the lake.'),
    ).toBeVisible();
    // No taken-down pin is a row of the lake's list.
    const onLake = screen.getByRole('list', { name: 'Reports on the lake' });
    expect(within(onLake).queryByText(/Shaker Bridge/)).toBeNull();
    cleanup();
  });

  it('is drawn beside a quiet winter too, and says nothing about the lake', async () => {
    const { container } = render(<HazardsTabView {...base} takenDown={ROWS} />);
    expect(screen.getByText('No hazard reports yet')).toBeVisible();
    await open();
    const said = (group()?.textContent ?? '').replace(/“[^”]*”/g, '');
    expect(said).not.toMatch(LAKE_CLAIM);
    expect(container.querySelectorAll('[data-slot="taken-down-row"]')).toHaveLength(3);
    cleanup();
  });

  it('Restore on the rows the server offers it, this winter only; pressed, it waits on the write', async () => {
    const lands: ((v: boolean) => void)[] = [];
    const onRestore = vi.fn(() => new Promise<boolean>((r) => lands.push(r)));
    const { rerender } = render(
      <HazardsTabView {...base} takenDown={ROWS} onRestore={onRestore} />,
    );
    await open();
    const buttons = screen.getAllByRole('button', { name: /^Restore / });
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Restore Open water / lead',
      'Restore Pressure ridge, Shaker Bridge',
    ]);
    await userEvent.click(buttons[0] as HTMLElement);
    expect(onRestore).toHaveBeenCalledWith('h-down-removed');
    expect(buttons[0]).toHaveAttribute('aria-busy', 'true');
    // Pressed again while it is out, it sends nothing; another pin's Restore isn't held back.
    await userEvent.click(buttons[0] as HTMLElement);
    expect(onRestore).toHaveBeenCalledTimes(1);
    await userEvent.click(buttons[1] as HTMLElement);
    expect(onRestore).toHaveBeenLastCalledWith('h-down-hidden');
    expect(onRestore).toHaveBeenCalledTimes(2);
    expect(buttons[1]).toHaveAttribute('aria-busy', 'true');
    for (const land of lands) land(false);
    await vi.waitFor(() => expect(buttons[0]).not.toHaveAttribute('aria-busy'));
    await vi.waitFor(() => expect(buttons[1]).not.toHaveAttribute('aria-busy'));
    // A past winter is a record: nothing on it acts.
    rerender(
      <HazardsTabView {...base} season={SEASON - 1} takenDown={ROWS} onRestore={onRestore} />,
    );
    expect(screen.queryAllByRole('button', { name: /^Restore / })).toHaveLength(0);
    cleanup();
  });

  it('a restored row leaves, and focus goes to the next Restore, else the one before, never the page', async () => {
    const onRestore = vi.fn(async () => true);
    const without = (...ids: string[]) => ({
      ...ROWS,
      rows: ROWS.rows.filter((r) => !ids.includes(r.id)),
    });
    const { rerender } = render(
      <HazardsTabView {...base} takenDown={ROWS} onRestore={onRestore} />,
    );
    await open();
    const removed = screen.getByRole('button', { name: 'Restore Open water / lead' });
    await userEvent.click(removed);
    await vi.waitFor(() => expect(removed).not.toHaveAttribute('aria-busy'));
    // The read drops the restored pin's row: the next row's Restore takes focus.
    rerender(
      <HazardsTabView {...base} takenDown={without('h-down-removed')} onRestore={onRestore} />,
    );
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Restore Pressure ridge, Shaker Bridge' }),
    );
    // The last Restore on the list, restored: the group's head, its rows still listed.
    await userEvent.click(document.activeElement as HTMLElement);
    rerender(
      <HazardsTabView
        {...base}
        takenDown={without('h-down-removed', 'h-down-hidden')}
        onRestore={onRestore}
      />,
    );
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /Taken down this winter/ }),
    );
    cleanup();
  });

  it('the last pin restored: focus stays at the group’s place, not on the page', async () => {
    const onRestore = vi.fn(async () => true);
    const one = { ...ROWS, rows: ROWS.rows.filter((r) => r.id === 'h-down-hidden') };
    const { rerender } = render(<HazardsTabView {...base} takenDown={one} onRestore={onRestore} />);
    await open();
    const button = screen.getByRole('button', { name: /^Restore / });
    await userEvent.click(button);
    await vi.waitFor(() => expect(button).not.toHaveAttribute('aria-busy'));
    rerender(<HazardsTabView {...base} takenDown={{ ...one, rows: [] }} onRestore={onRestore} />);
    expect(document.activeElement).toBe(group());
    cleanup();
  });

  it('is drawn when the lake’s reports couldn’t be read, its own read having come in', async () => {
    render(<HazardsTabView {...base} hazards="error" takenDown={ROWS} onRetry={vi.fn()} />);
    expect(screen.getByText('The hazards on the lake couldn’t be read')).toBeVisible();
    await open();
    expect(document.querySelectorAll('[data-slot="taken-down-row"]')).toHaveLength(3);
    cleanup();
  });

  it('a refused restore leaves the row and frees the button', async () => {
    const onRestore = vi.fn(async () => false);
    render(<HazardsTabView {...base} takenDown={ROWS} onRestore={onRestore} />);
    await open();
    const [first] = screen.getAllByRole('button', { name: /^Restore / });
    await userEvent.click(first as HTMLElement);
    await vi.waitFor(() => expect(first).not.toHaveAttribute('aria-busy'));
    expect(screen.getAllByRole('button', { name: /^Restore / })).toHaveLength(2);
    cleanup();
  });

  it('capped: a floor in its count, and a line saying the newest are listed', async () => {
    render(<HazardsTabView {...base} takenDown={{ ...ROWS, capped: true }} />);
    expect(within(group() as HTMLElement).getByText('3+')).toBeVisible();
    await open();
    expect(
      screen.getByText(
        'The newest 3 are listed. More were taken down this winter; History has every decision.',
      ),
    ).toBeVisible();
    cleanup();
  });

  it('says a failed read in place; draws nothing while it loads, holds none, or isn’t the viewer’s', () => {
    const { rerender } = render(<HazardsTabView {...base} takenDown="error" onRetry={vi.fn()} />);
    expect(screen.getByText('The taken-down pins couldn’t be read')).toBeVisible();
    for (const takenDown of [undefined, { rows: [], capped: false }, null]) {
      rerender(<HazardsTabView {...base} takenDown={takenDown} />);
      expect(screen.queryByText(/Taken down/)).toBeNull();
      expect(screen.queryByText('The taken-down pins couldn’t be read')).toBeNull();
    }
    // While the lake's own read is out, the group waits with it.
    rerender(<HazardsTabView {...base} hazards={undefined} takenDown={ROWS} />);
    expect(group()).toBeNull();
    cleanup();
  });

  it('a past winter names its winter', () => {
    render(<HazardsTabView {...base} season={SEASON - 1} takenDown={ROWS} />);
    expect(screen.getByRole('button', { name: /Taken down in 2025–26/ })).toBeVisible();
    cleanup();
  });
});
