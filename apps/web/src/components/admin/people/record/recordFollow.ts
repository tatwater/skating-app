import { PERSON_HISTORY_GROUPS } from '@skating/core';
import { type HistoryFilterSearch, validateHistorySearch } from '../../history/historyFilter';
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

/** One of History's filter params, as the person's History keeps it (a range needs both its days). */
const historyParam =
  (key: keyof HistoryFilterSearch) =>
  (_value: unknown, all: Record<string, unknown>): string | undefined =>
    validateHistorySearch(all, PERSON_HISTORY_GROUPS)[key];

/**
 * The person route's own params, each with its check — the value kept, or `undefined` to drop it;
 * a check sees the whole search too, for a param that only holds beside another. Another of the
 * page's params is one entry here: `validatePersonSearch` keeps it, `personPath` carries it, and
 * {@link PersonSearch} types it, with nothing else to change.
 */
const OWN_PARAMS = {
  /** The record sheet's sitting a followed link left (8.10). */
  record: (raw: unknown): string | undefined =>
    decodeSitting(raw) === null ? undefined : (raw as string),
  // History's filter (board *5.4 Body | History | Filters*, its person half), so a followed link's
  // way back and Back return to the filtered History as well as to the sheet.
  hwhat: historyParam('hwhat'),
  hwhen: historyParam('hwhen'),
  hfrom: historyParam('hfrom'),
  hto: historyParam('hto'),
  hwho: historyParam('hwho'),
} satisfies Record<string, (raw: unknown, all: Record<string, unknown>) => string | undefined>;

type OwnParam = keyof typeof OWN_PARAMS;
/** The person route's own search, as `validatePersonSearch` keeps it. */
export type PersonOwnSearch = { [K in OwnParam]?: NonNullable<ReturnType<(typeof OWN_PARAMS)[K]>> };
/** Everything the person's address holds: the People list's lane and search, then its own. */
export type PersonSearch = PeopleSearch & PersonOwnSearch;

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

/** The person route's `validateSearch`: keeps each of its own params well formed, drops the rest. */
export function validatePersonSearch(raw: Record<string, unknown>): PersonOwnSearch {
  const out: Record<string, string> = {};
  for (const key of Object.keys(OWN_PARAMS) as OwnParam[]) {
    const kept = OWN_PARAMS[key](raw[key], raw);
    if (kept !== undefined) out[key] = kept;
  }
  return out as PersonOwnSearch;
}

/** Every param the person's address carries, in order: the list's, then the page's own. */
const CARRIED = ['lane', 'q', ...(Object.keys(OWN_PARAMS) as OwnParam[])] as const;

/** The person's own path with its search: where a followed link's own way back returns. */
export function personPath(userId: string, search: PersonSearch): string {
  const params = new URLSearchParams();
  for (const key of CARRIED) {
    const value = search[key];
    if (value !== undefined) params.set(key, value);
  }
  const query = params.toString();
  const path = `/admin/people/${encodeURIComponent(userId)}`;
  return query === '' ? path : `${path}?${query}`;
}
