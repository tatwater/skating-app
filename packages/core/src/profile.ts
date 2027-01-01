/**
 * Profile identity + editable-profile fields (06-data-model.md, D13). Single-sourced here so the
 * collection/edit UI (mobile onboarding + the Phase-03 profile editor, web + mobile) and the
 * `consent.acceptTerms` / `updateProfile` trust boundary (D37) normalize + validate *identically*: the
 * client gives instant feedback, but the Convex function is what actually enforces these before
 * writing the `profiles` row. Never trust the client's normalization — re-run it server-side.
 */

import { isMinor } from './age';
import type { UserStatus } from './types';

/** Username length bounds — short enough to type, long enough to stay distinctive. */
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

/**
 * Canonical stored form of a username: trimmed + lowercased. Usernames are
 * case-insensitive so `Ada` and `ada` can't both be claimed — uniqueness
 * (06-data-model.md) is checked against this normalized value.
 */
export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

// Normalized handle: a–z / 0–9 / underscore, and must start *and* end alphanumeric — no
// leading/trailing underscores and no all-underscore handles. Applied to the already
// lowercased value, so it deliberately has no uppercase branch.
const USERNAME_PATTERN = /^[a-z0-9](?:[a-z0-9_]*[a-z0-9])?$/;

/** Whether an already-normalized username is well-formed (length + charset). */
export function isValidUsername(normalized: string): boolean {
  return (
    normalized.length >= USERNAME_MIN_LENGTH &&
    normalized.length <= USERNAME_MAX_LENGTH &&
    USERNAME_PATTERN.test(normalized)
  );
}

/** Display-name length bounds. It's a label, not an identifier, so the rules are loose. */
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 50;

/**
 * Whitespace in a name: JavaScript's `\s`, and the next-line control (U+0085), a line break
 * Unicode counts as whitespace that neither `\s` nor `trim()` matches. Without it a pasted
 * "Mary\u0085Ann" would keep an invisible control instead of becoming "Mary Ann".
 */
const NAME_WHITESPACE = /[\s\u0085]+/g;

/** Canonical stored form of a display name: trimmed, with internal whitespace collapsed. */
export function normalizeDisplayName(input: string): string {
  return input.replace(NAME_WHITESPACE, ' ').trim();
}

