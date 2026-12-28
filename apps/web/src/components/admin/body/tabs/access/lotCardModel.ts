import { ACCESS_REASON_LABELS, type AccessReason, MAX_PLACE_NAME_CHARS } from '@skating/core';
import { listWords } from '@/lib/words';

/**
 * **A lot's card, as data** (boards *5.4.4 Access | Edit a Lot*, *| Remove a Lot*, *| Lots | States*):
 * what `accessPoints.lotCard` answers, the draft an edit holds, and the words the card says. Pure.
 * Nothing here says a lot, a walk or the ice is safe (D3): a lot is a place to park, a walk a
 * distance.
 */

/** A person as the card names them; `null` for an erased account. */
export type LotPerson = { displayName: string } | null;

/** The state an edit or a removal is built on: the server's compare-and-set. */
export type LotExpected = {
  name: string | null;
  amenities: string[];
  capacity: number | null;
  fee: boolean | null;
  waterBodyIds: string[];
  /** Where the lot stood when the card was read: a save built on another spot is refused. */
  coord?: { lat: number; lng: number };
  /** When the card was read (the lot's newest audit row): an import's change since names no one. */
  asOf?: number | null;
};

/** `accessPoints.lotCard`'s answer (a lot that exists). */
export type LotCardData = {
  id: string;
  name: string | null;
  source: 'osm' | 'official';
  status: 'visible' | 'hidden';
  coord: { lat: number; lng: number };
  amenities: string[];
  capacity: number | null;
  fee: boolean | null;
  edited: { at: number; by: LotPerson } | null;
  bodies: { id: string; name: string | null; inferred: boolean }[];
  /** The lot serves more bodies than the card read. */
  bodiesCapped: boolean;
  putIns: {
    id: string;
    name: string | null;
    waterBodyId: string;
    bodyName: string | null;
    walkMeters: number | null;
    atLeast: boolean;
  }[];
  putInsCapped: boolean;
  alerts: {
    id: string;
    reason: string;
    note: string | null;
    createdAt: number;
    official: boolean;
    author: LotPerson;
  }[];
  /** More live alerts may be on the lot than the card read. */
  alertsCapped: boolean;
  expected: LotExpected;
};

/** What an edit sends: every field, and every body it serves. */
export type LotDraft = {
  name: string;
  amenities: string[];
  /** As typed: blank is none. */
  capacity: string;
  fee: boolean | null;
  waterBodyIds: string[];
};

/** The amenities a lot records (the server's `ACCESS_AMENITIES`), in the card's words. */
export const LOT_AMENITIES = [
  // The lot kept plowed, never the ice: the card says it beside the lot's other facts.
  { key: 'plowed_in_winter', label: 'Plowed in winter' },
  { key: 'toilets', label: 'Toilets' },
  { key: 'trail', label: 'Trail' },
  { key: 'boat_ramp', label: 'Boat ramp' },
] as const;

/** An amenity a lot records, as the server's validator takes it. */
export type LotAmenity = (typeof LOT_AMENITIES)[number]['key'];

/** The longest name a lot holds: the server's own cap for a lot's name. */
export const LOT_NAME_MAX = MAX_PLACE_NAME_CHARS;

export const LOT_WORDS = {
  edit: 'Edit a lot',
  remove: 'Remove a lot',
  read: 'A lot',
  back: 'Back to access',
  unnamed: 'A lot with no name of its own, so it’s shown by what it serves',
  namePlaceholder: 'Name it, or leave it shown by what it serves',
  manyServed:
    'Taking a body out stops the lot serving that body only, and the put-ins on that body lose this lot and their walk from it. The lot stays.',
  move: 'Move',
  moveFirst: 'Save your other changes before you move it, or put them back.',
  addBody: 'Adding a body to a lot comes with the body picker.',
  moreServed: 'It serves more bodies than fit here.',
  more: 'More exist',
  official: 'This lot is official. An import leaves its details alone.',
  becomesOfficial: 'Saving makes this lot official: an import then leaves its details alone.',
  takesOne: 'It comes off the map everywhere',
  takesOneWhy:
    'The lot is hidden, not deleted, so an import can’t bring it back. Restoring it puts back every link below.',
  reasonLabel: 'Reason · kept in the audit log',
  reasonPlaceholder: 'Why it’s coming off',
  keepsSaved: 'A skater who saved one of these put-ins keeps it, shown with no lot.',
  leaves: 'Leaves the map',
  gone: 'That lot no longer exists.',
  hidden: 'This lot was removed from the map. Undo or History puts it back.',
  failed: 'This lot couldn’t be read.',
  saved: 'Saved the lot',
  nowOfficial: 'It’s official now',
  removed: 'Removed the lot',
  moved: (by: string | null, machine = false) =>
    machine
      ? 'An automatic update changed this lot a moment ago.'
      : `${by === null ? 'Someone' : (by.trim().split(/\s+/)[0] ?? by)} changed this lot a moment ago.`,
  movedLine: 'It’s reloaded here. Make the change again if it still applies.',
  capacity: 'Capacity is a whole number of cars.',
  what: 'The lot',
};

