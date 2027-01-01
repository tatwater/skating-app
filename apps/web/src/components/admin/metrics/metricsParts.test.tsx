import { INBOX_FACETS } from '@skating/core';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ChartLegend } from '@/components/kit/chart-legend';
import { CoverageByState, ListedBodiesBar } from './CoverageByState';
import { KeepingUpStats, ResolveHistogram, TICKET_LEGEND } from './KeepingUp';
import {
  BOARD_COVERAGE,
  BOARD_DAYS,
  BOARD_KEEPING_UP,
  BOARD_SHOWING_UP,
  METRICS_NOW,
  RECORDED_COVERAGE,
} from './metricsFixtures';
import { metricsNotRecorded, SUPPORT_CATEGORIES } from './metricsModel';
import { AgeValue, ColumnHead, DayTick, SeasonNotOpen } from './metricsParts';
import { MostReported, ShowingUp, ShowingUpStats, VantageSplit, WaysToSignIn } from './ShowingUp';

describe('ChartLegend', () => {
  it('draws a bar as a square and a line as a hairline, in the series ink', () => {
    const { container } = render(
      <ChartLegend
        items={[
          { label: 'Hours waiting', ink: 'var(--fg)', mark: 'line' },
          { label: 'Safety', ink: 'var(--bad)' },
        ]}
      />,
    );
    const [line, bar] = container.querySelectorAll<HTMLElement>(
      '[data-slot="chart-legend-swatch"]',
    );
    expect(line?.dataset.mark).toBe('line');
    expect(line?.style.borderColor).toBe('var(--fg)');
    expect(bar?.dataset.mark).toBe('bar');
    expect(bar?.style.background).toBe('var(--bad)');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Hours waiting',
      'Safety',
    ]);
  });
});

describe('ColumnHead', () => {
  it('is a second-level heading in the kit’s column type, over its rule', () => {
    render(<ColumnHead id="keeping-up">Keeping up</ColumnHead>);
    const head = screen.getByRole('heading', { level: 2, name: 'Keeping up' });
    expect(head).toHaveAttribute('data-slot', 'metrics-column-head');
    expect(head).toHaveAttribute('id', 'keeping-up');
    // The rule sits a fixed gap under the caps only while the line is the type's own height: a
    // merge that drops the leading (the kit's base one precedes its size) pushes it down.
    expect(head.className.split(' ')).toEqual(
      expect.arrayContaining(['text-logo', 'leading-none', 'border-line2']),
    );
  });
});

describe('AgeValue and DayTick', () => {
  it('sets each figure with its unit', () => {
    const { container } = render(
      <AgeValue
        parts={[
          { n: 3, unit: 'd' },
          { n: 22, unit: 'h' },
        ]}
      />,
    );
    expect(container.textContent).toBe('3 d22 h');
    expect(container.querySelectorAll('[data-slot="value-unit"]')).toHaveLength(2);
  });

  it('says Today for the last day, in the bright ink, and a date otherwise', () => {
    const { container } = render(
      <svg>
        <title>Axis</title>
        <DayTick payload={{ value: '2027-01-16' }} today="2027-01-16" />
        <DayTick payload={{ value: '2027-01-03' }} today="2027-01-16" />
      </svg>,
    );
    const [today, other] = container.querySelectorAll('text');
    expect(today?.textContent).toBe('Today');
    expect(today?.style.fill).toBe('var(--fg)');
    expect(other?.textContent).toBe('3 Jan');
    expect(other?.hasAttribute('data-today')).toBe(false);
  });
});

describe('Open support tickets', () => {
  it('stacks every category the Support lane has a tab for, Feedback included, Safety on top', () => {
    const tabs = INBOX_FACETS.support.filter((f) => f !== 'all');
    expect([...SUPPORT_CATEGORIES].sort()).toEqual([...tabs].sort());
    expect(SUPPORT_CATEGORIES).toEqual(['bug', 'account', 'other', 'feedback', 'safety']);
  });

  it('keys each one in its own tone, so no two read alike', () => {
    expect(TICKET_LEGEND.map((i) => i.label)).toEqual([
      'Bug',
      'Account',
      'Other',
      'Feedback',
      'Safety',
    ]);
    expect(new Set(TICKET_LEGEND.map((i) => i.ink)).size).toBe(TICKET_LEGEND.length);
    expect(TICKET_LEGEND.find((i) => i.label === 'Feedback')?.ink).toBe('var(--fg)');
  });
});

