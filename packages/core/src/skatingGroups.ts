/**
 * **The skating groups** (B08 §8, §9; D446, D447, D452): the state email groups a skater's post can be
 * shared to, and whose mail Gli's member address keeps in its archive.
 *
 * **One list, read twice.** {@link SKATING_GROUPS} is what the console's groups table is seeded from
 * (`convex/skatingGroups.seed`) and what a lake's reference links point at (`referenceLinks.ts`'
 * community link), so the address a post goes to and the group a skater is sent to search can't
 * disagree. Staff edit the table afterwards (a test group for dev, a group that moves); the links
 * keep reading this list, and a change to a real group is a change here first.
 *
 * Everything here is pure and total: the console's edits and the archive's matching run through it.
 */

import { isKnownStateCode, KNOWN_STATE_CODES } from './regions';
import { parseEmailAddress } from './supportEmail/address';
import { cleanHeaderText } from './supportEmail/headers';

/** One group as the list holds it: a Google Group, by its slug. */
export interface SkatingGroupSeed {
  /** The Google Group's slug: `vtnordicskating` is `vtnordicskating@googlegroups.com`. */
  slug: string;
  /** The group's own name, as its members write it. */
  name: string;
  /** The states whose lakes' posts it takes: a post on a lake in any of them can go to it. */
  states: readonly string[];
  /** The reference link's line under the name. */
  note: string;
}

/**
 * **The four groups** (the founder, 2026-12-15/16): Vermont, New Hampshire, the Adirondacks (which
 * covers all of New York) and Maine — the Google Group `menordicskating`, not the Facebook group the
 * reference links pointed Maine at before (D452). Massachusetts has no group; its reference link
 * stays the regional Facebook group (`referenceLinks.ts`).
 */
export const SKATING_GROUPS: readonly SkatingGroupSeed[] = [
  {
    slug: 'vtnordicskating',
    name: 'VTNordicskating',
    states: ['VT'],
    note: 'Vermont’s Google Group — a searchable archive of skater reports',
  },
  {
    slug: 'nhnordicskating',
    name: 'NHNordicSkating',
    states: ['NH'],
    note: 'New Hampshire’s Google Group — a searchable archive of skater reports',
  },
  {
    slug: 'adknordicskating',
    name: 'ADKNordicSkating',
    states: ['NY'],
    note: 'The Adirondacks Google Group — a searchable archive of skater reports',
  },
  {
    slug: 'menordicskating',
    name: 'MENordicSkating',
    states: ['ME'],
    note: 'Maine’s Google Group — a searchable archive of skater reports',
  },
];

/** A Google Group's posting address, from its slug. */
export function googleGroupAddress(slug: string): string {
  return `${slug}@googlegroups.com`;
}

/** A Google Group's web page, from its slug. */
export function googleGroupUrl(slug: string): string {
  return `https://groups.google.com/g/${slug}`;
}

// ── The console's edits ──────────────────────────────────────────────────────────────────────────

/** The most groups the table holds: every read of it is one bounded page. */
export const SKATING_GROUPS_MAX = 25;
/** The longest group name. */
export const SKATING_GROUP_NAME_MAX = 80;

/** A group as the console writes it. */
export interface SkatingGroupInput {
  name: string;
  address: string;
  states: readonly string[];
}

/** A group's fields as stored: the name trimmed, the address bare and lowercased, states sorted. */
export interface SkatingGroupFields {
  name: string;
  address: string;
  states: string[];
}

/**
 * **A group's fields, checked** (pure): the stored form, or the one sentence that says what's wrong
 * (a toast's words, D268). The name 1–{@link SKATING_GROUP_NAME_MAX} characters on one line; the
 * address one plain address (`parseEmailAddress`, no display name), stored lowercased; at least one
 * state, each one the region knows (`KNOWN_STATE_CODES`), each once.
 */
export function skatingGroupFields(
  input: SkatingGroupInput,
): { ok: true; fields: SkatingGroupFields } | { ok: false; why: string } {
  const name = cleanHeaderText(String(input?.name ?? ''), SKATING_GROUP_NAME_MAX + 1);
  if (name === '') return { ok: false, why: 'A group needs a name.' };
  if (name.length > SKATING_GROUP_NAME_MAX) {
    return { ok: false, why: `A group's name is at most ${SKATING_GROUP_NAME_MAX} characters.` };
  }
  const raw = String(input?.address ?? '').trim();
  const parsed = parseEmailAddress(raw);
  if (parsed === null || parsed.name !== null || raw.includes('<')) {
    return { ok: false, why: 'That isn’t an email address. Write it as name@example.com.' };
  }
  const states = [...new Set(Array.isArray(input?.states) ? input.states : [])];
  if (states.length === 0) return { ok: false, why: 'A group needs at least one state.' };
  const unknown = states.find((s) => typeof s !== 'string' || !isKnownStateCode(s));
  if (unknown !== undefined) {
    return {
      ok: false,
      why: `A group's states are among ${KNOWN_STATE_CODES.join(', ')}.`,
    };
  }
  return { ok: true, fields: { name, address: parsed.email, states: [...states].sort() } };
}

// ── Matching an archived email to its group ──────────────────────────────────────────────────────

/**
 * The `List-Id` a list at `address` stamps on its mail (RFC 2919's form, as Google Groups writes it):
 * `vtnordicskating@googlegroups.com` → `vtnordicskating.googlegroups.com`. `null` for no address.
 */
export function listIdOf(address: string): string | null {
  const parsed = parseEmailAddress(String(address ?? ''));
  if (parsed === null) return null;
  const at = parsed.email.lastIndexOf('@');
  return `${parsed.email.slice(0, at)}.${parsed.email.slice(at + 1)}`;
}

/** The longest `List-Id` value read: far past any real one. */
const LIST_ID_READ_MAX = 1_024;

/**
 * A `List-Id` header's id (pure): what sits in its angle brackets (`VT Nordic Skating
 * <vtnordicskating.googlegroups.com>`), or the whole value when it has none, trimmed and lowercased.
 * `null` when there is none, or it holds whitespace or another angle bracket.
 */
export function listIdKey(header: string | null | undefined): string | null {
  if (typeof header !== 'string' || header.length > LIST_ID_READ_MAX) return null;
  const open = header.lastIndexOf('<');
  const close = header.lastIndexOf('>');
  const inner = open >= 0 && close > open ? header.slice(open + 1, close) : header;
  const id = inner.trim().toLowerCase();
  return id === '' || /[\s<>]/u.test(id) ? null : id;
}