/** Whether an already-normalized display name is within bounds. */
export function isValidDisplayName(normalized: string): boolean {
  return (
    normalized.length >= DISPLAY_NAME_MIN_LENGTH && normalized.length <= DISPLAY_NAME_MAX_LENGTH
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// A person's name: a given name and a family name (D476)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A person's name as it is asked and stored (D476): the given name and the family name, apart, and
 * the display name every reader shows, which is only ever the two joined by the server, given first.
 * A part may hold any characters at all, spaces, hyphens, apostrophes and digits among them ("Mary
 * Ann", "van der Berg", "O’Neil"), so long as at least one of them is a letter.
 */
export interface StoredName {
  givenName: string;
  familyName: string;
  displayName: string;
}

/** The two parts as typed or sent, before normalizing. */
export interface NamePartsInput {
  givenName: string;
  familyName: string;
}

/**
 * Why a name can't be stored, a closed set: a part empty, a part with no letter in it, the two
 * together longer than a display name may be ({@link DISPLAY_NAME_MAX_LENGTH}), or the two together
 * a name the app keeps for itself (`not_allowed`: "Deleted skater", which stands for a deleted
 * account everywhere). The length rule is on the joined name alone, so a long family name is fine
 * beside a short given name.
 */
export type NameRefusalReason =
  | 'given_missing'
  | 'given_no_letter'
  | 'family_missing'
  | 'family_no_letter'
  | 'too_long'
  | 'not_allowed';

/** What is wrong with one part on its own: nothing typed, or nothing in it that is a letter. */
export type NamePartProblem = 'missing' | 'no_letter';

const HAS_LETTER = /\p{L}/u;

/**
 * The characters a part loses, none of which shows as anything a reader can see: every control
 * character (`\p{Cc}`, NUL and the C0 and C1 sets, but the tabs and line breaks, U+0085 among
 * them, which part two words as a space does and become one space, {@link normalizeDisplayName}),
 * every format character (`\p{Cf}`: the bidirectional marks, embeddings, overrides and isolates
 * that can make a name read backward, "Ann\u202Ekcab" showing as "Annback"; the
 * zero-width space, word joiner, byte-order mark and soft hyphen) but the zero-width non-joiner and
 * joiner (U+200C, U+200D), which Persian, Hindi and other scripts spell words with; and the Hangul
 * fillers (U+3164, U+115F, U+1160, U+FFA0), letters that render blank. Lone surrogate halves are
 * left: they aren't characters, and nothing can be typed that holds one.
 */
const INVISIBLE_IN_NAME =
  /(?![\t\n\v\f\r\u0085]|\u200C|\u200D)[\p{Cc}\p{Cf}\u3164\u115F\u1160\uFFA0]/gu;

/**
 * A part's stored form: the invisible characters above taken out, in Unicode's composed form (NFC,
 * so "é" typed two ways is one name), trimmed, and inner whitespace collapsed to one space.
 */
export function normalizeNamePart(input: string): string {
  // Out first, then composed: a mark taken from between a letter and its accent leaves the two
  // side by side, and composing after keeps the stored form stable.
  return normalizeDisplayName(input.replace(INVISIBLE_IN_NAME, '').normalize('NFC'));
}

/** What is wrong with an already-normalized part, or `null` when it can be stored. */
export function namePartProblem(normalized: string): NamePartProblem | null {
  if (normalized === '') return 'missing';
  return HAS_LETTER.test(normalized) ? null : 'no_letter';
}

/** The display name two already-normalized parts make: given first, one space between. */
export function joinPersonName(givenName: string, familyName: string): string {
  return `${givenName} ${familyName}`;
}

/** The first reason the parts can't be stored, in the order a form reads them, or `null`. */
export function nameRefusal(parts: NamePartsInput): NameRefusalReason | null {
  const given = normalizeNamePart(parts.givenName);
  const family = normalizeNamePart(parts.familyName);
  const givenProblem = namePartProblem(given);
  if (givenProblem !== null) return `given_${givenProblem}`;
  const familyProblem = namePartProblem(family);
  if (familyProblem !== null) return `family_${familyProblem}`;
  const joined = joinPersonName(given, family);
  if (!isValidDisplayName(joined)) return 'too_long';
  return joined.toLowerCase() === DELETED_DISPLAY_NAME.toLowerCase() ? 'not_allowed' : null;
}

/**
 * **The one way a person's name is made** (D476): both parts normalized and checked, and the display
 * name joined from them, so the three stored fields can't disagree. The server writes a living
 * profile's name only from this; the clients check with it before they send.
 */
export function storedName(
  parts: NamePartsInput,
): { ok: true; name: StoredName } | { ok: false; reason: NameRefusalReason } {
  const reason = nameRefusal(parts);
  if (reason !== null) return { ok: false, reason };
  const givenName = normalizeNamePart(parts.givenName);
  const familyName = normalizeNamePart(parts.familyName);
  return {
    ok: true,
    name: { givenName, familyName, displayName: joinPersonName(givenName, familyName) },
  };
}

/**
 * A single full name read as its two parts, cut at its last space: everything before it is the given
 * name, the last word the family name ("Mary Ann Smith" is "Mary Ann" and "Smith"). A one-word name
 * has no family name (`''`). For the names that predate the two fields, and for an older client that
 * still sends one; never for a name typed into the two fields, whose parts are kept as given.
 */
export function splitDisplayName(displayName: string): NamePartsInput {
  const name = normalizeDisplayName(displayName);
  const at = name.lastIndexOf(' ');
  return at === -1
    ? { givenName: name, familyName: '' }
    : { givenName: name.slice(0, at), familyName: name.slice(at + 1) };
}

/**
 * The name to greet or sign as ("Welcome back, Kate."): the stored given name where the profile has
 * one, else the display name's first word, as before the two fields. Empty when there is neither.
 */
export function givenNameOf(person: {
  displayName: string;
  givenName?: string | undefined;
}): string {
  const given = person.givenName === undefined ? '' : normalizeNamePart(person.givenName);
  if (given !== '') return given;
  // `split` always returns at least one element: '' for an empty name.
  return person.displayName.trim().split(/\s+/)[0] as string;
}

/**
 * Draft: the quiet line under the name in the web's Settings › Account (D476). A name is never
 * changed in the app: the person writes to support, and staff change it
 * (`profileNameChange.changeName`). Shown only beside a name that can be changed
 * ({@link hasLivingName}). The phone doesn't show it: its only settings are the You tab, where the
 * line read too loud (founder, 2026-12-19).
 */
export function nameChangeLine(supportAddress: string): string {
  return `Need to change your name? Write to ${supportAddress}.`;
}

/**
 * Editable profile blurb, shown only on a public profile (D13). Optional — an empty bio is valid
 * (the user simply hasn't written one), so the length rule is an upper bound only.
 */
export const BIO_MAX_LENGTH = 500;

/** Canonical stored form of a bio: outer whitespace trimmed, inner formatting preserved. */
export function normalizeBio(input: string): string {
  return input.trim();
}

/** Whether an already-normalized bio is within bounds (empty is allowed — bio is optional). */
export function isValidBio(normalized: string): boolean {
  return normalized.length <= BIO_MAX_LENGTH;
}

/**
 * Optional PUBLIC town/state label (D11) — "Norwich, VT". A short freeform label, not a geocoded
 * place; the private home coordinate is never derived from it. Empty is allowed (optional field).
 */
export const TOWN_LABEL_MAX_LENGTH = 80;

/** Canonical stored form of a town label: trimmed, internal whitespace collapsed. */
export function normalizeTownLabel(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

/** Whether an already-normalized town label is within bounds (empty allowed — optional). */
export function isValidTownLabel(normalized: string): boolean {
  return normalized.length <= TOWN_LABEL_MAX_LENGTH;
}

/**
 * May this user set their profile to `public` (D13/D41)? **Minors are forced private** — a public
 * profile is searchable and broadcasts town + report history, which we never do for a known minor.
 * Derived from DOB (like the age gate) so it self-corrects at 18; re-enforced in `updateProfile`.
 */
export function canSetProfilePublic(dateOfBirthMs: number, nowMs: number): boolean {
  return !isMinor(dateOfBirthMs, nowMs);
}

// ─────────────────────────────────────────────────────────────────────────────
// The deletion tombstone (D33/D62)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * How long a deletion request sits before it's finalized (D62). The account stays **signed-in-able
 * and readable** for the whole window — locking the login on request would lock someone out of the
 * very sign-in they need to undo with — but it is **read-only**: contributing is closed for the
 * duration (D62 amendment), so the window can't collect content it has already decided to erase.
 *
 * **It is no longer the same number as {@link DEPARTED_CONTENT_MAX_AGE_DAYS}, and the split is the
 * point.** This one answers *"how long can I change my mind?"*; that one answers *"how long do my words
 * stay up while I still can?"*. They were described as one coupled number because finalization used to
 * be age-gated, so a grace window shorter than the content age would have stranded prose forever. The
 * finalize pass ignores the cutoff now (`lib/contentPurge`'s `final` mode), which frees the two to mean
 * what they say. They're both 30 because that reads as one clean promise, not because either requires
 * it — see the invariant test for the one relationship that still matters.
 */
export const DELETION_GRACE_DAYS = 30;
export const DELETION_GRACE_MS = DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000;

/** What a deleted author's name reads as, everywhere one is rendered (D33). */
export const DELETED_DISPLAY_NAME = 'Deleted skater';

/**
 * How long a built export bundle stays downloadable (D33/D62).
 *
 * **Deliberately the same 30 as the grace window, and deliberately not shorter than it** (founder
 * call, 2026-07-27). It used to be 7 days, which interacted badly with the thing an export is most
 * often *for*: someone exports and then deletes, the account finalizes on day 30, and a bundle
 * requested on day 28 was reclaimed by the finalize sweep two days later — with no account left to
 * sign in and fetch it with. So the TTL runs from when the bundle is **ready**, and a bundle still
 * inside it survives the deletion that prompted it (see `accountDeletion.erasePrivate`).
 *
 * The counterweight, since this is the densest concentration of one person's data anywhere in the
 * system: it survives only if it was actually **emailed**, because otherwise there is no way left to
 * reach it and retaining it would be pure cost.
 */
export const DATA_EXPORT_TTL_DAYS = 30;
export const DATA_EXPORT_TTL_MS = DATA_EXPORT_TTL_DAYS * 24 * 60 * 60 * 1000;

/**
 * How long a departed skater's **words** outlive their skate (D62 second amendment).
 *
 * **The same 30 as {@link DELETION_GRACE_DAYS}, but no longer welded to it.** The equality used to be
 * load-bearing: because a pending account is read-only its newest `skateEndTime` can't postdate the
 * request, so by finalization everything it held had aged out — and the finalize pass leaned on that,
 * which produced three separate bugs where the cutoff silently spared content nothing could ever come
 * back for. Finalization ignores the cutoff outright now, so this governs exactly one thing: the
 * **ghost-window sweep**, i.e. how fast your words come off while canceling is still possible.
 *
 * The one relationship still worth pinning is `DEPARTED_CONTENT_MAX_AGE_DAYS <= DELETION_GRACE_DAYS`
 * (asserted in the tests). Above it, no ghost-window sweep ever fires — every account would reach
 * finalization with its prose fully intact, and the promise in {@link LEAVING_PROFILE_NOTICE} would be
 * kept only at the very end, which is not what it says.
 *
 * **What this is a deadline for changed, and the name didn't.** Under the first amendment it was how
 * long the *content* survived; the content is now kept and anonymized, and this is how long the free
 * text on it survives — report notes, thickness-reading notes, hazard descriptions, photo captions,
 * comment bodies. The observation has no expiry at all. See `lib/contentPurge`.
 */
export const DEPARTED_CONTENT_MAX_AGE_DAYS = 30;
export const DEPARTED_CONTENT_MAX_AGE_MS = DEPARTED_CONTENT_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

/**
 * Whether this account is a **ghost** — a deletion has been requested and not yet finalized.
 *
 * This is not a pending flag that does nothing until day 30. From the moment it's set the account is
 * already mostly gone (D62 amendment, founder 2026-07-27): the profile is *actually* scrubbed, the
 * public profile 404s to everyone, surviving content reads as `DELETED_DISPLAY_NAME`, and content
 * older than {@link DEPARTED_CONTENT_MAX_AGE_DAYS} days is erased for good. What the 30 days preserve
 * is the **login** — so the decision can be reversed — and the **still-useful** reports, which are
 * kept for the community rather than for the person leaving.
 *
 * So the client mirror of `requireContributor` also governs what a ghost sees: no compose affordances,
 * and their own profile shown as what it now is. The rule keeping the two honest: **hide exactly what
 * the server blocks, no more and no less** — hiding something still allowed (flagging, blocking,
 * canceling) removes a safety tool for nothing; leaving a blocked one visible invites someone to
 * write a report and only then refuses it.
 */
export function isLeaving(profile: { deletionRequestedAt?: number } | null | undefined): boolean {
  return profile?.deletionRequestedAt !== undefined;
}

/**
 * Whether a profile still carries the name its person gave (D476): not deleted or being deleted,
 * not leaving, and not the {@link DELETED_DISPLAY_NAME} a canceled deletion leaves until onboarding
 * asks again. Only such a name is changed on request, so the server's change refuses any other and
 * Settings says where to ask only beside one.
 */
export function hasLivingName(profile: {
  status?: string;
  deletionRequestedAt?: number;
  displayName: string;
}): boolean {
  return (
    profile.status !== 'deleted' &&
    profile.status !== 'deleting' &&
    !isLeaving(profile) &&
    profile.displayName !== DELETED_DISPLAY_NAME
  );
}

/**
 * The line that stands where a compose affordance used to be. Single-sourced because it appears on
 * six surfaces across two apps, and because it has one job: say *why* the app went quiet, and name
 * the way back in the same breath. A blank space where a button was reads as a bug.
 */
export const LEAVING_NOTICE =
  'Your account is scheduled for deletion, so posting is turned off. Cancel it in Settings to post again.';

/**
 * What a ghost sees on their own profile (D62 amendment, founder call). Not a preview — the row really
 * is empty by the time this renders, and canceling does **not** bring any of it back.
 *
 * Nobody else can reach this page at all: to the rest of the platform, a ghost does not exist. That
 * asymmetry is the whole design — your contributions stay for their safety value, you don't.
 */
export const LEAVING_PROFILE_NOTICE =
  'Your profile has been cleared. Your reports and comments are still here, under "Deleted skater", and so are your hazards, which say "a skater". But the notes, comments and captions you wrote in them are being deleted, starting with the oldest, and the last of them go with the account. Cancel the deletion if you want to keep the account — you\'ll set your profile up again from scratch.';

/**
 * What stands where a departed skater's comment used to be (D62 second amendment).
 *
 * The row survives so the thread keeps its shape — a reply to a vanished parent is unreachable — and
 * this line is what makes the empty shell honest. It names the deletion rather than the person: the
 * byline already reads {@link DELETED_DISPLAY_NAME}, and repeating "deleted" twice in two fields
 * would read as moderation rather than as somebody leaving.
 */
export const REDACTED_COMMENT_NOTICE = 'This comment was deleted.';

/**
 * Whether a profile row exists but has been emptied by a deletion request, so the person must set it
 * up again before using the app (founder call: *"you'll have to re-add a profile photo and name, bio,
 * all of it"*).
 *
 * Keyed off the scrubbed display name rather than a second flag, because that field is exactly what
 * the wipe clears and what onboarding rewrites — one source of truth, and no way for a marker to
 * disagree with the data it describes. The handle is deliberately **not** part of the test: it's
 * reserved through the window so nobody can take it, so it stays valid the whole time.
 */
export function needsProfileSetup(
  profile: { displayName?: string; deletionRequestedAt?: number } | null | undefined,
): boolean {
  if (!profile) return false;
  // Still leaving ⇒ the empty profile is the *correct* state, not a setup prompt. Only a canceled
  // deletion leaves a live account holding a cleared row.
  if (profile.deletionRequestedAt !== undefined) return false;
  return profile.displayName === DELETED_DISPLAY_NAME;
}

/**
 * Banned, being taken apart, or gone: the server's profile gate (`requireProfile`, D37) refuses every
 * call outright. One rule for the gate and for the way in (`resolveEntryRoute`), so the two can't
 * disagree about who can act at all.
 */
export function isLockedOut(profile: { status?: UserStatus }): boolean {
  return (
    profile.status === 'banned' || profile.status === 'deleting' || profile.status === 'deleted'
  );
}

/**
 * A suspension blocks until it lapses (D37): an unset or future `suspendedUntil` still gates; a past
 * one is treated as active (the flip to `active` happens separately). Compared at the instant given,
 * so the rule needs no scheduled cleanup.
 */
export function isSuspendedNow(
  profile: { status?: UserStatus; suspendedUntil?: number },
  now: number,
): boolean {
  return (
    profile.status === 'suspended' &&
    (profile.suspendedUntil === undefined || profile.suspendedUntil > now)
  );
}

/** Whether the profile gate lets this account act at `now`: neither locked out nor suspended. */
export function canActNow(
  profile: { status?: UserStatus; suspendedUntil?: number },
  now: number,
): boolean {
  return !isLockedOut(profile) && !isSuspendedNow(profile, now);
}

/** `requireProfile`'s refusal of a banned, finalizing or deleted account (`lib/auth.ts`). */
export const ACCOUNT_NOT_ACTIVE_MESSAGE = 'Account is not active';
/** `requireProfile`'s refusal of an account suspended right now (`lib/auth.ts`). */
export const ACCOUNT_SUSPENDED_MESSAGE = 'Account is suspended';

/**
 * Whether a refusal is the profile gate's own "this account can't act right now" — a plain-string
 * `ConvexError` whose `data` is one of the two messages above. The way in reads it to say the
 * server's own words for it, and nothing else: a welcome step's save shows them rather than its own
 * "wasn't saved" line, and the Terms step's end says them rather than `terms_not_opened` (nothing
 * routes on it: the profile query's own update moves the route, B03 §9.17).
 */
export function isCannotActRefusal(data: unknown): boolean {
  return data === ACCOUNT_NOT_ACTIVE_MESSAGE || data === ACCOUNT_SUSPENDED_MESSAGE;
}

/**
 * The date of birth a tombstone carries. DOB is sensitive PII that gets scrubbed (D41/D33), but the
 * field is required and everything that reads it derives an *age* — so it has to be a real date
 * rather than 0 or a NaN. A fixed 1900 epoch reads unambiguously as "not a person's birthday" and
 * derives to "adult", which is the only safe direction: a tombstone must never be treated as a minor
 * and handed the minor-protection paths meant for a live account.
 */
export const DELETED_DATE_OF_BIRTH = Date.UTC(1900, 0, 1);

/**
 * Per-row-unique tombstone values for the two fields that are read with `.unique()`.
 *
 * This is the sharp edge of the whole feature. `profiles.by_clerk_user_id` and
 * `profiles.by_username` are both queried with `.unique()`, which **throws when it matches more than
 * one row** — so scrubbing either to a shared constant like `'deleted'` works perfectly for the
 * first deleted account and breaks authentication for the entire app on the second. Deriving the
 * sentinel from the profile id keeps it unique by construction, and keeps it obviously synthetic to
 * anyone reading the table.
 *
 * The two use different separators on purpose: a username has to stay inside the `[a-z0-9_]` handle
 * charset (`isValidUsername`) so a tombstone can't be mistaken for a malformed row, while
 * `clerkUserId` is an opaque external string where a colon is the clearer "this is not a Clerk id".
 */
export function deletedUsername(profileId: string): string {
  return `deleted_${profileId.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
}

export function deletedClerkUserId(profileId: string): string {
  return `deleted:${profileId}`;
}

/** Whether a `clerkUserId` is a deletion tombstone rather than a real Clerk subject. */
export function isDeletedClerkUserId(value: string): boolean {
  return value.startsWith('deleted:');
}

/** "Pat's", "James'" (a name ending in s takes the bare apostrophe). */
export function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}’` : `${name}’s`;
}
