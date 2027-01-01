import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import {
  type ClosedFor,
  closedWords,
  type HazardType,
  type LatLng,
  type ReshapeClosed,
} from '@skating/core';
import { useQuery } from 'convex/react';
import { useEffect, useRef, useState } from 'react';

import { ACCIDENT_WEB_WORDS } from '@/lib/accidentWords';
import { moveOfHazard, useSending } from '@/lib/sends';
import { useMinuteNow } from '@/lib/useMinuteNow';

import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';
import type { OpenOffer } from '../actions/ReshapeFlow';
import { RESHAPE_LABEL } from '../actions/reshapeModel';
import { StillWaiting } from '../StillWaiting';
import { MoveSpotSheet } from '../sheet/MoveSpotSheet';
import { ReshapeSheet } from '../sheet/ReshapeSheet';

/**
 * On a hazard its author is looking at: the way to move or redraw it, or in one line why it stays as it
 * is. Which of the two is the server's to say (`hazardReshape.offer`); only the clock is asked here too,
 * since an answer can sit on a page past the time it gave.
 *
 * **Where someone went through** (D563) has its own button, its own words and its own map, with one thing to
 * do on it. The report's form offers that one too, over itself (`within`), and never the drawing tools.
 */
export function ReshapeHazard({
  hazardId,
  waterBodyId,
  type,
  within,
}: {
  hazardId: string;
  waterBodyId: string;
  type: HazardType;
  /** The report's form, for the spot its accident happened at. */
  within?: { container: HTMLElement | null; onMoved: (coord: LatLng) => void };
}) {
  const offer = useQuery(api.hazardReshape.offer, { hazardId: hazardId as Id<'hazards'> });
  const now = useMinuteNow();
  // Its form can be closed before it's gone through.
  const saving = useSending(moveOfHazard(hazardId));
  // As it stood when they pressed the button: what's being drawn doesn't change under them.
  const [opened, setOpened] = useState<OpenOffer | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpened(null);
    button.current?.focus();
  };

  // Somebody answered on it while it was open: said now, not after they've drawn the rest.
  const closedBy = offer?.open === false ? offer.why : null;
  const spot = offer?.spot === true;
  const onCrossing = offer?.open === false && offer.onCrossing === true;
  const editing = opened !== null;
  useEffect(() => {
    if (!editing || closedBy === null) return;
    toast({ title: closedWords(closedBy, { type, spot, onCrossing }), tone: 'bad' });
    setOpened(null);
  }, [editing, closedBy, type, spot, onCrossing]);
  // A mark the server didn't keep: a hazard like any other, for its own page to change.
  if (within !== undefined && offer && !spot) return null;

  return (
    <>
      {offer ? (
        <ReshapeHazardView
          why={offer.open ? (now < offer.until ? null : 'time') : offer.why}
          type={type}
          spot={spot}
          onCrossing={onCrossing}
          ref={button}
          saving={saving}
          editing={editing}
          onOpen={() => {
            if (offer.open) setOpened(offer);
          }}
        />
      ) : null}
      {/* Kept open whatever becomes of the offer: a save says why it can't be, and what's drawn isn't lost. */}
      {opened?.spot === true ? (
        <MoveSpotSheet
          hazardId={hazardId}
          waterBodyId={waterBodyId}
          type={type}
          offer={opened}
          {...(within !== undefined ? { stacked: true, ...within } : {})}
          onClose={close}
        />
      ) : opened !== null ? (
        <ReshapeSheet
          hazardId={hazardId}
          waterBodyId={waterBodyId}
          type={type}
          // What's marked on it is as it is now, so what's said of it before a save is true.
          offer={offer?.open ? { ...opened, crossings: offer.crossings } : opened}
          onClose={close}
        />
      ) : null}
    </>
  );
}

/** The button, or the line in its place, Convex-free. One that's off the map says so already. */
export function ReshapeHazardView({
  why,
  onOpen,
  saving = false,
  editing = false,
  ref,
  ...about
}: ClosedFor & {
  why: ReshapeClosed | null;
  onOpen: () => void;
  /** A change to it is on its way, its form closed or (`editing`) still up to say so. */
  saving?: boolean;
  editing?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  if (why === 'off_map') return null;
  if (why !== null)
    return (
      <p
        data-slot="hazard-reshape-closed"
        className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]"
      >
        {closedWords(why, about)}
      </p>
    );
  return (
    <>
      <Button
        ref={ref}
        size="sm"
        className="self-start"
        data-attr="hazard-reshape"
        disabled={saving}
        onClick={onOpen}
      >
        {about.spot ? ACCIDENT_WEB_WORDS.moveSpot : RESHAPE_LABEL}
      </Button>
      <StillWaiting waiting={saving && !editing} about="Your changes haven’t been saved yet." />
    </>
  );
}