describe('Keeping up stats', () => {
  it('drops the ticket stat for a viewer without support access', () => {
    render(<KeepingUpStats data={{ ...BOARD_KEEPING_UP, support: null }} now={METRICS_NOW} />);
    expect(screen.queryByText('Open tickets')).toBeNull();
    expect(screen.getByText('Open flags')).toBeTruthy();
  });

  it('says nothing is open rather than inventing an age', () => {
    render(
      <KeepingUpStats
        data={{ ...BOARD_KEEPING_UP, oldestOpenFlag: null, openFlags: { total: 0, safety: 0 } }}
        now={METRICS_NOW}
      />,
    );
    expect(screen.getByText('Nothing open')).toBeTruthy();
    // No "0 safety": an empty clause is left out.
    expect(screen.queryByText(/safety/)).toBeNull();
  });

  it('writes a long queue with its thousands separated, as the rest of the page does', () => {
    const support = BOARD_KEEPING_UP.support as NonNullable<typeof BOARD_KEEPING_UP.support>;
    render(
      <KeepingUpStats
        data={{
          ...BOARD_KEEPING_UP,
          openFlags: { total: 1_000, safety: 0 },
          resolvedWeek: [600, 700, 0, 0, 0, 0, 0, 0],
          support: { ...support, open: 1_234 },
        }}
        now={METRICS_NOW}
      />,
    );
    expect(screen.getByText('1,234')).toBeTruthy();
    expect(screen.getByText('1,000')).toBeTruthy();
    expect(screen.getByText('1,300')).toBeTruthy();
  });
});

