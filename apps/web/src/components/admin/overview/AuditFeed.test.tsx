import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { stubJsdomAnimations } from '@/components/admin/body/tabs/jsdomStubs';
import { AuditFeed } from './AuditFeed';
import type { FeedRow } from './overviewData';

// The feed scrolls in the kit's ScrollArea, whose viewport asks for the Web Animations jsdom lacks
// (`getAnimations`, from a timer after the render): without the shared stub that timer throws.
beforeAll(stubJsdomAnimations);

const row = (over: Partial<FeedRow>): FeedRow => ({
  id: 'a',
  at: 1_000,
  actor: 'Teagan',
  action: 'Boosted body',
  target: { type: 'waterbody', id: 'w1', label: 'Body' },
  ...over,
});

describe('AuditFeed — who acted', () => {
  it('a write made through a script reads "Teagan via seed-destinations", the name in mono', () => {
    render(<AuditFeed rows={[row({ via: 'seed-destinations' })]} now={2_000} />);
    const via = screen.getByText('seed-destinations');
    expect(via).toHaveAttribute('data-slot', 'feed-via');
    expect(via.className).toMatch(/family-mono/);
    expect(via.parentElement).toHaveTextContent(/^Teagan via seed-destinations$/);
  });

  it('a write from the console names the person alone, and the machine as system', () => {
    render(<AuditFeed rows={[row({}), row({ id: 'b', actor: null })]} now={2_000} />);
    expect(document.querySelector('[data-slot="feed-via"]')).toBeNull();
    expect(screen.getByText('Teagan')).toBeInTheDocument();
    expect(screen.getByText('system')).toBeInTheDocument();
  });
});

describe('AuditFeed — as the minute turns', () => {
  it('keeps every cell, so a press under way isn’t lost, and moves the times on', () => {
    const rows = [row({})];
    const at = (now: number) => <AuditFeed rows={rows} now={now} onOpenTarget={() => {}} />;
    const { rerender } = render(at(1_000 + 5 * 60_000));
    const cells = () => [...document.querySelectorAll('td > *')];
    const before = cells();
    const when = before[0]?.textContent;
    // Days on, when a time of day has become a date.
    rerender(at(1_000 + 3 * 86_400_000));
    expect(before).toHaveLength(4);
    cells().forEach((cell, i) => {
      expect(cell).toBe(before[i]);
    });
    expect(before[0]?.textContent).not.toBe(when);
  });
});
