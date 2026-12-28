import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { FAILED_READ } from '@/components/admin/reads/readFailureFixtures';
import { stubJsdomAnimations } from '../jsdomStubs';
import { LotCard } from './LotCard';
import { BODY_ID, OFFICIAL_LOT, OSM_LOT } from './lotCardFixtures';
import {
  capacityOf,
  draftOf,
  draftToSave,
  LOT_NAME_MAX,
  LOT_WORDS,
  leftLine,
  lotTitle,
  nameTooLongWords,
  removedLine,
  sameAsStored,
  takesWords,
} from './lotCardModel';

/**
 * A lot's card (boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot*, *| Lots | States*): the edit
 * with every field and the bodies it serves, the removal with what it takes and why, and the card a
 * viewer who can't edit reads.
 */

beforeAll(stubJsdomAnimations);

const NOW = Date.UTC(2026, 10, 12, 12);

const card = (props: Partial<Parameters<typeof LotCard>[0]> = {}) =>
  render(
    <LotCard
      lot={OSM_LOT}
      bodyId={BODY_ID}
      now={NOW}
      timeZone="America/New_York"
      onBack={vi.fn()}
      onSave={vi.fn(async () => true)}
      onRemove={vi.fn(async () => true)}
      {...props}
    />,
  );

describe('the lot card’s model', () => {
  it('names a lot by its own name, else by what it serves', () => {
    expect(lotTitle(OFFICIAL_LOT)).toBe('Mascoma boat launch lot');
    expect(lotTitle(OSM_LOT)).toBe('At Mascoma Lake Boat Launch and Shakoma Beach');
    expect(lotTitle({ ...OSM_LOT, putIns: [] })).toBe('A lot for Mascoma Lake');
    expect(lotTitle({ ...OSM_LOT, putIns: [], bodies: [] })).toBe('Unnamed lot');
  });

  it('reads capacity as a whole number of cars, blank as none', () => {
    expect(capacityOf('')).toBeNull();
    expect(capacityOf(' 12 ')).toBe(12);
    expect(capacityOf('twelve')).toBeUndefined();
    expect(capacityOf('-3')).toBeUndefined();
  });

  it('says a name past the cap with both lengths', () => {
    expect(nameTooLongWords('x'.repeat(LOT_NAME_MAX))).toBeNull();
    expect(nameTooLongWords('x'.repeat(LOT_NAME_MAX + 4))).toBe(
      `A lot’s name holds ${LOT_NAME_MAX} characters. This one is ${LOT_NAME_MAX + 4}.`,
    );
  });

  it('sends the draft as every field, and rests when nothing changed', () => {
    const d = draftOf(OSM_LOT);
    expect(sameAsStored(d, OSM_LOT)).toBe(true);
    expect(draftToSave({ ...d, name: '  North lot ', amenities: ['trail', 'toilets'] })).toEqual({
      name: 'North lot',
      amenities: ['toilets', 'trail'],
      capacity: 12,
      fee: false,
      waterBodyIds: [BODY_ID],
    });
    expect(draftToSave({ ...d, capacity: 'many' })).toBeNull();
    expect(sameAsStored({ ...d, capacity: 'many' }, OSM_LOT)).toBe(false);
    expect(sameAsStored({ ...d, fee: null }, OSM_LOT)).toBe(false);
  });

  it('says what each put-in loses, naming another body', () => {
    const [launch, beach] = OSM_LOT.putIns as [
      (typeof OSM_LOT.putIns)[number],
      (typeof OSM_LOT.putIns)[number],
    ];
    expect(leftLine(launch, BODY_ID)).toBe('Its 32 m walk goes with the lot');
    expect(leftLine(beach, BODY_ID)).toBe('Its walk of at least 82 m goes with the lot');
    expect(leftLine({ ...launch, walkMeters: null }, BODY_ID)).toBe('It had no walk measured');
    expect(leftLine(OFFICIAL_LOT.putIns[2] as typeof launch, BODY_ID)).toBe(
      'On Crystal Lake · its 140 m walk goes with the lot',
    );
  });

  it('warns of every body it leaves', () => {
    expect(takesWords(OSM_LOT).title).toBe('It comes off the map everywhere');
    expect(takesWords(OFFICIAL_LOT)).toEqual({
      title: 'It comes off the map on all 3 bodies it serves',
      line: 'Mascoma Lake, Crystal Lake and Mascoma River. To stop it serving one of them only, edit the lot and take that body out.',
    });
    expect(removedLine(0)).toBe('No put-in walked from it');
    expect(removedLine(1)).toBe('1 put-in now has no lot');
    expect(removedLine(2)).toBe('2 put-ins now have no lot');
    expect(LOT_WORDS.moved('Matt Lindqvist')).toBe('Matt changed this lot a moment ago.');
    expect(LOT_WORDS.moved(null)).toBe('Someone changed this lot a moment ago.');
    // An import's change names no one.
    expect(LOT_WORDS.moved(null, true)).toBe('An automatic update changed this lot a moment ago.');
  });
});