describe('Showing up', () => {
  it('leaves out a sub-line with nothing to say', () => {
    render(
      <ShowingUpStats
        week={{
          reports: { count: 0, people: 0 },
          accounts: { added: 0, total: 1 },
          signedIn: { people: 1, twoDaysOrMore: 0 },
          contributors: { people: 0, firstTime: 0 },
        }}
      />,
    );
    expect(screen.queryByText(/^By /)).toBeNull();
    expect(screen.queryByText(/two days/)).toBeNull();
    expect(screen.queryByText(/first time/)).toBeNull();
    expect(screen.getByText('1 total')).toBeTruthy();
  });

  it('draws unstated reports hollow, and only when there are some', () => {
    const { container, rerender } = render(
      <VantageSplit counts={{ on_ice: 2, shore: 11, secondhand: 1, unstated: 0 }} />,
    );
    expect(container.querySelector('[data-key="unstated"]')).toBeNull();
    rerender(<VantageSplit counts={{ on_ice: 2, shore: 0, secondhand: 1, unstated: 5 }} />);
    const unstated = container.querySelector<HTMLElement>(
      '[data-slot="vantage-segment"][data-key="unstated"]',
    );
    expect(unstated?.style.flexGrow).toBe('5');
    expect(unstated?.className).toContain('border-line2');
    // A zero vantage keeps its key (it says 0) but draws no segment.
    expect(container.querySelector('[data-slot="vantage-segment"][data-key="shore"]')).toBeNull();
    expect(screen.getByText('From shore').closest('div')?.textContent).toBe('From shore0');
  });

  it('draws an empty split as one quiet bar', () => {
    const { container } = render(
      <VantageSplit counts={{ on_ice: 0, shore: 0, secondhand: 0, unstated: 0 }} />,
    );
    expect(container.querySelectorAll('[data-slot="vantage-segment"]')).toHaveLength(0);
    expect(screen.getByRole('img').querySelector('i')?.className).toContain('bg-line');
  });

  it('sets each way to sign in against everyone, and says what the numbers are', () => {
    const { container, rerender } = render(
      <WaysToSignIn
        counts={{ people: 40, emailOnly: 20, google: 18, apple: 0, passkey: 4, phone: 0 }}
      />,
    );
    const at = (key: string) => container.querySelector<HTMLElement>(`[data-key="${key}"]`);
    // Everyone can be emailed a code; who has nothing else is the line's.
    expect(at('email')?.textContent).toBe('Email OTP40100%');
    expect(at('google')?.textContent).toBe('Google1845%');
    expect(at('google')?.querySelector<HTMLElement>('[data-slot="ways-in-bar"]')?.style.width).toBe(
      '45%',
    );
    expect(at('apple')?.textContent).toBe('Apple00%');
    expect(
      screen.getByText(/^20 of 40 accounts have only email\. .*connected, not what was used/),
    ).toBeTruthy();
    rerender(
      <WaysToSignIn
        counts={{ people: 1, emailOnly: 1, google: 0, apple: 0, passkey: 0, phone: 0 }}
      />,
    );
    expect(screen.getByText(/^1 of 1 account has only email\./)).toBeTruthy();
    // Nobody at all: no bar, and no division by nobody.
    rerender(
      <WaysToSignIn
        counts={{ people: 0, emailOnly: 0, google: 0, apple: 0, passkey: 0, phone: 0 }}
      />,
    );
    expect(at('google')?.querySelector<HTMLElement>('[data-slot="ways-in-bar"]')?.style.width).toBe(
      '0px',
    );
    rerender(<WaysToSignIn counts={null} />);
    expect(container.querySelector('[data-slot="ways-in"]')).toHaveAttribute('data-unrecorded');
  });

  it('says the ways to sign in aren’t recorded when the server is older than the page', () => {
    const { signInMethods: _absent, ...older } = BOARD_SHOWING_UP;
    const { container } = render(<ShowingUp data={older} days={BOARD_DAYS} />);
    expect(container.querySelector('[data-slot="ways-in"]')).toHaveAttribute('data-unrecorded');
    expect(screen.queryByText(/^As of/)).toBeNull();
  });

  it('opens the chosen body, and rows stay plain without a handler', async () => {
    const rows = [
      { bodyId: 'w1', name: 'Mascoma Lake', reports: 7, photos: 12, people: 4, lastReportAt: 0 },
      { bodyId: 'w2', name: 'Crystal Lake', reports: 3, photos: 9, people: 2, lastReportAt: 0 },
    ];
    const onOpenBody = vi.fn();
    const { unmount } = render(<MostReported rows={rows} onOpenBody={onOpenBody} />);
    expect(screen.getByText('Crystal Lake').closest('tr')).toHaveAttribute('data-clickable');
    await userEvent.click(screen.getByText('Crystal Lake'));
    expect(onOpenBody).toHaveBeenCalledExactlyOnceWith('w2');
    unmount();
    render(<MostReported rows={rows} />);
    expect(screen.getByText('Crystal Lake').closest('tr')).not.toHaveAttribute('data-clickable');
  });

  it('dates the last report in the reader’s zone', () => {
    render(
      <MostReported
        rows={[
          {
            bodyId: 'm',
            name: 'Mascoma Lake',
            reports: 7,
            photos: 12,
            people: 4,
            lastReportAt: Date.UTC(2027, 0, 14, 3, 0),
          },
        ]}
        timeZone="America/New_York"
      />,
    );
    const row = screen.getByText('Mascoma Lake').closest('tr') as HTMLElement;
    expect(within(row).getByText('13 Jan')).toBeTruthy();
  });
  // The empty list-end tab measures its face (`document.fonts`), which jsdom lacks: the Quiet
  // story checks it in a browser.
});

describe('Coverage by state', () => {
  it('splits the listed bodies by state, each in its own swatch', () => {
    const { container } = render(<ListedBodiesBar data={BOARD_COVERAGE} />);
    const shares = [...container.querySelectorAll<HTMLElement>('[data-slot="state-share"]')];
    expect(shares.map((s) => s.dataset.state)).toEqual(['VT', 'NH', 'ME', 'NY', 'MA']);
    expect(shares[1]?.style.flexGrow).toBe('6120');
    expect(shares[0]?.style.background).toBe('var(--fg)');
    expect(screen.getByText('24,953')).toBeTruthy();
  });

  it('names states in full, writes the rate, and dims a zero', () => {
    render(<CoverageByState data={BOARD_COVERAGE} />);
    const nh = screen.getByText('New Hampshire').closest('tr') as HTMLElement;
    expect(within(nh).getByText('1.47')).toBeTruthy();
    const ny = screen.getByText('New York').closest('tr') as HTMLElement;
    for (const zero of within(ny).getAllByText('0')) expect(zero.className).toContain('text-fg3');
  });

  it('reads an unrecorded column as a dash, never a zero', () => {
    const { container } = render(<CoverageByState data={RECORDED_COVERAGE} />);
    const dashes = container.querySelectorAll('[data-unrecorded]');
    expect(dashes).toHaveLength(20);
    for (const dash of dashes) expect(dash.textContent).toBe('—');
  });

  it('reads an unrecorded report count as a dash in the rate too', () => {
    render(
      <CoverageByState
        data={{
          listedBodies: 10,
          states: [
            {
              state: 'QC',
              bodies: 10,
              reports: null,
              comments: null,
              photos: null,
              kudos: null,
              contributors: null,
            },
          ],
        }}
      />,
    );
    const row = screen.getByText('QC').closest('tr') as HTMLElement;
    // Six count columns and the rate: every one a dash.
    expect(within(row).getAllByText('—')).toHaveLength(6);
  });
});

