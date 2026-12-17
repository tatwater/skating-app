import { api } from '@skating/convex/api';
import type { FeatureFlagKey, FeatureFlagValues } from '@skating/core';
import { useQueries } from 'convex/react';
import { createContext, createElement, type ReactNode, useContext } from 'react';

export type { FeatureFlagKey } from '@skating/core';
export { FEATURE_FLAGS } from '@skating/core';

/**
 * The skater app's feature flags (D235, D240) — **read from Convex since B07-4**, not PostHog.
 *
 * ## Why they moved
 *
 * PostHog now waits on each person's yes, and a refused PostHog has no flags to give: read there,
 * every flag would be off for everyone who said no — a refusal would quietly cost them a feature.
 * In Convex the value is the same for everyone, and staff still turn one on without a deploy
 * (`featureFlags:set` from the Convex dashboard; `packages/convex/convex/featureFlags.ts`).
 *
 * ## What each one is, and its value
 *
 * `latest-text-search` and `latest-skater-filter` (Latest's two filters that wait on server scope)
 * and `gpx-import` (the report sheet's track import). Each read `false` in code before the move —
 * the fallback every caller passes, which is also what a missing flag in PostHog gave — and each
 * reads `false` now until a Convex row says otherwise. Each is genuinely client-side and guards a
 * convenience, never anything a skater's safety rests on (D3).
 *
 * ## Registering one
 *
 * Add its key to core's `FEATURE_FLAGS`, and read it with {@link useFeatureFlag} and an explicit
 * fallback. The fallback is the value before the read lands, and wherever there is no Convex
 * (a story, a test), so it must be the *safe* side of the switch, never the exciting one. A flag
 * renders its fallback first, so none may guard the shell layout or anything above the fold.
 */

/** The values Convex holds, or `undefined` while loading or outside the app's providers. */
const FlagsContext = createContext<FeatureFlagValues | undefined>(undefined);

/**
 * Reads every flag once, for the whole app. Mounted in `AppProviders`, inside Convex: one
 * subscription instead of one per caller, and a caller outside it (a story) gets its fallback.
 */
/**
 * The one read, as a stable spec (`useQueries` re-subscribes on a new object). `useQueries`, not
 * `useQuery`: an error comes back as a value rather than thrown into render, so a flags read that
 * fails — the website deployed before the backend that answers it, a function that throws — takes
 * no page down with it. Every flag then reads its fallback, as while the read is in flight.
 */
const FLAGS_READ = { flags: { query: api.featureFlags.current, args: {} } } as const;

/** What came back, if it is the flags: anything else (an error, a stranger shape) reads as none. */
function flagsOf(value: unknown): FeatureFlagValues | undefined {
  if (value === null || typeof value !== 'object' || value instanceof Error) return undefined;
  return value as FeatureFlagValues;
}

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  const values = flagsOf(useQueries(FLAGS_READ).flags);
  return createElement(FlagsContext.Provider, { value: values }, children);
}

/**
 * One flag's value, with an explicit fallback for every state where there is no answer: while the
 * read is in flight, and outside {@link FeatureFlagsProvider}. Never `undefined` to a caller, which
 * keeps the "flash of the wrong variant" a tri-state would cause out of the call sites.
 */
export function useFeatureFlag(flag: FeatureFlagKey, fallback: boolean): boolean {
  const value = useContext(FlagsContext)?.[flag];
  return typeof value === 'boolean' ? value : fallback;
}
