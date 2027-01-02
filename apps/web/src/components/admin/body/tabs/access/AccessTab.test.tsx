import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Body › Access as the console mounts it: its reads (mocked at the Convex hooks), the ruling and
 * the put-in writes behind their capabilities and announced for undo; a reason asked only when
 * access is taken away; each read's state said in its place.
 */

const mocks = vi.hoisted(() => ({
  results: new Map<string, unknown>(),
  queryArgs: new Map<string, unknown>(),
  calls: [] as Array<[string, unknown]>,
  can: new Set<string>(),
  roleLoading: false,
  announce: vi.fn(async () => {}),
  /** The server's own effect of a write on the reads, applied when the write is called, and its answer. */
  server: null as ((name: string, args: Record<string, unknown>) => unknown) | null,
  /** A write held on its way until the test lets it land. */
  hold: null as Promise<void> | null,
}));

vi.mock('convex/react', async () => {
  const { getFunctionName } = await import('convex/server');
  return {
    useQueries: (queries: Record<string, { query: never; args: unknown }>) =>
      Object.fromEntries(
        Object.entries(queries).map(([key, { query, args }]) => {
          mocks.queryArgs.set(getFunctionName(query), args);
          return [key, mocks.results.get(getFunctionName(query))];
        }),
      ),
    useMutation: (ref: Parameters<typeof getFunctionName>[0]) => async (args: unknown) => {
      mocks.calls.push([getFunctionName(ref), args]);
      if (mocks.hold !== null) await mocks.hold;
      return mocks.server?.(getFunctionName(ref), args as Record<string, unknown>);
    },
  };
});
vi.mock('@/lib/useRole', () => ({
  useRole: () => ({ can: (c: string) => mocks.can.has(c), isLoading: mocks.roleLoading }),
}));
vi.mock('../../../shell/undo', () => ({ useUndo: () => ({ announce: mocks.announce }) }));

import { api } from '@skating/convex/api';
import { getFunctionName } from 'convex/server';
import { resetConsoleReads } from '@/components/admin/reads/consoleReads';
import { BodyTabHost } from '../../frame/BodyConsoleRoute';
import { stubJsdomAnimations } from '../jsdomStubs';
import { AccessTab } from './AccessTab';

beforeAll(stubJsdomAnimations);

const RULED = Date.now() - 3 * 86_400_000;

beforeEach(() => {
  // The read layer's registry (paused reads, retries, reports) is module state: start each test clean.
  resetConsoleReads();
  mocks.results.clear();
  mocks.queryArgs.clear();
  mocks.calls.length = 0;
  mocks.can = new Set(['access.rule', 'body.access', 'body.read', 'audit.read']);
  mocks.roleLoading = false;
  mocks.announce.mockClear();
  mocks.server = (name) =>
    name === 'putIns:hide'
      ? { putInId: 'hid1', actionId: 'ma-hide', undoNeedsReason: false }
      : name === 'putIns:unhide'
        ? { actionId: 'ma-back', undoNeedsReason: true }
        : undefined;
  mocks.hold = null;
  const set = (ref: Parameters<typeof getFunctionName>[0], value: unknown) =>
    mocks.results.set(getFunctionName(ref), value);
  set(api.waterBodies.get, {
    available: true,
    body: {
      _id: 'wb1',
      name: 'Mascoma Lake',
      publicAccess: { verdict: 'open', decidedAt: RULED, decidedByUserId: 'p1' },
    },
  });
  set(api.accessPoints.accessForBody, {
    putIns: [
      { id: 'pi1', coord: { lat: 43.6489, lng: -72.1793 }, name: 'NW launch', source: 'osm' },
    ],
    parking: [],
    blockedIds: [],
    alerts: [],
  });
  set(api.landmarks.listForBody, []);
  set(api.putIns.forStaff, { reported: [], covering: [], hidden: [] });
  set(api.bodyConsole.history, {
    entries: [
      {
        id: 'ma1',
        action: 'set_public_access',
        targetType: 'waterbody',
        targetId: 'wb1',
        reason: 'Ruled',
        createdAt: RULED,
        actor: { userId: 'p1', displayName: 'Teagan', username: 'teagan' },
        metadata: { prev: { publicAccess: null } },
      },
    ],
    capped: false,
  });
});

