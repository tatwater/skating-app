import type { NameParts } from '@skating/core';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { AccountFields } from '@/lib/entryHold';
import { BOARD_NOON } from '@/test/boardNow';

import { AccountStep, type UsernameAvailability } from './AccountStep';

const KATE: AccountFields = {
  givenName: 'Kate',
  familyName: 'Donovan',
  username: 'kdonovan',
  month: 11,
  day: '2',
  year: '1988',
};

function renderAccount({
  initial,
  prefillName,
  taken,
  now = BOARD_NOON,
  availability = () => 'free',
}: {
  initial?: AccountFields;
  prefillName?: NameParts;
  taken?: string;
  now?: number;
  availability?: (username: string | null) => UsernameAvailability;
} = {}) {
  const onContinue = vi.fn();
  const onSignOut = vi.fn();
  const asked = vi.fn(availability);
  render(
    <AccountStep
      initial={initial ?? null}
      {...(prefillName !== undefined ? { prefillName } : {})}
      taken={taken ?? null}
      now={now}
      email="kate.donovan@gmail.com"
      useAvailability={asked}
      onContinue={onContinue}
      onSignOut={onSignOut}
    />,
  );
  return { onContinue, onSignOut, asked };
}

const field = (name: string) => screen.getByRole('textbox', { name });
const proceed = () => screen.getByRole('button', { name: 'Continue' });

