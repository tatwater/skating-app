/**
 * **The watch makers** whose servers deliver a person's activities to Gli (B09): one entry each, so
 * the provider-neutral half of a watch connection (arrival, the two on-water tests, the held skate,
 * the invitation, the credit, the switches) is written once and the maker is data.
 *
 * Every maker here is also in {@link ACCOUNT_BOUND_TRACK_PROVIDERS}: what a maker's server delivers
 * is kept only while the person's account exists, is never sent on (D485), and is used for one
 * thing, inviting its owner to write a report.
 *
 * Adding a maker is an entry here (the type makes you write one for every account-bound provider),
 * its two posting flags in `FEATURE_FLAGS`, and its adapter on the server.
 */

import type { AccountBoundTrackProvider } from './activityProviders';
import { isAccountBoundTrackProvider } from './activityProviders';
import type { FeatureFlagKey } from './featureFlags';

/** A maker's id: the `provider` its rows carry. */
export type WatchMakerId = AccountBoundTrackProvider;

export interface WatchMaker {
  /** The brand as a skater reads it, alone or before a device model (*Garmin fēnix 8*). */
  brand: string;
  /**
   * **The invitation list** (B09 §9): connecting needs an admin's invitation (`watchInvites`), and
   * everyone else reads *Coming soon*. Built to come out: taking a maker's gate away is setting this
   * to `false` and deploying. A withdrawal never touches a connection already made.
   */
  byInvitation: boolean;
  /** Opens posting a report from this maker's skates to everyone. No row is closed. */
  postingFlag: FeatureFlagKey;
  /** Opens it to the people on the invitation list only, before everyone. No row is closed. */
  invitedPostingFlag: FeatureFlagKey;
}

export const WATCH_MAKERS: Record<WatchMakerId, WatchMaker> = {
  garmin: {
    brand: 'Garmin',
    byInvitation: true,
    postingFlag: 'garmin-posts',
    invitedPostingFlag: 'garmin-posts-invited',
  },
};

/** Whether a provider (any string off the wire) is a watch maker that delivers activities. */
export function isWatchMaker(provider: string): provider is WatchMakerId {
  return isAccountBoundTrackProvider(provider) && Object.hasOwn(WATCH_MAKERS, provider);
}

/**
 * **A watch maker's skate not on a posted report** (B09 §4.1): held only to invite its owner to
 * report, so it is never evidence of a lake's use, never in a bay's counts and never shown to anyone
 * but its owner. Every reader that counts or shows skates on a lake asks this first.
 */
export function isHeldWatchSkate(row: { provider: string; linkedReportId?: unknown }): boolean {
  return isWatchMaker(row.provider) && row.linkedReportId === undefined;
}

/** The longest device model a credit carries: a name, never a sentence. */
export const DEVICE_MODEL_MAX = 48;

/**
 * A device model as stored: trimmed, control and invisible format characters (a direction override,
 * a zero-width space) and runs of spaces taken out, cut to {@link DEVICE_MODEL_MAX}. `undefined` for
 * nothing usable, so the credit is the brand alone.
 *
 * Composed (Unicode NFC) first, so *fēnix* typed as an `e` and a combining macron is stored as the
 * one letter `ē`: the same name compares, counts and draws the same whichever way it was typed.
 */
export function cleanDeviceModel(model: string | undefined): string | undefined {
  if (model === undefined) return undefined;
  const clean = model
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length === 0) return undefined;
  return [...clean].slice(0, DEVICE_MODEL_MAX).join('').trim();
}

/**
 * **The device credit** (B09 §6.1): what a skate from a maker is credited as, wherever it is shown
 * to anyone (*Garmin fēnix 8*, or *Garmin* with no model). One place spells the brand. A model that
 * already starts with the brand isn't given it twice. `null` for a provider that isn't a maker: our
 * own recordings and imported files carry no credit.
 */
export function deviceCredit(provider: string, model?: string): string | null {
  if (!isWatchMaker(provider)) return null;
  const { brand } = WATCH_MAKERS[provider];
  const clean = cleanDeviceModel(model);
  if (clean === undefined) return brand;
  const lower = clean.toLocaleLowerCase('en-US');
  const brandLower = brand.toLocaleLowerCase('en-US');
  return lower === brandLower || lower.startsWith(`${brandLower} `) ? clean : `${brand} ${clean}`;
}

