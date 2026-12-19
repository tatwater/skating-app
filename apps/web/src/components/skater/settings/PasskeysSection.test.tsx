import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  PASSKEY_LIMIT,
  type PasskeyRow,
  PasskeysSection,
  type PasskeysSectionProps,
} from './PasskeysSection';

const DAY = Date.UTC(2026, 9, 14, 15, 0);
const rows: PasskeyRow[] = [
  { id: 'pk_1', name: 'iCloud Keychain', createdAt: DAY, lastUsedAt: Date.UTC(2026, 11, 2, 3, 0) },
  { id: 'pk_2', name: null, createdAt: DAY, lastUsedAt: null },
];

const listOf = () =>
  document.querySelector<HTMLElement>('dl[aria-label="Passkeys"]') as HTMLElement;

function renderBlock(over: Partial<PasskeysSectionProps> = {}) {
  const props: PasskeysSectionProps = {
    passkeys: rows,
    supported: true,
    busy: null,
    onAdd: vi.fn(),
    onRename: vi.fn(async () => true),
    onRemove: vi.fn(async () => true),
    timeZone: 'America/Chicago',
    ...over,
  };
  render(<PasskeysSection {...props} />);
  return props;
}

describe('PasskeysSection', () => {
  it('lists each passkey with when it was added and last used, in the viewer’s zone', () => {
    renderBlock();
    const list = listOf();
    expect(within(list).getByText('iCloud Keychain')).toBeInTheDocument();
    expect(within(list).getAllByText('Added 14 Oct 2026')).toHaveLength(2);
    // 03:00 UTC on 2 Dec is the evening of 1 Dec in Chicago.
    expect(within(list).getByText('Last used 1 Dec 2026')).toBeInTheDocument();
    // A passkey Clerk couldn't name, and one never used.
    expect(within(list).getByText('Passkey')).toBeInTheDocument();
    expect(within(list).getByText('Not used yet')).toBeInTheDocument();
  });

  it('labels its row buttons in fixed words, naming the passkey only by description', () => {
    renderBlock();
    for (const button of screen.getAllByRole('button')) {
      expect(button.getAttribute('aria-label') ?? '').not.toMatch(/iCloud|Keychain/);
    }
    expect(screen.getByText(/Gli never sees your fingerprint or face/)).toBeInTheDocument();
  });

  it('adds one', () => {
    const props = renderBlock();
    fireEvent.click(screen.getByRole('button', { name: 'Add a passkey' }));
    expect(props.onAdd).toHaveBeenCalled();
  });

  it('renames one in place, with Enter, and closes once saved', async () => {
    const props = renderBlock();
    fireEvent.click(
      screen.getByRole('button', { name: 'Rename passkey', description: 'iCloud Keychain' }),
    );
    const input = screen.getByRole('textbox', { name: 'Passkey name' });
    expect(input).toHaveValue('iCloud Keychain');
    fireEvent.change(input, { target: { value: '  Kate’s phone ' } });
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
    expect(props.onRename).toHaveBeenCalledWith('pk_1', 'Kate’s phone');
    expect(screen.queryByRole('textbox', { name: 'Passkey name' })).toBeNull();
  });

  it('keeps the field open when the rename didn’t save, and won’t save an empty name', async () => {
    const props = renderBlock({ onRename: vi.fn(async () => false) });
    fireEvent.click(screen.getByRole('button', { name: 'Rename passkey', description: 'Passkey' }));
    const input = screen.getByRole('textbox', { name: 'Passkey name' });
    expect(input).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await act(async () => fireEvent.keyDown(input, { key: 'Enter' }));
    expect(props.onRename).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Laptop' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    expect(props.onRename).toHaveBeenCalledWith('pk_2', 'Laptop');
    expect(screen.getByRole('textbox', { name: 'Passkey name' })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Passkey name' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rename passkey', description: 'Passkey' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Passkey name' })).toBeNull();
  });

  it('removes one behind a confirm that says the code still works', async () => {
    const props = renderBlock();
    fireEvent.click(
      screen.getByRole('button', { name: 'Remove passkey', description: 'iCloud Keychain' }),
    );
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(
      'You won’t be able to sign in with iCloud Keychain anymore. You can still sign in with a code sent to your email.',
    );
    await act(async () =>
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove passkey' })),
    );
    expect(props.onRemove).toHaveBeenCalledWith('pk_1');
  });

  it('holds every button while one is working', () => {
    renderBlock({ busy: { kind: 'adding' } });
    expect(screen.getByRole('button', { name: /Add a passkey/ })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(
      screen.getByRole('button', { name: 'Rename passkey', description: 'iCloud Keychain' }),
    ).toBeDisabled();
  });

  it('stops offering more at the limit, and says why', () => {
    const many = Array.from({ length: PASSKEY_LIMIT }, (_, i) => ({
      id: `pk_${i}`,
      name: `Key ${i}`,
      createdAt: DAY,
      lastUsedAt: null,
    }));
    renderBlock({ passkeys: many });
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).toBeNull();
    expect(screen.getByText(/the most an account can hold/)).toBeInTheDocument();
  });

  it('says a browser can’t make one, and still lists what the account has', () => {
    renderBlock({ supported: false });
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).toBeNull();
    expect(screen.getByText('This browser can’t make passkeys.')).toBeInTheDocument();
    expect(screen.getByText('iCloud Keychain')).toBeInTheDocument();
  });

  it('draws no list for an account with none', () => {
    renderBlock({ passkeys: [] });
    expect(listOf()).toBeNull();
    expect(screen.getByRole('button', { name: 'Add a passkey' })).toBeInTheDocument();
  });
});