describe('the tab before its reads exist', () => {
  const unread = metricsNotRecorded(BOARD_DAYS, { support: true });

  it('says every stat is not recorded, and guesses no "nothing open"', () => {
    render(<KeepingUpStats data={unread.keepingUp} now={METRICS_NOW} />);
    expect(screen.getAllByText('Not recorded yet')).toHaveLength(4);
    expect(screen.queryByText('Nothing open')).toBeNull();
    for (const value of document.querySelectorAll('[data-slot="value"]')) {
      expect(value).toHaveTextContent('—');
    }
  });

  it('draws the week unread on the right too', () => {
    render(<ShowingUpStats week={unread.showingUp.week} />);
    expect(screen.getAllByText('Not recorded yet')).toHaveLength(4);
  });

  // The two tables' unread list-end tabs measure their face (`document.fonts`), which jsdom lacks:
  // the Not read yet story checks them in a browser.
  it('draws vantage and the listed bodies as unread, never as zero', () => {
    render(
      <>
        <VantageSplit counts={unread.showingUp.vantage} />
        <ListedBodiesBar data={unread.coverage} />
      </>,
    );
    expect(screen.getByText('Not recorded yet')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Not recorded yet' })).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('leaves the support half out for a viewer who may not read it', () => {
    const modView = metricsNotRecorded(BOARD_DAYS, { support: false });
    expect(modView.keepingUp.support).toBeNull();
    render(<KeepingUpStats data={modView.keepingUp} now={METRICS_NOW} />);
    expect(screen.queryByText('Open tickets')).toBeNull();
  });
});

describe('the season before its window opens', () => {
  it('says when the record begins in every season-ranged section, whatever was read', () => {
    render(
      <SeasonNotOpen opensOn="2027-10-01">
        <VantageSplit counts={{ on_ice: 2, shore: 11, secondhand: 1, unstated: 0 }} />
        <ResolveHistogram title="Flags · time to resolve" noun="Flags" buckets={[5, 2, 0, 1]} />
      </SeasonNotOpen>,
    );
    expect(screen.getAllByText('Record begins 1 Oct')).toHaveLength(2);
    expect(screen.queryByText('11')).toBeNull();
    expect(screen.queryByText('None resolved this season')).toBeNull();
  });

  it('says nothing of it once the window is open', () => {
    render(<VantageSplit counts={{ on_ice: 2, shore: 11, secondhand: 1, unstated: 0 }} />);
    expect(screen.queryByText(/Record begins/)).toBeNull();
    expect(screen.getByText('11')).toBeInTheDocument();
  });
});

describe('Showing up — contributors this week', () => {
  const week = { reports: null, accounts: null, signedIn: null };
  const tile = () => screen.getByText('Contributors').parentElement as HTMLElement;

  it('keeps the count when who is new can’t be told, and says so', () => {
    render(<ShowingUpStats week={{ ...week, contributors: { people: 6, firstTime: null } }} />);
    expect(tile()).toHaveTextContent('6');
    expect(tile()).toHaveTextContent('First-timers not recorded');
  });

  it('names the first-timers when it can', () => {
    render(<ShowingUpStats week={{ ...week, contributors: { people: 6, firstTime: 2 } }} />);
    expect(tile()).toHaveTextContent('2 for the first time');
  });
});
