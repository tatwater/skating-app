import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MARKED_HAZARDS } from './flagFixtures';
import { ReportHazards } from './ReportHazards';

const m = vi.hoisted(() => ({ answer: undefined as unknown, retry: vi.fn() }));
vi.mock('@/lib/signedInArgs', () => ({ useSignedInQueries: (reads: unknown) => reads }));
vi.mock('../../../reads/consoleReads', async (original) => ({
  ...(await original<object>()),
  useConsoleReads: () => ({ hazards: m.answer }),
  isFailed: (x: unknown) => (x as { failed?: boolean } | undefined)?.failed === true,
}));

beforeEach(() => {
  m.answer = undefined;
});

describe('the hazards a report marked', () => {
  it('says nothing until they are known, so never that there are none', () => {
    expect(render(<ReportHazards reportId="r1" />).container).toBeEmptyDOMElement();
  });

  it('lists them, or says there are none', () => {
    m.answer = MARKED_HAZARDS;
    const { rerender } = render(<ReportHazards reportId="r1" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    m.answer = [];
    rerender(<ReportHazards reportId="r1" />);
    expect(screen.getByText('No hazards from it on the map')).toBeInTheDocument();
  });

  it('says when they couldn’t be read', () => {
    m.answer = { failed: true, retry: m.retry, pending: false };
    render(<ReportHazards reportId="r1" />);
    expect(screen.getByText('Couldn’t load the hazards it marked.')).toBeInTheDocument();
  });
});
