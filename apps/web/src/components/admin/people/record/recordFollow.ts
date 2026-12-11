import type { PeopleSearch } from '../list/peopleSearch';
import type { RecordTab, Target } from './recordModel';
import { KIND_ORDER, type RecordKind } from './recordWords';

/**
 * **Back to the sheet** (board 8.10): a console link the record sheet follows opens in place and
 * closes the sheet, and Back returns to the person with the sheet open on the same item. The sitting
 * — the list, its filter, the item — is written into the person's address as one param
 * (`?record=standing.all.report.<id>`) just before the link is followed (a replace, so Back lands on
 * it), and read when the person's page opens. Closing the sheet drops it again.
 */
export type RecordSitting = { tab: RecordTab; kind: RecordKind | null; selected: Target | null };

/** The person route's own search: the sitting a followed link left, when well formed. */
export type PersonSearch = PeopleSearch & { record?: string };

const TABS: readonly RecordTab[] = ['standing', 'deleted', 'reversed'];
const ID = /^[A-Za-z0-9_]{1,64}$/;
const MAX = 128;

/** `standing.all.report.<id>` — a tab, a kind or `all`, then the item's kind and id, or `none`. */
export function encodeSitting(s: RecordSitting): string {
  const item = s.selected === null ? 'none' : `${s.selected.targetType}.${s.selected.targetId}`;
  return `${s.tab}.${s.kind ?? 'all'}.${item}`;
}

const isKind = (k: string | undefined): k is RecordKind =>
  k !== undefined && (KIND_ORDER as readonly string[]).includes(k);

/** The sitting a `?record=` names, or `null` for anything malformed — never a throw. */
export function decodeSitting(raw: unknown): RecordSitting | null {
  if (typeof raw !== 'string' || raw.length > MAX) return null;
  const [tab, kind, type, id, ...rest] = raw.split('.');
  if (rest.length > 0 || !TABS.includes(tab as RecordTab)) return null;
  if (kind !== 'all' && !isKind(kind)) return null;
  const sitting = { tab: tab as RecordTab, kind: isKind(kind) ? kind : null };
  if (type === 'none' && id === undefined) return { ...sitting, selected: null };
  if (!isKind(type) || id === undefined || !ID.test(id)) return null;
  return { ...sitting, selected: { targetType: type, targetId: id } };
}

/** The person route's `validateSearch`: keeps a well-formed sitting, drops anything else. */
export function validatePersonSearch(raw: Record<string, unknown>): { record?: string } {
  return decodeSitting(raw.record) === null ? {} : { record: raw.record as string };
}

/** The person's own path with its search: where a followed link's own way back returns. */
export function personPath(userId: string, search: PersonSearch): string {
  const params = new URLSearchParams();
  if (search.lane !== undefined) params.set('lane', search.lane);
  if (search.q !== undefined) params.set('q', search.q);
  if (search.record !== undefined) params.set('record', search.record);
  const query = params.toString();
  const path = `/admin/people/${encodeURIComponent(userId)}`;
  return query === '' ? path : `${path}?${query}`;
}
