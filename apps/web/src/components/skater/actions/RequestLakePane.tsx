import { api } from '@skating/convex/api';
import { ADMIT_KNOWN_WATER_MARGIN_M } from '@skating/core';
import { useRouter } from '@tanstack/react-router';
import { useMutation, useQuery } from 'convex/react';
import { ConvexError } from 'convex/values';
import { useCallback, useEffect, useRef, useState } from 'react';

import { toast } from '@/components/kit/toast';
import { useAnalytics } from '@/lib/analytics';
import { metersPerPixel } from '@/lib/pointDraw';
import { useSkaterMapStore } from '@/stores/skaterMapStore';
import { toastLimitRefusal } from '../../../lib/limitToast';
import { PointerWords } from '../lake/PointerWords';
import { useUnsentRequestNote } from '../unsentWords';
import { type Coord, RequestLakeView } from './RequestLakeView';

/**
 * Request a lake (board 3.13): a click — left or right — on water the map doesn't list. The map
 * leaves the coordinate in its store (`pendingMapClick`, never the URL); this resolves it first,
 * because a body we already hold under the click (a dormant or removed lake) is what the click was
 * about and its own page has the right ask. Only open water gets the form, which files an `admit`.
 *
 * **The coordinate never reaches a URL or an analytics event** (D242, D240) — it's shown to the
 * skater so they can see what they're pointing at, and sent to the moderators with the note. The note
 * is kept unsent for that spot (`unsentWords`), so Back, or a wrong tap, doesn't lose it.
 * The title asks to add the water; it never says the water is skateable (D3).
 */

function knownWaterOf(error: unknown): string | null {
  if (!(error instanceof ConvexError)) return null;
  const data = error.data as { code?: string; waterBodyId?: string } | null;
  return data?.code === 'known_water' && data.waterBodyId ? data.waterBodyId : null;
}

function messageOf(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: string } | string;
    if (typeof data === 'string') return data;
    if (data?.message) return data.message;
  }
  return 'Couldn’t send that. Check your connection and try again.';
}

/** How far apart two taps on the same water can land on screen: a fingertip's aim. */
const SAME_SPOT_PX = 16;

/**
 * How near a tap has to be to an earlier one to mean the same water: the margin the server calls
 * known water by, or a fingertip's aim where the map is far enough out that it's the wider.
 */
function sameSpotM(lat: number): number {
  const zoom = useSkaterMapStore.getState().camera?.zoom;
  if (zoom === undefined) return ADMIT_KNOWN_WATER_MARGIN_M;
  return Math.max(ADMIT_KNOWN_WATER_MARGIN_M, metersPerPixel(lat, zoom) * SAME_SPOT_PX);
}

/** The form for one pending click, with the note begun for that water, if there was one. */
function RequestForCoord({
  coord,
  anchor,
  onOpenLake,
  onClose,
}: {
  coord: Coord;
  anchor?: { x: number; y: number };
  onOpenLake: (waterBodyId: string) => void;
  onClose: () => void;
}) {
  const { capture } = useAnalytics();
  // The same 50 m margin the server's `known_water` refusal uses.
  const resolved = useQuery(api.waterBodies.resolveBodyForCoord, {
    coord,
    bufferMeters: ADMIT_KNOWN_WATER_MARGIN_M,
  });
  const create = useMutation(api.corpusRequests.create);
  // Measured once, as the box opens: the map's rest under it isn't another tap.
  const [reach] = useState(() => sameSpotM(coord.lat));
  const { note, empty, sending, type, sent } = useUnsentRequestNote(coord, reach);
  const [error, setError] = useState<string | null>(null);

  // Still up: an ask that answers after they've gone Back mustn't close the next box or move the page.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Opened again while an earlier box's ask was still out, and that one has gone with these words:
  // there's nothing left to ask for here.
  const [reopened, setReopened] = useState(sending);
  useEffect(() => {
    if (!reopened || sending) return;
    setReopened(false);
    if (empty) onClose();
  }, [reopened, sending, empty, onClose]);

  // A body under the click is what the click was about: its page has the asks its standing allows.
  const handedOff = useRef(false);
  useEffect(() => {
    if (!resolved || handedOff.current) return;
    handedOff.current = true;
    onOpenLake(resolved.waterBodyId);
  }, [resolved, onOpenLake]);

  if (resolved !== null) return null;

  const send = async () => {
    const ask = sent();
    setError(null);
    try {
      await create({ kind: 'admit', coord, ...(note.trim() ? { note: note.trim() } : {}) });
      // The kind only: never the note, never the coordinate.
      capture('water_body_request_submitted', { request_kind: 'admit' });
      ask.done();
      if (mounted.current) onClose();
    } catch (e) {
      const known = knownWaterOf(e);
      if (known) ask.done();
      else ask.failed();
      if (known && mounted.current) {
        onOpenLake(known);
        return;
      }
      // The day's asks spent (B07-2): a toast that says when.
      if (toastLimitRefusal(e)) return;
      // With the box gone, a toast is the only place left to say it.
      if (mounted.current) setError(messageOf(e));
      else toast({ title: messageOf(e), tone: 'bad' });
    }
  };

  return (
    <RequestLakeView
      coord={coord}
      {...(anchor !== undefined ? { anchor } : {})}
      note={note}
      error={error}
      pending={sending}
      onNoteChange={type}
      onSend={() => void send()}
      onClose={onClose}
    />
  );
}

/**
 * Watches the map's pending click and opens the request for it. Mounted once, in the skater layout
 * (`SkaterRequestLakeHost`): the map spec decides where a click can become a request (Explore, a
 * lake), so the host needn't. Closing clears the click; the note stays, for a tap back on that water.
 */
export function RequestLakeHost({ onOpenLake }: { onOpenLake: (waterBodyId: string) => void }) {
  const pending = useSkaterMapStore((s) => s.pendingMapClick);
  const clear = () => useSkaterMapStore.getState().setPendingMapClick(null);
  if (pending === null) return null;
  return (
    <RequestForCoord
      key={`${pending.lat},${pending.lng}`}
      coord={{ lat: pending.lat, lng: pending.lng }}
      {...(pending.screen !== undefined ? { anchor: pending.screen } : {})}
      onOpenLake={(id) => {
        clear();
        onOpenLake(id);
      }}
      onClose={clear}
    />
  );
}

/** The layout's one host: a body under the click opens that body's page. */
export function SkaterRequestLakeHost() {
  const router = useRouter();
  const openLake = useCallback(
    (waterBodyId: string) => router.history.push(`/water/${waterBodyId}`),
    [router],
  );
  return <RequestLakeHost onOpenLake={openLake} />;
}

/**
 * `/?act=request` (a link to the flow with no click in hand): says how to start one. The request
 * itself opens from the map click, through `RequestLakeHost`.
 */
export function RequestLakePane() {
  return (
    <p data-slot="request-lake-hint" className="m-0 text-row text-fg2 [text-wrap:pretty]">
      <PointerWords
        click="Click water we don’t list on the map to ask us to add it. Right-click works too."
        tap="Tap water we don’t list on the map to ask us to add it. Press and hold works too."
      />
    </p>
  );
}
