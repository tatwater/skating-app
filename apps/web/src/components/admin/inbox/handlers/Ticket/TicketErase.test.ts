import { describe, expect, it } from 'vitest';
import { type EraseScope, eraseNeeds } from './TicketErase';

const scope = (over: Partial<EraseScope> = {}): EraseScope => ({
  pressed: { open: false, heldAppeal: false },
  others: null,
  othersNotOffered: false,
  ...over,
});
const others = (open: number, heldAppeals: number, capped = false) => ({
  count: 3,
  capped,
  open,
  heldAppeals,
});

describe('which confirmations an Erase needs', () => {
  it('asks nothing of a resolved conversation that no clear is keeping', () => {
    expect(eraseNeeds(scope(), false)).toEqual({ open: false, held: false, many: false });
  });

  it('asks of the one pressed for its own conditions, address or not', () => {
    const pressed = { open: true, heldAppeal: true };
    expect(eraseNeeds(scope({ pressed }), false)).toEqual({ open: true, held: true, many: false });
    expect(eraseNeeds(scope({ pressed, others: others(0, 0) }), true)).toEqual({
      open: true,
      held: true,
      many: true,
    });
  });

  it('asks of the others only once they are added', () => {
    const withOthers = scope({ others: others(1, 2) });
    expect(eraseNeeds(withOthers, false)).toEqual({ open: false, held: false, many: false });
    expect(eraseNeeds(withOthers, true)).toEqual({ open: true, held: true, many: true });
    expect(eraseNeeds(scope({ others: others(1, 0) }), true)).toMatchObject({
      open: true,
      held: false,
    });
    expect(eraseNeeds(scope({ others: others(0, 1) }), true)).toMatchObject({
      open: false,
      held: true,
    });
  });

  it('asks both outright past what one read checks', () => {
    expect(eraseNeeds(scope({ others: others(0, 0, true) }), true)).toEqual({
      open: true,
      held: true,
      many: true,
    });
  });
});