const historyFn = getFunctionName(api.bodyConsole.history);

describe('AccessTab', () => {
  it('reads the ruling’s own audit rows, and draws who ruled', () => {
    render(<AccessTab bodyId="wb1" />);
    expect(mocks.queryArgs.get(historyFn)).toEqual({
      waterBodyId: 'wb1',
      action: 'set_public_access',
      limit: 20,
    });
    expect(screen.getByText('Teagan')).toBeTruthy();
    expect(screen.getByText('3 days')).toBeTruthy();
  });

  it('clears the ruling without asking, and announces it', async () => {
    render(<AccessTab bodyId="wb1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear the ruling' }));
    expect(mocks.calls).toEqual([
      ['waterBodies:setPublicAccess', { waterBodyId: 'wb1', verdict: null }],
    ]);
    expect(mocks.announce).toHaveBeenCalledWith({
      title: 'Cleared the ruling',
      target: { targetType: 'waterbody', targetId: 'wb1' },
    });
  });

  it('asks the reason before ruling no public access, and sends it', async () => {
    render(<AccessTab bodyId="wb1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Rule no public access' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Posted all round');
    await userEvent.click(within(dialog).getByRole('button', { name: /^Rule no public access/ }));
    expect(mocks.calls).toEqual([
      [
        'waterBodies:setPublicAccess',
        { waterBodyId: 'wb1', verdict: 'none', reason: 'Posted all round' },
      ],
    ]);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('makes a mapped launch official in place (`putIns.promote`), storing no name it shows', async () => {
    render(<AccessTab bodyId="wb1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Make official' }));
    // "NW launch" is the server's compass fallback (`resolvePutInName`), not the launch's own name:
    // sending it would store it as one.
    expect(mocks.calls).toEqual([['putIns:promote', { putInId: 'pi1' }]]);
  });

  it('makes an unnamed launch official without storing the tab’s placeholder as its name', async () => {
    mocks.results.set(getFunctionName(api.accessPoints.accessForBody), {
      putIns: [{ id: 'pi2', coord: { lat: 43.6489, lng: -72.1793 }, source: 'derived' }],
      parking: [],
      blockedIds: [],
      alerts: [],
    });
    render(<AccessTab bodyId="wb1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Make official' }));
    expect(mocks.calls).toEqual([['putIns:promote', { putInId: 'pi2' }]]);
  });

  it('hides a launch with its reason', async () => {
    render(<AccessTab bodyId="wb1" />);
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'A private dock');
    await userEvent.click(within(dialog).getByRole('button', { name: /^Hide/ }));
    expect(mocks.calls).toEqual([
      [
        'putIns:hide',
        { waterBodyId: 'wb1', coord: { lat: 43.6489, lng: -72.1793 }, reason: 'A private dock' },
      ],
    ]);
  });

  describe('the launches from reports, and the hidden ones', () => {
    const SPOTS = {
      reported: [
        {
          mark: 1,
          coord: { lat: 43.61, lng: -72.13 },
          name: 'South side launch',
          reportCount: 3,
          lastUsedAt: new Date(2026, 1, 14, 12).getTime(),
          covers: [],
        },
      ],
      covering: [{ id: 'pi1', covers: ['Camp Dock'] }],
      hidden: [
        {
          id: 'hid0',
          name: 'West side launch',
          hiddenAt: new Date(2026, 9, 2, 12).getTime(),
          reportCount: 0,
          covers: [],
          hiddenTwice: false,
        },
      ],
    };
    const forStaff = getFunctionName(api.putIns.forStaff);
    const row = (slot: string) =>
      within(document.querySelector<HTMLElement>(`[data-slot="${slot}"]`) as HTMLElement);

    it('hides one known only from reports, where it is, and its receipt undoes that hide', async () => {
      mocks.results.set(forStaff, SPOTS);
      render(<AccessTab bodyId="wb1" />);
      expect(row('reported-put-in').getByText('3 reports, the last 14 Feb 2026')).toBeTruthy();
      await userEvent.click(row('reported-put-in').getByRole('button', { name: 'Hide' }));
      const dialog = await screen.findByRole('alertdialog');
      expect(dialog).toHaveTextContent('Nothing else is within 150 m of it.');
      await userEvent.type(within(dialog).getByRole('textbox'), 'A private dock');
      await userEvent.click(within(dialog).getByRole('button', { name: /^Hide/ }));
      expect(mocks.calls).toEqual([
        [
          'putIns:hide',
          { waterBodyId: 'wb1', coord: { lat: 43.61, lng: -72.13 }, reason: 'A private dock' },
        ],
      ]);
      await waitFor(() =>
        expect(mocks.announce).toHaveBeenCalledWith({
          title: 'Hid South side launch',
          target: { targetType: 'putIn', targetId: 'hid1' },
          actionId: 'ma-hide',
          undoNeedsReason: false,
        }),
      );
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    });

    it('puts a hidden one back from its row, asking nothing', async () => {
      mocks.results.set(forStaff, SPOTS);
      render(<AccessTab bodyId="wb1" />);
      await userEvent.click(row('hidden-put-in').getByRole('button', { name: 'Put back' }));
      expect(mocks.calls).toEqual([['putIns:unhide', { putInId: 'hid0' }]]);
      await waitFor(() =>
        expect(mocks.announce).toHaveBeenCalledWith({
          title: 'Put back West side launch',
          target: { targetType: 'putIn', targetId: 'hid0' },
          actionId: 'ma-back',
          undoNeedsReason: true,
        }),
      );
    });

    it('says what a hide would take along, and can’t be confirmed until that’s read', async () => {
      mocks.results.delete(forStaff);
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
      const dialog = await screen.findByRole('alertdialog');
      const press = async () => {
        await userEvent.click(within(dialog).getByRole('button', { name: /^Hide/ }));
        return mocks.calls.length;
      };
      await userEvent.type(within(dialog).getByRole('textbox'), 'A private dock');
      expect(dialog).toHaveTextContent('Checking what else is within 150 m of it.');
      expect(await press()).toBe(0);
      mocks.results.set(forStaff, SPOTS);
      rerender(<AccessTab bodyId="wb1" />);
      expect(dialog).toHaveTextContent('So does everything within 150 m of it: Camp Dock.');
      expect(await press()).toBe(1);
    });

    it('says so where they couldn’t be read, and keeps the rest', () => {
      mocks.results.set(forStaff, new Error('down'));
      render(<AccessTab bodyId="wb1" />);
      expect(screen.getByRole('status')).toHaveTextContent(
        'Couldn’t read the launches from reports and the hidden ones.',
      );
      expect(screen.getByText('NW launch')).toBeTruthy();
    });
  });

  it('draws no lever and skips the audit read for a viewer without the capabilities', () => {
    mocks.can = new Set();
    render(<AccessTab bodyId="wb1" />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.queryArgs.has(historyFn)).toBe(false);
    // Who ruled isn't known without the audit: absent, never guessed.
    expect(screen.queryByText('Teagan')).toBeNull();
  });

  it('holds its place until the record and the access read land', () => {
    mocks.results.delete(getFunctionName(api.accessPoints.accessForBody));
    const { container } = render(<AccessTab bodyId="wb1" />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('holds the strip’s place while who ruled is on its way', () => {
    mocks.results.delete(historyFn);
    const { container } = render(<AccessTab bodyId="wb1" />);
    expect(container.querySelector('[data-slot="ruling-strip-loading"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="ruling-strip"]')).toBeNull();
  });

  it('holds the strip’s place while the viewer’s role is on its way — not withheld yet', () => {
    mocks.can = new Set();
    mocks.roleLoading = true;
    const { container } = render(<AccessTab bodyId="wb1" />);
    expect(mocks.queryArgs.has(historyFn)).toBe(false);
    expect(container.querySelector('[data-slot="ruling-strip-loading"]')).not.toBeNull();
  });

  it('says who ruled isn’t recorded when the row that made the ruling names no one', () => {
    mocks.results.set(historyFn, {
      entries: [
        {
          id: 'ma1',
          action: 'set_public_access',
          targetType: 'waterbody',
          targetId: 'wb1',
          reason: 'Ruled',
          createdAt: RULED,
          actor: null,
          metadata: { prev: { publicAccess: null } },
        },
      ],
      capped: false,
    });
    const { container } = render(<AccessTab bodyId="wb1" />);
    const strip = container.querySelector('[data-slot="ruling-strip"]') as HTMLElement;
    expect(strip).not.toBeNull();
    expect(within(strip).getByText('Who ruled: Not recorded yet')).toBeTruthy();
  });

  it('says who ruled isn’t recorded when the history holds no row that made the ruling', () => {
    // The newest row is a day older than the record's ruling: not the one that made it.
    const older = (capped: boolean) => ({
      entries: [
        {
          id: 'ma0',
          action: 'set_public_access',
          targetType: 'waterbody',
          targetId: 'wb1',
          reason: 'Ruled',
          createdAt: RULED - 86_400_000,
          actor: null,
          metadata: { prev: { publicAccess: null } },
        },
      ],
      capped,
    });
    mocks.results.set(historyFn, older(false));
    const { container, rerender } = render(<AccessTab bodyId="wb1" />);
    expect(container.querySelector('[data-slot="ruling-strip"]')).toBeNull();
    expect(screen.getByText('Who ruled and what stood before: Not recorded yet')).toBeTruthy();
    expect(screen.getByText('1 earlier ruling')).toBeTruthy();
    // A read that stopped short may hold it further back: past the read, not unrecorded.
    mocks.results.set(historyFn, older(true));
    rerender(<AccessTab bodyId="wb1" />);
    expect(
      screen.getByText('Who ruled and what stood before are past what this read shows'),
    ).toBeTruthy();
  });

  it('says how many rulings came before, and never draws a capped history as whole', () => {
    const entry = (createdAt: number) => ({
      id: `ma${createdAt}`,
      action: 'set_public_access',
      targetType: 'waterbody',
      targetId: 'wb1',
      reason: 'Ruled',
      createdAt,
      actor: null,
      metadata: { prev: { publicAccess: null } },
    });
    mocks.results.set(historyFn, {
      entries: [entry(RULED), entry(RULED - 86_400_000), entry(RULED - 2 * 86_400_000)],
      capped: true,
    });
    render(<AccessTab bodyId="wb1" />);
    expect(screen.getByText('2+ earlier rulings')).toBeTruthy();
  });

  it('says what failed, in place and in the note, and keeps the rest of the tab', () => {
    mocks.results.set(historyFn, new Error('down'));
    mocks.results.set(getFunctionName(api.landmarks.listForBody), new Error('down'));
    render(<AccessTab bodyId="wb1" />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Couldn’t read who ruled and where each launch is.',
    );
    expect(screen.getByText('Who ruled and what stood before couldn’t be read')).toBeTruthy();
    expect(screen.getByText('Couldn’t be read')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make official' })).toBeTruthy();
  });

  it('says the tab couldn’t be read when the record or access failed, with Try again', () => {
    mocks.results.set(getFunctionName(api.accessPoints.accessForBody), new Error('down'));
    render(<AccessTab bodyId="wb1" />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Couldn’t read this body’s record or its access.',
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  /**
   * Each write control, once the read returns what the server answers for that write (built from
   * the mutation's own source, `waterBodies.setPublicAccess` and `putIns.hide`): the lever is gone
   * or inert, and a second press writes nothing.
   */
  describe('after the server answers, a write control is gone and a second press writes nothing', () => {
    const body = getFunctionName(api.waterBodies.get);
    const access = getFunctionName(api.accessPoints.accessForBody);
    const ruled = (verdict: 'open' | 'none' | null) => {
      const prior = mocks.results.get(body) as { body: Record<string, unknown> };
      const next = { ...prior.body };
      // `setPublicAccess` patches the body's ruling (absent when cleared), stamped now.
      if (verdict === null) delete next.publicAccess;
      else next.publicAccess = { verdict, decidedAt: Date.now(), decidedByUserId: 'p1' };
      mocks.results.set(body, { available: true, body: next });
    };
    beforeEach(() => {
      mocks.server = (name, args) => {
        if (name === 'waterBodies:setPublicAccess') ruled(args.verdict as 'open' | 'none' | null);
        if (name === 'putIns:hide') {
          // `hide` inserts a hidden row at the point; `accessForBody` drops every visible launch
          // within 150 m of it (`visibleAfterHides`).
          const prior = mocks.results.get(access) as { putIns: { coord: { lat: number } }[] };
          mocks.results.set(access, {
            ...prior,
            putIns: prior.putIns.filter(
              (p) => Math.abs(p.coord.lat - (args.coord as { lat: number }).lat) > 0.0014,
            ),
          });
        }
      };
    });

    it('Rule no public access', async () => {
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Rule no public access' }));
      const dialog = await screen.findByRole('alertdialog');
      await userEvent.type(within(dialog).getByRole('textbox'), 'Posted all round');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Rule no public access' }));
      await waitFor(() => expect(mocks.calls).toHaveLength(1));
      rerender(<AccessTab bodyId="wb1" />);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Rule no public access' })).toBeNull(),
      );
      expect(screen.getByRole('button', { name: 'Rule accessible' })).toBeTruthy();
      expect(mocks.calls).toHaveLength(1);
    });

    it('Rule accessible', async () => {
      ruled('none');
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Rule accessible' }));
      await waitFor(() => expect(mocks.calls).toHaveLength(1));
      rerender(<AccessTab bodyId="wb1" />);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Rule accessible' })).toBeNull(),
      );
      expect(mocks.calls).toHaveLength(1);
    });

    it('Clear the ruling', async () => {
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Clear the ruling' }));
      await waitFor(() => expect(mocks.calls).toHaveLength(1));
      rerender(<AccessTab bodyId="wb1" />);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Clear the ruling' })).toBeNull(),
      );
      expect(mocks.calls).toEqual([
        ['waterBodies:setPublicAccess', { waterBodyId: 'wb1', verdict: null }],
      ]);
    });

    it('Hide', async () => {
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
      const dialog = await screen.findByRole('alertdialog');
      await userEvent.type(within(dialog).getByRole('textbox'), 'A private dock');
      await userEvent.click(within(dialog).getByRole('button', { name: /^Hide/ }));
      await waitFor(() => expect(mocks.calls).toHaveLength(1));
      rerender(<AccessTab bodyId="wb1" />);
      // The launch is gone, and its Hide with it.
      await waitFor(() => expect(screen.queryByText('NW launch')).toBeNull());
      expect(screen.queryByRole('button', { name: 'Hide' })).toBeNull();
      expect(mocks.calls).toHaveLength(1);
    });

    it('Make official', async () => {
      // `promote` makes the row official on itself — its point, lot and walk kept.
      const access = getFunctionName(api.accessPoints.accessForBody);
      mocks.results.set(access, {
        putIns: [
          {
            id: 'pi1',
            coord: { lat: 43.6489, lng: -72.1793 },
            name: 'NW launch',
            source: 'osm',
            parkingAreaId: 'lot',
            approachMeters: 214,
            approachRouted: true,
          },
        ],
        parking: [{ id: 'lot', coord: { lat: 43.649, lng: -72.18 }, name: 'Dam lot' }],
        blockedIds: [],
        alerts: [],
      });
      mocks.server = (name, args) => {
        if (name !== 'putIns:promote') return;
        const prior = mocks.results.get(access) as { putIns: Record<string, unknown>[] };
        mocks.results.set(access, {
          ...prior,
          putIns: prior.putIns.map((p) =>
            p.id === args.putInId ? { ...p, source: 'official' } : p,
          ),
        });
      };
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Make official' }));
      await waitFor(() => expect(mocks.calls).toHaveLength(1));
      rerender(<AccessTab bodyId="wb1" />);
      // One launch, now official, its walk kept — never a second row beside it.
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Make official' })).toBeNull(),
      );
      expect(screen.getAllByText('NW launch')).toHaveLength(1);
      expect(screen.getByText('214')).toBeTruthy();
      expect(mocks.calls).toHaveLength(1);
    });
  });

  /**
   * **The latest press wins** (`useLatestPick`): a ruling shows at once, each press is sent in press
   * order, and the record is drawn again once every press has been answered. Ruling no public access
   * counts as a press once its reason is confirmed.
   */
  describe('the latest press wins', () => {
    const body = getFunctionName(api.waterBodies.get);
    let land: () => void = () => {};
    beforeEach(() => {
      mocks.hold = new Promise<void>((r) => {
        land = r;
      });
      mocks.server = (name, args) => {
        if (name !== 'waterBodies:setPublicAccess') return;
        const prior = mocks.results.get(body) as { body: Record<string, unknown> };
        const next = { ...prior.body };
        if (args.verdict === null) delete next.publicAccess;
        else next.publicAccess = { verdict: args.verdict, decidedAt: Date.now() };
        mocks.results.set(body, { available: true, body: next });
      };
    });
    const verdicts = () => mocks.calls.map((c) => (c[1] as { verdict: unknown }).verdict);
    const recorded = () =>
      (mocks.results.get(body) as { body: { publicAccess?: { verdict: string } } }).body
        .publicAccess?.verdict ?? null;

    it('Clear the ruling, then Rule accessible before the first answer: ends accessible', async () => {
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Clear the ruling' }));
      // Shown at once: no ruling, so accessible can be ruled again.
      expect(screen.queryByRole('button', { name: 'Clear the ruling' })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Rule accessible' }));
      land();
      await waitFor(() => expect(verdicts()).toEqual([null, 'open']));
      await waitFor(() => expect(recorded()).toBe('open'));
      rerender(<AccessTab bodyId="wb1" />);
      expect(screen.queryByRole('button', { name: 'Rule accessible' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Clear the ruling' })).toBeTruthy();
    });

    it('Clear the ruling, then Rule no public access before the first answer: the dialog waits for its own answer', async () => {
      const { rerender } = render(<AccessTab bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Clear the ruling' }));
      await userEvent.click(screen.getByRole('button', { name: 'Rule no public access' }));
      const dialog = await screen.findByRole('alertdialog');
      await userEvent.type(within(dialog).getByRole('textbox'), 'Posted all round');
      await userEvent.click(within(dialog).getByRole('button', { name: 'Rule no public access' }));
      // Confirmed, the press counts — the dialog stays, holding the reason, until it is answered.
      expect(screen.getByRole('alertdialog')).toBeTruthy();
      land();
      await waitFor(() => expect(verdicts()).toEqual([null, 'none']));
      expect(mocks.calls[1]?.[1]).toMatchObject({ reason: 'Posted all round' });
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      rerender(<AccessTab bodyId="wb1" />);
      expect(recorded()).toBe('none');
      expect(screen.queryByRole('button', { name: 'Rule no public access' })).toBeNull();
    });
  });

  describe('a switch to another body that is already read', () => {
    const toOther = () => {
      const prior = mocks.results.get(getFunctionName(api.waterBodies.get)) as {
        body: Record<string, unknown>;
      };
      mocks.results.set(getFunctionName(api.waterBodies.get), {
        available: true,
        body: { ...prior.body, _id: 'wb2', name: 'Crystal Lake' },
      });
    };

    it('drops every open dialog and its typed reason; nothing typed for one body is sent for the other', async () => {
      const { rerender } = render(<BodyTabHost Wiring={AccessTab} bodyId="wb1" />);
      await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
      const dialog = await screen.findByRole('alertdialog');
      await userEvent.type(within(dialog).getByRole('textbox'), 'A private dock');
      toOther();
      rerender(<BodyTabHost Wiring={AccessTab} bodyId="wb2" />);
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.queryByDisplayValue('A private dock')).toBeNull();
      // The ruling's reason dialog, opened on the next body, starts clean.
      await userEvent.click(screen.getByRole('button', { name: 'Rule no public access' }));
      expect(within(await screen.findByRole('alertdialog')).getByRole('textbox')).toHaveValue('');
      expect(mocks.calls).toEqual([]);
    });

    it('a write started on one body still lands after the switch, and its receipt names that body', async () => {
      let land: () => void = () => {};
      mocks.hold = new Promise<void>((r) => {
        land = r;
      });
      const { rerender } = render(
        <BodyTabHost Wiring={AccessTab} name="Mascoma Lake" bodyId="wb1" />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Clear the ruling' }));
      toOther();
      rerender(<BodyTabHost Wiring={AccessTab} name="Crystal Lake" bodyId="wb2" />);
      land();
      await new Promise((r) => setTimeout(r, 0));
      // Pressed is committed: it lands on its own body, and its receipt says whose it was.
      expect(mocks.announce).toHaveBeenCalledTimes(1);
      expect(mocks.announce).toHaveBeenCalledWith(
        expect.objectContaining({ subject: 'Mascoma Lake' }),
      );
      expect(mocks.calls).toEqual([
        ['waterBodies:setPublicAccess', { waterBodyId: 'wb1', verdict: null }],
      ]);
    });
  });
});