/**
 * **The model alone, as a credit drawn beside the maker's own mark** (B09 §6.3): the map image's
 * plate shows Garmin's tag and then *fēnix 8*, so a model that starts with the brand loses it here.
 * `undefined` when there is no model left, and the plate shows the mark alone.
 */
export function creditModel(provider: string, model: string | undefined): string | undefined {
  if (!isWatchMaker(provider)) return undefined;
  const clean = cleanDeviceModel(model);
  if (clean === undefined) return undefined;
  const brand = WATCH_MAKERS[provider].brand.toLocaleLowerCase('en-US');
  const lower = clean.toLocaleLowerCase('en-US');
  if (lower === brand) return undefined;
  return lower.startsWith(`${brand} `) ? clean.slice(brand.length + 1).trim() : clean;
}

/**
 * **The Tracks layer's line for the makers among its skates** (B09 §6.4): *Some tracks recorded on Garmin
 * devices*, or *Some tracks recorded on Garmin and Polar devices*, or *Apple, Garmin, and Polar* past two,
 * from the providers the layer says are among its marks. Never a model: a blended view credits each
 * maker once. `null` when none is a maker.
 */
export function tracksCreditLine(providers: readonly string[]): string | null {
  const brands = [
    ...new Set(providers.filter(isWatchMaker).map((p) => WATCH_MAKERS[p].brand)),
  ].sort((a, b) => a.localeCompare(b, 'en-US'));
  if (brands.length === 0) return null;
  return `Some tracks recorded on ${joinBrands(brands)} devices`;
}

/** Brands as a reader lists them: *Garmin*, *Garmin and Polar*, *Apple, Garmin, and Polar*. */
export function joinBrands(brands: readonly string[]): string {
  const last = brands[brands.length - 1] ?? '';
  if (brands.length <= 1) return last;
  if (brands.length === 2) return `${brands[0]} and ${last}`;
  return `${brands.slice(0, -1).join(', ')}, and ${last}`;
}

/**
 * Every line a watch connection's server half puts in a refusal, a toast, the console or an
 * export, in one place. The Settings rows, the explainer and the screens' words are the web's and
 * the phone's (B09-3, B09-4).
 */
export const WATCH_WORDS = {
  // ── Refusals a skater can meet ────────────────────────────────────────────────────────────────
  notInvited: (brand: string): string =>
    `${brand} isn’t open to everyone on Gli yet. We’re letting a few skaters in at a time.`,
  notAvailable: (brand: string): string => `Connecting ${brand} isn’t available yet.`,
  minor: 'Skates from a watch are for writing reports, so you need to be 18 to bring them in.',
  leaving: 'Your account is being deleted, so you can’t connect anything new.',
  sessionLost: 'That sign-in didn’t finish. Try connecting again.',
  connectedElsewhere: (brand: string): string =>
    `That ${brand} account is already connected to another Gli account.`,
  postingClosed: (brand: string): string =>
    `You can’t post from your ${brand} skates just yet. We’re still trying it out.`,

  // ── The server's refusals to an admin ─────────────────────────────────────────────────────────
  refuseAlready: (brand: string): string => `They’re already invited to connect ${brand}`,
  refuseNotInvited: (brand: string): string => `They aren’t invited to connect ${brand}`,
  refuseLeaving: 'Their account is being deleted, so they can’t be invited',
  refuseNotByInvitation: (brand: string): string =>
    `${brand} is open to everyone, so nobody needs an invitation`,
  /** The audit row's reason when the admin typed none (an invitation asks none, D226). */
  invitedReason: (brand: string): string => `Can connect ${brand}`,

  // ── Their History, the console's audit feed and their own data export ─────────────────────────
  labelInvited: 'Invited to connect a watch',
  labelWithdrawn: 'Withdrew a watch invitation',
  historyInvited: (who: string, brand: string): string => `Invited ${who} to connect ${brand}`,
  historyWithdrawn: (who: string, brand: string): string => `Withdrew ${who}’s ${brand} invitation`,
  exportInvited: (brand: string): string => `You were invited to connect ${brand}`,
  exportWithdrawn: (brand: string): string => `Your invitation to connect ${brand} was withdrawn`,
} as const;

/** The brand an audit row's metadata names, or a generic word for a row that names none. */
export function watchBrandOf(provider: unknown): string {
  return typeof provider === 'string' && isWatchMaker(provider)
    ? WATCH_MAKERS[provider].brand
    : 'a watch';
}
