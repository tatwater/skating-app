/**
 * **The ways a person can sign in, as the console counts them** (D648): which of Google and Apple is
 * connected, how many passkeys, and whether a phone number is confirmed. Read off Clerk's user record
 * (the Backend API's and the webhook's share the shape) and kept on the profile, so staff can see it on
 * a person's page and count it.
 *
 * - **Yes, no and a count, nothing else.** Never the Google or Apple address, a passkey's name or the
 *   phone number, which stay with Clerk (D475).
 * - **Email is not listed**: every account keeps one (D475), so it says nothing about a person.
 * - **Connected, not used.** Clerk says what an account holds, not which one somebody last signed in
 *   with, and no words drawn from this may say otherwise.
 * - **Confirmed only**: a link or a number whose verification isn't `verified` can't sign anyone in.
 *   The same rule as Settings' (`signInLinks`, `usePhoneNumber`).
 */
export interface SignInMethods {
  google: boolean;
  apple: boolean;
  passkeys: number;
  phone: boolean;
}

/** What one Clerk record said: a part is absent when the record didn't carry its list. */
export type SignInMethodsRead = Partial<SignInMethods>;

type Entry = { provider?: unknown; verification?: { status?: unknown } | null };

/** A list's confirmed entries, or `null` when the record carried no such list. */
function confirmed(list: unknown): Entry[] | null {
  if (!Array.isArray(list)) return null;
  return list.filter(
    (x: unknown): x is Entry =>
      typeof x === 'object' &&
      x !== null &&
      (x as Entry).verification !== null &&
      (x as Entry).verification?.status === 'verified',
  );
}

/**
 * Clerk's user record, reduced. **A list the record left out is left out here**, never read as empty:
 * Clerk's own type for the webhook's user names no `passkeys`, and "didn't say" must not become "has
 * none".
 */
export function signInMethodsOf(user: unknown): SignInMethodsRead {
  if (typeof user !== 'object' || user === null) return {};
  const u = user as Record<string, unknown>;
  const accounts = confirmed(u.external_accounts);
  const passkeys = confirmed(u.passkeys);
  const phones = confirmed(u.phone_numbers);
  return {
    ...(accounts !== null && {
      google: accounts.some((a) => a.provider === 'oauth_google'),
      apple: accounts.some((a) => a.provider === 'oauth_apple'),
    }),
    ...(passkeys !== null && { passkeys: passkeys.length }),
    ...(phones !== null && { phone: phones.length > 0 }),
  };
}

/**
 * What to keep: what was just read, over what was kept. `null` while any part has never been read, so
 * a record is whole or not there at all.
 */
export function mergeSignInMethods(
  kept: SignInMethods | undefined,
  read: SignInMethodsRead,
): SignInMethods | null {
  const google = read.google ?? kept?.google;
  const apple = read.apple ?? kept?.apple;
  const passkeys = read.passkeys ?? kept?.passkeys;
  const phone = read.phone ?? kept?.phone;
  if (
    google === undefined ||
    apple === undefined ||
    passkeys === undefined ||
    phone === undefined
  ) {
    return null;
  }
  return { google, apple, passkeys, phone };
}

export function sameSignInMethods(a: SignInMethods | undefined, b: SignInMethods): boolean {
  return (
    a !== undefined &&
    a.google === b.google &&
    a.apple === b.apple &&
    a.passkeys === b.passkeys &&
    a.phone === b.phone
  );
}

/** The groups the Overview counts people in, in its order. */
export const SIGN_IN_GROUPS = ['emailOnly', 'google', 'apple', 'passkey', 'phone'] as const;
export type SignInGroup = (typeof SIGN_IN_GROUPS)[number];

/**
 * How many people are in each group, of `people` read. **The groups overlap**: someone with Google and
 * a passkey is in both, so they don't add up to `people`. Only `emailOnly` stands alone: it is everyone
 * in none of the others.
 */
export type SignInCounts = { people: number } & Record<SignInGroup, number>;

export const NO_SIGN_IN_COUNTS: SignInCounts = {
  people: 0,
  emailOnly: 0,
  google: 0,
  apple: 0,
  passkey: 0,
  phone: 0,
};

/** The groups one person is in. */
export function signInGroupsOf(m: SignInMethods): SignInGroup[] {
  const groups: SignInGroup[] = [];
  if (m.google) groups.push('google');
  if (m.apple) groups.push('apple');
  if (m.passkeys > 0) groups.push('passkey');
  if (m.phone) groups.push('phone');
  return groups.length > 0 ? groups : ['emailOnly'];
}

/** The counts with one more person in them. */
export function countSignIn(counts: SignInCounts, m: SignInMethods): SignInCounts {
  const next = { ...counts, people: counts.people + 1 };
  for (const group of signInGroupsOf(m)) next[group]++;
  return next;
}

/** A stored snapshot's counts, or `null` when a number is missing (never a zero for one). */
export function signInCountsFrom(meta: unknown): SignInCounts | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const m = meta as Record<string, unknown>;
  const out = { ...NO_SIGN_IN_COUNTS };
  for (const key of ['people', ...SIGN_IN_GROUPS] as const) {
    const n = m[key];
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    out[key] = n;
  }
  return out;
}
