import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const who = vi.hoisted(() => ({
  people: [
    { userId: 'u1', username: 'sarah', displayName: 'Sarah Berman' },
    {
      userId: 'u2',
      username: 'teagan',
      displayName: 'Teagan Atwater',
      profileImageUrl: 'https://img.example/t.jpg',
    },
  ],
  machine: true,
  capped: false,
}));

vi.mock('@/lib/useRole', () => ({ useRole: () => ({ can: () => true }) }));
vi.mock('../../history/useHistoryPages', () => ({
  useHistoryFilterUrl: () => ({ filter: { who: 'u2' }, setFilter: vi.fn() }),
  useHistoryPages: () => ({}),
}));
vi.mock('../../reads/consoleReads', () => ({
  isFailed: () => false,
  read: vi.fn(),
  useConsoleReads: () => ({ base: undefined, who }),
}));
vi.mock('../../reads/readArgs', () => ({ ID_SHAPE: /./, useClockFor: () => 0 }));
vi.mock('./useBodyConsole', () => ({ HISTORY_LIMIT: 1 }));

const { useBodyHistoryControls } = await import('./useBodyHistoryControls');

describe('useBodyHistoryControls', () => {
  it('offers each staffer who has acted, with their photo when they have one', () => {
    const { result } = renderHook(() => useBodyHistoryControls('b1'));
    expect(result.current?.who).toEqual({
      people: [
        { id: 'u1', name: 'Sarah Berman', src: null },
        { id: 'u2', name: 'Teagan Atwater', src: 'https://img.example/t.jpg' },
      ],
      machine: true,
      capped: false,
    });
  });
});
