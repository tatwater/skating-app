import type { LimitRefusal } from '@skating/core';
import { useEffect, useRef, useState } from 'react';
import { toastRefusal } from '../../../lib/limitToast';

/**
 * The typed-address half of setting a home (7.18), over `geocode.suggest`. The rules that keep a
 * shared, metered provider account safe live here, not in the field:
 *
 * - **Debounced** — one call per 300 ms pause, never one per keystroke.
 * - **Three characters or nothing** — below that a query matches half of New England and spends
 *   quota saying so (the server's own floor; asking below it is a wasted round trip).
 * - **A quota refusal stops the session.** Once the provider says `quota`, nothing calls it again
 *   until the page reloads: hammering a limit risks the account, which every skater shares.
 *   "Use my current location" stays. When it was our own limit or ceiling, its words are a toast,
 *   once (B07-2).
 * - **`off` is learned once** — the provider's key isn't set on the deployment — and the field
 *   gives way to the fallback for the rest of the session. The first ask is an empty text, which the server answers
 *   without calling any provider.
 * - **`on` is learned once too** — once the provider has answered, a field mounted later in the
 *   session (Settings' home form starts over on every view) draws on its first frame, with no
 *   second ask; a later `off` or `quota` still latches as above.
 */

export interface AddressSuggestion {
  label: string;
  lat: number;
  lng: number;
  /**
   * The suggestion's town as a profile shows it ("Hanover, NH"), when the provider named one: the
   * onboarding's Profile step offers it as the Town. Settings' field doesn't read it.
   */
  town?: string;
}

/** `geocode.suggest`'s answer, as the client reads it. */
export type SuggestResult =
  | { status: 'ok'; suggestions: AddressSuggestion[]; attribution: string }
  | {
      status: 'unavailable';
      reason: 'off' | 'quota' | 'error';
      suggestions: [];
      /** Our own limit or ceiling (B07-2), not the provider's: its words, toasted once. */
      refusal?: LimitRefusal;
    };

export type SuggestFn = (args: { text: string }) => Promise<SuggestResult>;

export const SUGGEST_DEBOUNCE_MS = 300;
export const SUGGEST_MIN_CHARS = 3;

/** Why the typed address is out for this session: no provider, or the provider's limit. */
type Latch = 'off' | 'quota' | null;
let latch: Latch = null;
/** The provider has answered this session: its attribution, for a field mounted later. */
let known: { attribution: string } | null = null;

/** Test seam: a new session. */
export function resetGeocoderSession(): void {
  latch = null;
  known = null;
}

export type AddressLookup =
  | { state: 'unknown' }
  | { state: 'off' }
  | { state: 'quota' }
  | { state: 'idle'; attribution: string | null }
  | { state: 'loading'; attribution: string | null; suggestions: AddressSuggestion[] }
  | { state: 'ok'; attribution: string; suggestions: AddressSuggestion[] }
  | { state: 'error'; attribution: string | null };

/** What one answer means for the field — and, for `off` or `quota`, for the rest of the session. */
function settle(
  result: SuggestResult,
  query: string,
  attribution: { current: string | null },
): AddressLookup {
  if (result.status === 'ok') {
    attribution.current = result.attribution;
    known = { attribution: result.attribution };
    return query.length >= SUGGEST_MIN_CHARS
      ? { state: 'ok', attribution: result.attribution, suggestions: result.suggestions }
      : { state: 'idle', attribution: result.attribution };
  }
  if (result.reason === 'off' || result.reason === 'quota') {
    // A refusal in its own words is a toast (D268), once: the latch holds every later keystroke.
    if (latch === null && result.refusal !== undefined) toastRefusal(result.refusal);
    latch = result.reason;
    return { state: result.reason };
  }
  return { state: 'error', attribution: attribution.current };
}

/**
 * Suggestions for `text`. Holds the last good suggestions while the next call is out, so the list
 * doesn't blink between keystrokes.
 */
export function useAddressSuggestions(text: string, suggest: SuggestFn): AddressLookup {
  const [lookup, setLookup] = useState<AddressLookup>(() =>
    latch !== null
      ? { state: latch }
      : known !== null
        ? { state: 'idle', attribution: known.attribution }
        : { state: 'unknown' },
  );
  const attribution = useRef<string | null>(known?.attribution ?? null);
  const suggestRef = useRef(suggest);
  suggestRef.current = suggest;
  // A space at either end is the same question: it asks nothing, and the answer up still stands.
  const query = text.trim();
  // What the field says now, and the newest ask whose answer is drawn: an answer that lands after
  // the skater typed on is still drawn when the field still starts with what it asked (a narrower
  // address keeps its broader one's places until its own come), never over a newer one's
  // (founder, 2026-12-15: dropping every answer that lost the race to the next keystroke left the
  // list empty until typing stopped, then opened it under the pointer as they clicked away).
  const current = useRef(query);
  current.current = query;
  const asked = useRef(0);
  const drawn = useRef(0);

  // The first ask learns whether a provider is on at all, for free — once a session.
  useEffect(() => {
    if (latch !== null || known !== null) return;
    let live = true;
    suggestRef
      .current({ text: '' })
      .then((result) => {
        // What the probe learned is the session's, whether or not this field is still here.
        const learned = settle(result, '', attribution);
        if (live) setLookup((now) => (now.state === 'unknown' ? learned : now));
      })
      .catch(() => {
        if (live) setLookup({ state: 'error', attribution: null });
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (latch !== null) {
      setLookup({ state: latch });
      return;
    }
    if (query.length < SUGGEST_MIN_CHARS) {
      setLookup((now) =>
        now.state === 'unknown' ? now : { state: 'idle', attribution: attribution.current },
      );
      return;
    }
    setLookup((now) => ({
      state: 'loading',
      attribution: attribution.current,
      suggestions: now.state === 'ok' || now.state === 'loading' ? now.suggestions : [],
    }));
    let live = true;
    const timer = setTimeout(() => {
      // Another field in this session may have hit the limit while this one waited.
      if (latch !== null) {
        if (live) setLookup({ state: latch });
        return;
      }
      const seq = ++asked.current;
      // Still worth drawing: this ask is the field's own, or the field has only typed on from it.
      const wanted = () =>
        seq > drawn.current &&
        (live ||
          (current.current !== query &&
            current.current.toLowerCase().startsWith(query.toLowerCase())));
      suggestRef
        .current({ text: query })
        .then((result) => {
          // A late refusal says nothing here: the field's own ask answers for it.
          if (!wanted() || (!live && result.status !== 'ok')) return;
          drawn.current = seq;
          const next = settle(result, query, attribution);
          // A broader ask's places, drawn while the field's own ask is still out.
          setLookup(
            !live && next.state === 'ok'
              ? { state: 'loading', attribution: next.attribution, suggestions: next.suggestions }
              : next,
          );
        })
        .catch(() => {
          if (!live) return;
          // The field's own ask failed: an older, broader answer landing after it doesn't replace
          // the error with a list nothing will settle.
          drawn.current = seq;
          setLookup({ state: 'error', attribution: attribution.current });
        });
    }, SUGGEST_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  return lookup;
}
