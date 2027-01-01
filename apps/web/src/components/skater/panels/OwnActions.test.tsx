import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));
vi.mock('convex/react', async (load) => ({
  ...(await load<typeof import('convex/react')>()),
  useMutation: () => vi.fn(),
}));

import { editOfReport, sending } from '@/lib/sends';
import { WAITING_FOR_SIGNAL } from '../StillWaiting';
import { OwnActions } from './OwnActions';

afterEach(() => vi.restoreAllMocks());

it('an edit whose form was closed with no signal still says so here, and a second can’t start from before it', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  let arrive = () => {};
  void sending(editOfReport('r1'), new Promise<void>((done) => (arrive = done)));
  render(
    <>
      <OwnActions reportId="r1" leaves={null} />
      <OwnActions reportId="r2" leaves={null} />
    </>,
  );
  const [hers, another] = screen.getAllByRole('button', { name: 'Edit report' });
  const said = `Your changes haven’t been saved yet. ${WAITING_FOR_SIGNAL}`;
  expect(screen.getAllByText(said)).toHaveLength(1);
  expect(hers).toBeDisabled();
  expect(another).toBeEnabled();
  await act(async () => arrive());
  expect(screen.queryByText(said)).toBeNull();
  expect(hers).toBeEnabled();
});