describe('LotCard', () => {
  it('opens on the edit: the lot by what it serves, every field, the put-ins, Save resting', () => {
    card();
    const c = screen.getByRole('region', { name: 'Back to access' });
    expect(within(c).getByText('Edit a lot')).toBeTruthy();
    expect(within(c).getByText('At Mascoma Lake Boat Launch and Shakoma Beach')).toBeTruthy();
    expect(within(c).getByText(LOT_WORDS.unnamed)).toBeTruthy();
    expect(within(c).getByText(LOT_WORDS.becomesOfficial)).toBeTruthy();
    expect(c.querySelectorAll('[data-slot="lot-put-in"]')).toHaveLength(2);
    expect(within(c).getByRole('button', { name: 'Toilets' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(within(c).getByRole('button', { name: /Save/ }).hasAttribute('disabled')).toBe(true);
    // One body served: it can't be taken out here (Remove lot is how).
    expect(within(c).queryByRole('button', { name: /Stop serving/ })).toBeNull();
  });

  it('saves every field, built on the lot as read', async () => {
    const onSave = vi.fn(async () => true);
    card({ onSave });
    const c = screen.getByRole('region', { name: 'Back to access' });
    await userEvent.type(within(c).getByRole('textbox', { name: 'Name' }), 'North lot');
    await userEvent.click(within(c).getByRole('button', { name: 'Trail' }));
    await userEvent.click(within(c).getByRole('button', { name: 'Toilets' }));
    const capacity = within(c).getByRole('textbox', { name: 'Capacity in cars' });
    await userEvent.clear(capacity);
    await userEvent.type(capacity, '20');
    await userEvent.click(within(c).getByRole('button', { name: 'Paid' }));
    await userEvent.click(within(c).getByRole('button', { name: /Save/ }));
    expect(onSave).toHaveBeenCalledWith(
      { name: 'North lot', amenities: ['trail'], capacity: 20, fee: true, waterBodyIds: [BODY_ID] },
      OSM_LOT.expected,
    );
  });

  it('offers Plowed in winter first, as the board draws it, and sends it', async () => {
    const onSave = vi.fn(async () => true);
    card({ onSave });
    const c = screen.getByRole('region', { name: 'Back to access' });
    const chips = within(within(c).getByRole('group', { name: 'Amenities' })).getAllByRole(
      'button',
    );
    expect(chips.map((b) => b.textContent)).toEqual([
      'Plowed in winter',
      'Toilets',
      'Trail',
      'Boat ramp',
    ]);
    await userEvent.click(within(c).getByRole('button', { name: 'Plowed in winter' }));
    await userEvent.click(within(c).getByRole('button', { name: /Save/ }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ amenities: ['plowed_in_winter', 'toilets'] }),
      OSM_LOT.expected,
    );
  });

  it('saves on Enter from a field', async () => {
    const onSave = vi.fn(async () => true);
    card({ onSave });
    const name = screen.getByRole('textbox', { name: 'Name' });
    await userEvent.type(name, 'North lot{Enter}');
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('holds Save and says why for a bad capacity or a name past the cap', async () => {
    card();
    const c = screen.getByRole('region', { name: 'Back to access' });
    const capacity = within(c).getByRole('textbox', { name: 'Capacity in cars' });
    await userEvent.clear(capacity);
    await userEvent.type(capacity, 'lots');
    expect(within(c).getByText(LOT_WORDS.capacity)).toBeTruthy();
    expect(within(c).getByRole('button', { name: /Save/ }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(c).getByRole('textbox', { name: 'Name' }), {
      target: { value: 'x'.repeat(LOT_NAME_MAX + 1) },
    });
    expect(c.querySelector('[data-slot="lot-name-long"]')?.textContent).toContain(
      `This one is ${LOT_NAME_MAX + 1}.`,
    );
  });

  it('takes one body out of an official lot serving three, and says the lot stays', async () => {
    const onSave = vi.fn(async () => true);
    card({ lot: OFFICIAL_LOT, onSave });
    const c = screen.getByRole('region', { name: 'Back to access' });
    expect(within(c).getByText(LOT_WORDS.manyServed)).toBeTruthy();
    expect(within(c).getByText(LOT_WORDS.official)).toBeTruthy();
    expect(within(c).getByText(/Set by Teagan Moss/)).toBeTruthy();
    // A put-in on another body says which.
    expect(within(c).getByText('On Crystal Lake')).toBeTruthy();
    await userEvent.click(within(c).getByRole('button', { name: 'Stop serving Crystal Lake' }));
    await userEvent.click(within(c).getByRole('button', { name: /Save/ }));
    const [fields] = onSave.mock.calls[0] as unknown as [{ waterBodyIds: string[] }];
    expect(fields.waterBodyIds).toHaveLength(2);
    expect(fields.waterBodyIds).not.toContain(OFFICIAL_LOT.bodies[1]?.id);
  });

  it('turns to the removal: what it takes, the alerts that leave, and a required reason', async () => {
    const onRemove = vi.fn(async () => true);
    card({ lot: OFFICIAL_LOT, onRemove });
    const c = screen.getByRole('region', { name: 'Back to access' });
    await userEvent.click(within(c).getByRole('button', { name: 'Remove lot' }));
    expect(within(c).getByText('Remove a lot')).toBeTruthy();
    expect(within(c).getByText('It comes off the map on all 3 bodies it serves')).toBeTruthy();
    expect(within(c).getByText('Not plowed')).toBeTruthy();
    expect(c.querySelector('[data-slot="lot-alert"]')?.textContent).toContain('Kate Donovan · ');
    expect(within(c).getByText(LOT_WORDS.keepsSaved)).toBeTruthy();
    const confirm = within(c).getByRole('button', { name: /Remove lot/ });
    expect(confirm.hasAttribute('disabled')).toBe(true);
    await userEvent.type(within(c).getByRole('textbox'), 'Gated since September');
    await userEvent.click(within(c).getByRole('button', { name: /Remove lot/ }));
    expect(onRemove).toHaveBeenCalledWith('Gated since September', OFFICIAL_LOT.expected);
  });

  it('says when the lot serves more bodies, or has more alerts, than it lists', async () => {
    const { unmount } = card({ lot: { ...OSM_LOT, bodiesCapped: true } });
    // One body served: the line stands alone; several, it leads the take-out note.
    expect(
      within(screen.getByRole('region', { name: 'Back to access' })).getByText(
        LOT_WORDS.moreServed,
      ),
    ).toBeTruthy();
    unmount();
    card({ lot: { ...OFFICIAL_LOT, bodiesCapped: true, alertsCapped: true, alerts: [] } });
    const c = screen.getByRole('region', { name: 'Back to access' });
    expect(within(c).getByText(`${LOT_WORDS.moreServed} ${LOT_WORDS.manyServed}`)).toBeTruthy();
    // The removal lists the alerts it read, and says more exist even when it read none live.
    await userEvent.click(within(c).getByRole('button', { name: 'Remove lot' }));
    const alerts = c.querySelector<HTMLElement>('[data-slot="lot-alerts"]');
    expect(alerts).not.toBeNull();
    expect(within(alerts as HTMLElement).getByText(LOT_WORDS.more)).toBeTruthy();
  });

  it('removes on ⌘⏎, and Cancel goes back to the edit', async () => {
    const onRemove = vi.fn(async () => true);
    card({ onRemove });
    const c = screen.getByRole('region', { name: 'Back to access' });
    await userEvent.click(within(c).getByRole('button', { name: 'Remove lot' }));
    const reason = within(c).getByRole('textbox');
    await userEvent.type(reason, 'Posted no parking');
    fireEvent.keyDown(reason, { key: 'Enter', metaKey: true });
    expect(onRemove).toHaveBeenCalledTimes(1);
    await userEvent.click(within(c).getByRole('button', { name: 'Cancel' }));
    expect(within(c).getByText('Edit a lot')).toBeTruthy();
  });

  it('says where the lot is, and hands it to Move only with no other change waiting', async () => {
    const onMove = vi.fn();
    card({ onMove });
    const c = screen.getByRole('region', { name: 'Back to access' });
    expect(within(c).getByText('43.63073, -72.15730')).toBeTruthy();
    const name = within(c).getByRole('textbox', { name: 'Name' });
    const move = within(c).getByRole('button', { name: 'Move' });
    await userEvent.type(name, 'N');
    expect(move.hasAttribute('disabled')).toBe(true);
    expect(within(c).getByText(LOT_WORDS.moveFirst)).toBeTruthy();
    await userEvent.clear(name);
    expect(within(c).queryByText(LOT_WORDS.moveFirst)).toBeNull();
    await userEvent.click(move);
    expect(onMove).toHaveBeenCalledWith(OSM_LOT);
  });

  it('is read-only for a viewer who can’t edit access: no Save, no Remove lot, Close', async () => {
    const onBack = vi.fn();
    card({ lot: OFFICIAL_LOT, onSave: undefined, onRemove: undefined, onBack });
    const c = screen.getByRole('region', { name: 'Back to access' });
    expect(within(c).getByText('A lot')).toBeTruthy();
    expect(within(c).queryByRole('button', { name: /Save/ })).toBeNull();
    expect(within(c).queryByRole('button', { name: 'Remove lot' })).toBeNull();
    expect(within(c).queryByRole('button', { name: 'Move' })).toBeNull();
    expect(within(c).getByText('43.63073, -72.15730')).toBeTruthy();
    expect(within(c).getByText('Toilets')).toBeTruthy();
    expect(within(c).getByText('12 cars')).toBeTruthy();
    expect(within(c).getByText('Free')).toBeTruthy();
    await userEvent.click(within(c).getByRole('button', { name: 'Close' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('says a lot that is gone, hidden, loading or unread', () => {
    const { rerender } = card({ lot: null });
    expect(screen.getByText(LOT_WORDS.gone)).toBeTruthy();
    rerender(
      <LotCard
        lot={{ ...OSM_LOT, status: 'hidden' }}
        bodyId={BODY_ID}
        now={NOW}
        onBack={vi.fn()}
      />,
    );
    expect(screen.getByText(LOT_WORDS.hidden)).toBeTruthy();
    rerender(<LotCard lot={FAILED_READ} bodyId={BODY_ID} now={NOW} onBack={vi.fn()} />);
    expect(screen.getByText(LOT_WORDS.failed)).toBeTruthy();
    rerender(<LotCard lot={undefined} bodyId={BODY_ID} now={NOW} onBack={vi.fn()} />);
    expect(screen.queryByText(LOT_WORDS.failed)).toBeNull();
  });

  it('keeps a stored name past the cap through an edit around it', async () => {
    const long = 'x'.repeat(LOT_NAME_MAX + 4);
    const onSave = vi.fn(async () => true);
    card({
      lot: { ...OSM_LOT, name: long, expected: { ...OSM_LOT.expected, name: long } },
      onSave,
    });
    const c = screen.getByRole('region', { name: 'Back to access' });
    expect(c.querySelector('[data-slot="lot-name-long"]')).toBeNull();
    await userEvent.click(within(c).getByRole('button', { name: 'Trail' }));
    await userEvent.click(within(c).getByRole('button', { name: /Save/ }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ name: long }), expect.anything());
  });

  it('reloads its fields when the lot as stored moves', async () => {
    const { rerender } = card();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Mine');
    const moved = { ...OSM_LOT, name: 'Theirs', expected: { ...OSM_LOT.expected, name: 'Theirs' } };
    rerender(<LotCard lot={moved} bodyId={BODY_ID} now={NOW} onBack={vi.fn()} onSave={vi.fn()} />);
    expect((screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe(
      'Theirs',
    );
  });
});
