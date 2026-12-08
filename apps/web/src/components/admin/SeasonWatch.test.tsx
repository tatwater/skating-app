import { DEFAULT_SEASON_WATCH_SETTINGS, evaluateSeason } from '@skating/core';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { toForm } from '@/lib/seasonPreview';
import {
  FieldDates,
  historyFillHint,
  PreviewTable,
  previewFillHint,
  SettingsEditor,
  WatchCard,
  type WatchRow,
} from './SeasonWatch';

const ROW: WatchRow = {
  season: 'winter-2026-27',
  opensOn: '2026-10-03',
  openedBy: ['sentinel'],
  winterFrom: null,
  detectedAt: Date.parse('2026-10-04T20:46:00Z'),
  settingsVersion: 1,
  opening: {
    sentinels: [
      { name: 'Upper Lake of the Clouds', state: 'NH', lowC: -0.4 },
      { name: 'Eagle Lake', state: 'NH', lowC: 0 },
    ],
    corpus: { frozen: 0, reporting: 25 },
  },
  imageryNudgeOn: '2026-10-06',
  emailsSent: [{ kind: 'opened', sentOn: '2026-10-04' }],
  emailQueue: [{ email: { kind: 'imagery', date: '2026-10-06' } }],
};

describe('WatchCard', () => {
  it('says plainly when no watch is open', () => {
    render(
      <WatchCard season="winter-2026-27" floor="2026-10-01" row={null} onReset={async () => {}} />,
    );
    expect(screen.getByText(/No ice watch is open for winter-2026-27/)).toBeInTheDocument();
  });

  it('shows what opened it, the emails sent and queued, and resets only on the word', async () => {
    const onReset = vi.fn(async () => {});
    render(<WatchCard season="winter-2026-27" floor="2026-10-01" row={ROW} onReset={onReset} />);
    expect(screen.getByText('Upper Lake of the Clouds, NH')).toBeInTheDocument();
    expect(screen.getByText('31.3°F')).toBeInTheDocument();
    expect(screen.getByText('Opened by a sentinel')).toBeInTheDocument();
    expect(screen.getByText(/0 of 25 ordinary lakes/)).toBeInTheDocument();
    expect(screen.getByText('sent Oct 4')).toBeInTheDocument();
    expect(screen.getByText('queued — one a day')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reset this watch…' }));
    const confirm = screen.getByRole('button', { name: 'Reset the watch' });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Type “reset” to confirm'), 'reset');
    await userEvent.click(confirm);
    expect(onReset).toHaveBeenCalledWith('reset');
  });

  it('states the winter night’s window count, or the share alone for a winter set in by one night', () => {
    const frozen = [
      { name: 'Umbagog Lake', state: 'ME', lowC: -3.1 },
      { name: 'Flagstaff Lake', state: 'ME', lowC: -2.7 },
    ];
    const card = (winter: WatchRow['winter']) =>
      render(
        <WatchCard
          season="winter-2026-27"
          floor="2026-10-01"
          row={{ ...ROW, winterFrom: '2026-12-11', winter }}
          onReset={async () => {}}
        />,
      );
    const windowed = card({ frozen, reporting: 3, nights: 10 });
    expect(
      screen.getByText('10 winter nights in the window · 2 of 3 lakes that night'),
    ).toBeInTheDocument();
    windowed.unmount();
    card({ frozen, reporting: 3 });
    expect(screen.getByText('2 of 3 ordinary lakes')).toBeInTheDocument();
  });

  it('names version 0 as the defaults it shipped with', () => {
    render(
      <WatchCard
        season="winter-2026-27"
        floor="2026-10-01"
        row={{ ...ROW, settingsVersion: 0 }}
        onReset={async () => {}}
      />,
    );
    expect(
      screen.getByText(/the defaults it shipped with \(before versions\)/),
    ).toBeInTheDocument();
  });

  it('a legacy row says its detail is coming', () => {
    const { opening: _o, ...legacy } = ROW;
    render(
      <WatchCard
        season="winter-2026-27"
        floor="2026-10-01"
        row={legacy}
        onReset={async () => {}}
      />,
    );
    expect(screen.getByText(/next daily check fills this in/)).toBeInTheDocument();
  });
});

describe('SettingsEditor', () => {
  const props = {
    form: toForm(DEFAULT_SEASON_WATCH_SETTINGS),
    edited: DEFAULT_SEASON_WATCH_SETTINGS,
    sentinels: [{ waterBodyId: 'a', name: 'Upper Lake of the Clouds', state: 'NH' }],
    pinned: [],
    picker: () => <span>picker</span>,
    onDiscard: () => {},
  };

  it('saves only a dirty, valid draft, with the note', async () => {
    const onSave = vi.fn(async () => {});
    const { rerender } = render(
      <SettingsEditor
        {...props}
        onFormChange={() => {}}
        onRosterChange={() => {}}
        dirty={false}
        onSave={onSave}
      />,
    );
    expect(screen.getByRole('button', { name: 'Save as a new version' })).toBeDisabled();
    rerender(
      <SettingsEditor
        {...props}
        onFormChange={() => {}}
        onRosterChange={() => {}}
        dirty
        onSave={onSave}
      />,
    );
    await userEvent.type(screen.getByLabelText('What changed, and why'), 'Matt');
    await userEvent.click(screen.getByRole('button', { name: 'Save as a new version' }));
    expect(onSave).toHaveBeenCalledWith('Matt');
  });

  it('names an invalid value and refuses to save it', () => {
    render(
      <SettingsEditor
        {...props}
        edited={{ ...DEFAULT_SEASON_WATCH_SETTINGS, winterFraction: 3 }}
        onFormChange={() => {}}
        onRosterChange={() => {}}
        dirty
        onSave={async () => {}}
      />,
    );
    expect(screen.getByText(/The winter share must be 1–100%/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save as a new version' })).toBeDisabled();
  });

  it('refuses a lost lake still in the roster, naming it', () => {
    render(
      <SettingsEditor
        {...props}
        lost={[
          { waterBodyId: 'a', name: 'Upper Lake of the Clouds' },
          { waterBodyId: 'z', name: 'Gone' },
        ]}
        onFormChange={() => {}}
        onRosterChange={() => {}}
        dirty
        onSave={async () => {}}
      />,
    );
    expect(
      screen.getByText('Upper Lake of the Clouds is not found any more — remove it.'),
    ).toBeInTheDocument();
    // Already removed from the draft: nothing to refuse.
    expect(screen.queryByText(/Gone is not found/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Save as a new version' })).toBeDisabled();
  });

  it('refuses an eleventh sentinel before the server has to', () => {
    render(
      <SettingsEditor
        {...props}
        sentinels={Array.from({ length: 11 }, (_, i) => ({ waterBodyId: `s${i}`, name: `S${i}` }))}
        onFormChange={() => {}}
        onRosterChange={() => {}}
        dirty
        onSave={async () => {}}
      />,
    );
    expect(screen.getByText('At most ten sentinels and ten pinned sites.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save as a new version' })).toBeDisabled();
  });

  it('edits a field and removes a sentinel', async () => {
    const onFormChange = vi.fn();
    const onRosterChange = vi.fn();
    render(
      <SettingsEditor
        {...props}
        onFormChange={onFormChange}
        onRosterChange={onRosterChange}
        dirty={false}
        onSave={async () => {}}
      />,
    );
    await userEvent.type(screen.getByLabelText(/Sentinel nights in a row/), '3');
    expect(onFormChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ sentinelNights: '13' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Remove Upper Lake of the Clouds' }));
    expect(onRosterChange).toHaveBeenCalledWith({ sentinels: [], pinned: [] });
  });
});

describe('PreviewTable', () => {
  it('strikes through the saved date where an edit changes it', () => {
    const series = [
      {
        siteId: 'c',
        sentinel: true,
        days: [
          { date: '2026-10-03', minTempC: -1 },
          { date: '2026-10-04', minTempC: -2 },
        ],
      },
    ];
    const row = (nights: number) => ({
      season: 'winter-2026-27',
      source: 'archive' as const,
      evaluation: evaluateSeason(
        series,
        { ...DEFAULT_SEASON_WATCH_SETTINGS, sentinelNights: nights },
        'winter-2026-27',
      ),
      firstSkated: '2026-11-20',
      lastSkated: null,
      leadDays: nights === 1 ? 48 : 47,
      watched: 28,
      missingLows: 0,
    });
    render(<PreviewTable edited={[row(2)]} saved={[row(1)]} fillHint="Fill history fills them" />);
    expect(screen.getByText('Oct 4')).toBeInTheDocument();
    expect(screen.getByText('Oct 3')).toHaveClass('line-through');
    expect(screen.getByText('47 days')).toBeInTheDocument();
    expect(screen.getByText('(archive)')).toBeInTheDocument();
    expect(screen.queryByText(/Lows incomplete/)).toBeNull();
  });

  it('says when a season is replayed over fewer lakes than the watch reads', () => {
    const row = {
      season: 'winter-2024-25',
      source: 'archive' as const,
      evaluation: evaluateSeason([], DEFAULT_SEASON_WATCH_SETTINGS, 'winter-2024-25'),
      firstSkated: null,
      lastSkated: null,
      leadDays: null,
      watched: 28,
      missingLows: 4,
    };
    render(<PreviewTable edited={[row]} saved={[row]} fillHint="saving fills them" />);
    expect(
      screen.getByText('Lows incomplete for 4 of 28 lakes — saving fills them'),
    ).toBeInTheDocument();
  });
});

describe('FieldDates', () => {
  it('lists, adds and removes', async () => {
    const onAdd = vi.fn(async () => {});
    const onRemove = vi.fn(async () => {});
    render(
      <FieldDates
        dates={[
          {
            _id: 'f1',
            season: 'winter-2025-26',
            kind: 'first_skated',
            date: '2025-12-01',
            place: 'Low Plains',
          },
        ]}
        seasons={['winter-2026-27', 'winter-2025-26']}
        onAdd={onAdd}
        onRemove={onRemove}
      />,
    );
    expect(screen.getByText('Low Plains')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onRemove).toHaveBeenCalledWith('f1');
    await userEvent.type(screen.getByLabelText('Date'), '2026-11-20');
    await userEvent.type(screen.getByLabelText('Where'), 'Eagle Lake');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledWith({
      season: 'winter-2026-27',
      kind: 'first_skated',
      date: '2026-11-20',
      place: 'Eagle Lake',
      note: '',
    });
  });

  it('says what a save fills, and what waits for someone with the permission (D426)', () => {
    // A holder's save fills whatever the re-drawn lakes lack; with nothing re-drawn, the press does.
    expect(previewFillHint(true, true)).toBe('saving fills them');
    expect(previewFillHint(false, true)).toBe('Fill history fills them');
    // Without it, a save fills only the lakes the edit brings in; older gaps need the press.
    expect(previewFillHint(true, false)).toBe(
      'saving fills the lakes this edit brings in; for older gaps, someone with the expensive-runs permission has to press Fill history',
    );
    expect(previewFillHint(false, false)).toBe(
      'to fill them, someone with the expensive-runs permission has to press Fill history',
    );
  });

  it("says how long the fill is spread over, in the server's pacing", () => {
    expect(historyFillHint(11, 32 * 75 * 60_000)).toContain('11 seasons');
    expect(historyFillHint(11, 32 * 75 * 60_000)).toContain('over about 40 hours');
    expect(historyFillHint(11, 10 * 2 * 60_000)).toContain('over about 20 minutes');
    // Nothing to spread out: no claim about the sweep.
    expect(historyFillHint(11, 0)).not.toContain('sweep');
  });
});