/** The name too long, as the field says it while it's typed; `null` within the cap. */
export function nameTooLongWords(name: string): string | null {
  const n = name.trim().length;
  return n > LOT_NAME_MAX
    ? `A lot’s name holds ${LOT_NAME_MAX.toLocaleString('en-US')} characters. This one is ${n.toLocaleString('en-US')}.`
    : null;
}

/** A lot by its own name, or by what it serves ("At Boat Launch and Shakoma Beach"). */
export function lotTitle(lot: Pick<LotCardData, 'name' | 'putIns' | 'bodies'>): string {
  if (lot.name !== null && lot.name.trim() !== '') return lot.name;
  const putIns = lot.putIns.flatMap((p) => (p.name === null ? [] : [p.name]));
  if (putIns.length > 0) return `At ${listWords(putIns)}`;
  const body = lot.bodies.find((b) => b.name !== null)?.name;
  return body == null ? 'Unnamed lot' : `A lot for ${body}`;
}

/** The source's tag: what the lot's details come from. */
export const sourceTag = (source: LotCardData['source']) =>
  source === 'official' ? 'Official' : 'OSM';

/** The card's draft, from the lot as stored. */
export function draftOf(lot: Pick<LotCardData, 'expected'>): LotDraft {
  const e = lot.expected;
  return {
    name: e.name ?? '',
    amenities: [...e.amenities],
    capacity: e.capacity === null ? '' : String(e.capacity),
    fee: e.fee,
    waterBodyIds: [...e.waterBodyIds],
  };
}

/** Capacity as typed: `null` blank, a whole number of cars, `undefined` for anything else. */
export function capacityOf(typed: string): number | null | undefined {
  const t = typed.trim();
  if (t === '') return null;
  return /^\d{1,5}$/.test(t) ? Number(t) : undefined;
}

/**
 * The draft as the server's fields; `null` when the capacity can't be sent. The name's length is
 * the card's to hold (only a name the edit introduces is held to the cap, as the server holds it).
 */
export function draftToSave(draft: LotDraft): LotExpected | null {
  const capacity = capacityOf(draft.capacity);
  if (capacity === undefined) return null;
  const name = draft.name.trim();
  return {
    name: name === '' ? null : name,
    amenities: [...draft.amenities].sort(),
    capacity,
    fee: draft.fee,
    waterBodyIds: [...draft.waterBodyIds].sort(),
  };
}

const sortedKey = (xs: readonly string[]) => [...xs].sort().join('\u0001');

/** Whether the draft says what the lot already holds: Save rests. */
export function sameAsStored(draft: LotDraft, lot: Pick<LotCardData, 'expected'>): boolean {
  const save = draftToSave(draft);
  if (save === null) return false;
  const e = lot.expected;
  return (
    save.name === e.name &&
    save.capacity === e.capacity &&
    save.fee === e.fee &&
    sortedKey(save.amenities) === sortedKey(e.amenities) &&
    sortedKey(save.waterBodyIds) === sortedKey(e.waterBodyIds)
  );
}

const meters = (m: number) => `${m.toLocaleString('en-US')} m`;

/** A put-in's line on the removal: its walk goes with the lot (and on which body, when another). */
export function leftLine(p: LotCardData['putIns'][number], bodyId: string): string {
  const walk =
    p.walkMeters === null
      ? 'It had no walk measured'
      : `${p.atLeast ? 'Its walk of at least' : 'Its'} ${meters(p.walkMeters)}${p.atLeast ? '' : ' walk'} goes with the lot`;
  if (p.waterBodyId === bodyId || p.bodyName === null) return walk;
  return `On ${p.bodyName} · ${walk.charAt(0).toLowerCase()}${walk.slice(1)}`;
}

/** The removal's warning: everywhere, or on every body it serves, named. */
export function takesWords(lot: Pick<LotCardData, 'bodies'>): { title: string; line: string } {
  if (lot.bodies.length <= 1) return { title: LOT_WORDS.takesOne, line: LOT_WORDS.takesOneWhy };
  const names = lot.bodies.map((b) => b.name ?? 'an unnamed body');
  return {
    title: `It comes off the map on all ${lot.bodies.length} bodies it serves`,
    line: `${listWords(names)}. To stop it serving one of them only, edit the lot and take that body out.`,
  };
}

/** An alert's label, in core's words. */
export const alertLabel = (reason: string) =>
  ACCESS_REASON_LABELS[reason as AccessReason] ?? reason;

/** "2 put-ins now have no lot", for the removal's receipt. */
export function removedLine(putIns: number): string {
  if (putIns === 0) return 'No put-in walked from it';
  return putIns === 1 ? '1 put-in now has no lot' : `${putIns} put-ins now have no lot`;
}
