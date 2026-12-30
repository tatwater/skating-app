import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ArrivedAtProvider, useArrivedAt, useOwnArrivedAt } from './useArrivedAt';

afterEach(() => vi.useRealTimers());

function Reads({ name }: { name: string }) {
  const [at, reread] = useArrivedAt();
  return (
    <button type="button" onClick={reread}>
      {`${name} ${at}`}
    </button>
  );
}

it('a press in one place is the same now in every other', () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
  function Sheet() {
    return (
      <ArrivedAtProvider value={useOwnArrivedAt()}>
        <Reads name="chips" />
        <Reads name="ruler" />
      </ArrivedAtProvider>
    );
  }
  render(<Sheet />);
  vi.setSystemTime(5000);
  act(() => screen.getByRole('button', { name: 'chips 1000' }).click());
  expect(screen.getByRole('button', { name: 'chips 5000' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'ruler 5000' })).toBeInTheDocument();
});