describe('AccountStep', () => {
  it('opens on the name and keeps Continue off until the name, handle and date all pass', async () => {
    const user = userEvent.setup();
    renderAccount();
    await waitFor(() => expect(field('Given name')).toHaveFocus());
    expect(proceed()).toBeDisabled();
    await user.keyboard('Kate');
    await user.type(field('Family name'), 'Donovan');
    await user.type(field('Username'), 'KDonovan');
    await user.type(field('Day'), '2');
    await user.type(field('Year'), '1988');
    // No month yet: still a date being typed, so nothing is said and Continue waits.
    expect(proceed()).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('continues with the values checked and normalized, and writes nothing itself', async () => {
    const user = userEvent.setup();
    const { onContinue } = renderAccount({
      initial: {
        ...KATE,
        givenName: '  Mary   Ann ',
        familyName: ' van der  Berg',
        username: ' KDonovan ',
      },
    });
    await user.click(proceed());
    expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ username: ' KDonovan ' }), {
      givenName: 'Mary Ann',
      familyName: 'van der Berg',
      username: 'kdonovan',
      dateOfBirth: Date.UTC(1988, 10, 2),
    });
  });

  it('shows what the day and the year take until they have one', () => {
    renderAccount();
    expect(field('Day')).toHaveAttribute('placeholder', 'DD');
    expect(field('Year')).toHaveAttribute('placeholder', 'YYYY');
  });

  it('holds the 18+ gate in the field: amber on every part, Continue off', () => {
    const { onContinue } = renderAccount({
      initial: { ...KATE, month: 3, day: '14', year: '2010' },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('You must be at least 18 to use Gli.');
    expect(proceed()).toBeDisabled();
    expect(field('Day')).toHaveAttribute('aria-invalid', 'true');
    expect(field('Year')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('combobox', { name: 'Month' })).toHaveAttribute('aria-invalid', 'true');
    expect(onContinue).not.toHaveBeenCalled();
  });

  // The 18+ gate (D294) reads the UTC calendar at `now − 12 h`, so its edge is one absolute
  // instant: born 16 January 2009, a skater is admitted at noon UTC on 16 January 2027 (midnight at
  // UTC−12, the last calendar to reach the birthday) and not a millisecond sooner. That needs a
  // UTC-pinned clock. `BOARD_NOON` is local noon, which east of UTC falls before noon UTC (22:00 UTC
  // the day before, in UTC+14), so a birthday asserted against it held only west of Greenwich.
  const TURNS_18 = { ...KATE, month: 1, day: '16', year: '2009' };
  const ADMITTED_AT = Date.UTC(2027, 0, 16, 12);

  it('turns 18 at noon UTC on the birthday, once it is the birthday on every calendar', () => {
    renderAccount({ initial: TURNS_18, now: ADMITTED_AT });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(proceed()).toBeEnabled();
  });

  it('holds Continue the instant before, though the birthday has begun in UTC', () => {
    renderAccount({ initial: TURNS_18, now: ADMITTED_AT - 1 });
    expect(screen.getByRole('alert')).toHaveTextContent('You must be at least 18 to use Gli.');
    expect(proceed()).toBeDisabled();
  });

  it('says a date that isn’t one, once it is complete', () => {
    renderAccount({ initial: { ...KATE, month: 2, day: '31', year: '1990' } });
    expect(screen.getByRole('alert')).toHaveTextContent('That date doesn’t look right.');
    expect(proceed()).toBeDisabled();
  });

  it('asks the live check only for a handle that could be one', async () => {
    const user = userEvent.setup();
    const { asked } = renderAccount({ initial: { ...KATE, username: '' } });
    await user.type(field('Username'), 'k.');
    expect(asked).toHaveBeenLastCalledWith(null);
    await user.clear(field('Username'));
    await user.type(field('Username'), 'kdonovan');
    expect(asked).toHaveBeenLastCalledWith('kdonovan');
  });

  it('says a taken handle in the field with three to try, and one press takes one', async () => {
    const user = userEvent.setup();
    renderAccount({
      initial: KATE,
      availability: (u) => (u === 'kdonovan' ? 'taken' : 'free'),
    });
    expect(screen.getByText(/@kdonovan is taken/)).toBeInTheDocument();
    expect(proceed()).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '@katedonovan' }));
    expect(field('Username')).toHaveValue('katedonovan');
    expect(screen.queryByText(/is taken/)).toBeNull();
    expect(proceed()).toBeEnabled();
  });

  it('marks the handle the acceptance refused, and opens on it', async () => {
    renderAccount({ initial: KATE, taken: 'kdonovan' });
    expect(screen.getByText(/@kdonovan is taken/)).toBeInTheDocument();
    await waitFor(() => expect(field('Username')).toHaveFocus());
  });

  it('says the username rule as soon as a character can’t be in one', async () => {
    const user = userEvent.setup();
    renderAccount({ initial: { ...KATE, username: '' } });
    await user.type(field('Username'), 'kate.d');
    expect(screen.getByRole('alert')).toHaveTextContent('Use 3 to 30 letters');
    expect(proceed()).toBeDisabled();
  });

  it('starts each name field with the part Google gave, editable, and opens on the handle', async () => {
    const user = userEvent.setup();
    const { onContinue } = renderAccount({ prefillName: { given: 'Kate', family: 'Donovan' } });
    expect(field('Given name')).toHaveValue('Kate');
    expect(field('Family name')).toHaveValue('Donovan');
    await waitFor(() => expect(field('Username')).toHaveFocus());
    await user.clear(field('Given name'));
    await user.type(field('Given name'), 'Katherine');
    expect(field('Given name')).toHaveValue('Katherine');
    expect(onContinue).not.toHaveBeenCalled();
  });

  it('opens on the family name when the sign-in gave only a given name', async () => {
    renderAccount({ prefillName: { given: 'Kate', family: '' } });
    expect(field('Given name')).toHaveValue('Kate');
    await waitFor(() => expect(field('Family name')).toHaveFocus());
  });

  it('keeps a returning draft’s own name over the prefill', () => {
    renderAccount({
      initial: { ...KATE, givenName: 'Kate D.' },
      prefillName: { given: 'Kate', family: '' },
    });
    expect(field('Given name')).toHaveValue('Kate D.');
    expect(field('Family name')).toHaveValue('Donovan');
  });

  it('says a missing family name only once its field is left, and holds Continue', async () => {
    const user = userEvent.setup();
    renderAccount({ initial: { ...KATE, familyName: '' } });
    expect(proceed()).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(field('Family name'));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent('Add your family name too.');
    expect(field('Family name')).toHaveAttribute('aria-invalid', 'true');
    await user.type(field('Family name'), 'Donovan');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(proceed()).toBeEnabled();
  });

  it('says the two too long together at once, and a given name with no letter once left', async () => {
    const user = userEvent.setup();
    renderAccount({ initial: { ...KATE, givenName: '' } });
    await user.type(field('Given name'), 'K'.repeat(45));
    // Core's rule (`nameFieldLines`): the length line stands under the family name and is said at
    // once, so a prefilled name no field was left still says why Continue is off.
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your two names together can be up to 50 characters.',
    );
    expect(field('Family name')).toHaveAttribute('aria-invalid', 'true');
    expect(proceed()).toBeDisabled();
    await user.clear(field('Given name'));
    await user.type(field('Given name'), '--');
    expect(screen.queryByRole('alert')).toBeNull();
    await user.tab();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your given name needs at least one letter.',
    );
    expect(proceed()).toBeDisabled();
  });

  it('says a prefilled name that is too long without any field left', () => {
    renderAccount({ initial: { ...KATE, givenName: 'K'.repeat(30), familyName: 'D'.repeat(30) } });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Your two names together can be up to 50 characters.',
    );
    expect(proceed()).toBeDisabled();
  });

  it('signs out from the foot', async () => {
    const user = userEvent.setup();
    const { onSignOut } = renderAccount();
    const [first] = screen.getAllByRole('button', { name: 'Sign out' });
    if (!first) throw new Error('No sign out');
    await user.click(first);
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(screen.getByText('kate.donovan@gmail.com')).toBeInTheDocument();
  });
});
