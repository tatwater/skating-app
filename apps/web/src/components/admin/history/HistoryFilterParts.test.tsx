import { BODY_HISTORY_GROUPS } from '@skating/core';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  HistoryFilterButton,
  HistoryFilterPanel,
  HistoryFilterSummary,
  HistoryNoMatch,
  HistoryOlderFoot,
} from './HistoryFilterParts';
import { NO_FILTER } from './historyFilter';

const WHO = [
  { id: 'u1', name: 'Teagan Atwater' },
  { id: 'u2', name: 'Sarah Berman' },
];

describe('the filter panel', () => {
  it('draws What, When and Who, the chosen choice of each pressed', () => {
    render(
      <HistoryFilterPanel
        filter={{ ...NO_FILTER, what: 'places', who: 'u1' }}
        groups={BODY_HISTORY_GROUPS}
        who={WHO}
        machine
        onChange={() => {}}
      />,
    );
    const what = screen.getByRole('group', { name: 'What' });
    expect(within(what).getByRole('button', { name: 'Places' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(what).getByRole('button', { name: 'Everything' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(within(what).getByRole('button', { name: 'The record' })).toBeInTheDocument();
    // Names and Data are their own chips, in that order.
    const chips = within(what)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(chips.indexOf('Data')).toBe(chips.indexOf('Names') + 1);
    const when = screen.getByRole('group', { name: 'When' });
    expect(within(when).getByRole('button', { name: 'Any time' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const who = screen.getByRole('group', { name: 'Who' });
    // First names, each beside its circle; the machine last.
    expect(within(who).getByRole('button', { name: /Teagan/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(who).getByRole('button', { name: /Sarah/ })).toBeInTheDocument();
    expect(within(who).getByRole('button', { name: 'The machine' })).toBeInTheDocument();
  });

  it('changes the filter at once, a range only once it has both days', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <HistoryFilterPanel
        filter={NO_FILTER}
        groups={BODY_HISTORY_GROUPS}
        who={WHO}
        machine={false}
        onChange={onChange}
      />,
    );
    // No machine choice when the machine hasn't acted.
    expect(screen.queryByRole('button', { name: 'The machine' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hazards' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTER, what: 'hazards' });
    fireEvent.click(screen.getByRole('button', { name: /Sarah/ }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTER, who: 'u2' });
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTER, when: 'last30' });
    fireEvent.click(screen.getByRole('button', { name: 'A range' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTER, when: 'range' });
    rerender(
      <HistoryFilterPanel
        filter={{ ...NO_FILTER, when: 'range' }}
        groups={BODY_HISTORY_GROUPS}
        who={WHO}
        machine={false}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTER, when: 'range', from: '2026-09-01' });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-30' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...NO_FILTER, when: 'range', to: '2026-09-30' });
  });

  it('keeps a staffer or the machine the address named, even before Who is read', () => {
    render(
      <HistoryFilterPanel
        filter={{ ...NO_FILTER, who: 'u9' }}
        groups={BODY_HISTORY_GROUPS}
        who={[]}
        machine={false}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('button', { name: /One/ })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('the rest of the parts', () => {
  it('the button is lit while a filter is on or the panel is open', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <HistoryFilterButton open={false} on={false} onToggle={onToggle} />,
    );
    const button = screen.getByRole('button', { name: 'Filter' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).not.toHaveAttribute('data-on');
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalled();
    rerender(<HistoryFilterButton open on onToggle={onToggle} controls="panel" />);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-controls', 'panel');
    expect(button).toHaveAttribute('data-on');
  });

  it('the summary and the empty answer each clear the filter', () => {
    const onClear = vi.fn();
    render(
      <>
        <HistoryFilterSummary text="Places · by Teagan" onClear={onClear} />
        <HistoryNoMatch words="No Access changes in this body’s History." onClear={onClear} />
      </>,
    );
    expect(screen.getByText('Places · by Teagan')).toBeInTheDocument();
    expect(screen.getByText('No changes match')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
    expect(onClear).toHaveBeenCalledTimes(2);
  });

  it('the foot offers Older only where the read said where it starts', () => {
    const onOlder = vi.fn();
    const { rerender } = render(<HistoryOlderFoot shown={50} onOlder={onOlder} pending={false} />);
    expect(screen.getByText('50 shown, newest first')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    expect(onOlder).toHaveBeenCalled();
    rerender(<HistoryOlderFoot shown={50} onOlder={null} pending={false} />);
    expect(screen.queryByRole('button', { name: 'Older' })).toBeNull();
    rerender(<HistoryOlderFoot shown={50} onOlder={null} pending />);
    expect(screen.getByRole('button', { name: 'Older' })).toHaveAttribute('aria-busy', 'true');
  });
});
