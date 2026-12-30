import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type HazardType, RESHAPE_CLOSED_WORDS, type ReshapeClosed } from '@skating/core';
import { useQuery } from 'convex/react';
import { useEffect, useRef, useState } from 'react';

import { useMinuteNow } from '@/lib/useMinuteNow';

import { Button } from '../../kit/button';
import { toast } from '../../kit/toast';
import type { OpenOffer } from '../actions/ReshapeFlow';
import { RESHAPE_LABEL } from '../actions/reshapeModel';
import { ReshapeSheet } from '../sheet/ReshapeSheet';

/**
 * On a hazard its author is looking at: the way to move or redraw it, or in one line why it stays as it
 * is. Which of the two is the server's to say (`hazardReshape.offer`); only the clock is asked here too,
 * since an answer can sit on a page past the time it gave.
 */
export function ReshapeHazard({
  hazardId,
  waterBodyId,
  type,
}: {
  hazardId: string;
  waterBodyId: string;
  type: HazardType;
}) {
  const offer = useQuery(api.hazardReshape.offer, { hazardId: hazardId as Id<'hazards'> });
  const now = useMinuteNow();
  // As it stood when they pressed the button: what's being drawn doesn't change under them.
  const [opened, setOpened] = useState<OpenOffer | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpened(null);
    button.current?.focus();
  };

  // Somebody answered on it while it was open: said now, not after they've drawn the rest.
  const closedBy = offer?.open === false ? offer.why : null;
  const editing = opened !== null;
  useEffect(() => {
    if (!editing || closedBy === null) return;
    toast({ title: RESHAPE_CLOSED_WORDS[closedBy], tone: 'bad' });
    setOpened(null);
  }, [editing, closedBy]);

  return (
    <>
      {offer ? (
        <ReshapeHazardView
          why={offer.open ? (now < offer.until ? null : 'time') : offer.why}
          ref={button}
          onOpen={() => {
            if (offer.open) setOpened(offer);
          }}
        />
      ) : null}
      {/* Kept open whatever becomes of the offer: a save says why it can't be, and what's drawn isn't lost. */}
      {opened !== null && (
        <ReshapeSheet
          hazardId={hazardId}
          waterBodyId={waterBodyId}
          type={type}
          // What's marked on it is as it is now, so what's said of it before a save is true.
          offer={offer?.open ? { ...opened, crossings: offer.crossings } : opened}
          onClose={close}
        />
      )}
    </>
  );
}

/** The button, or the line in its place, Convex-free. One that's off the map says so already. */
export function ReshapeHazardView({
  why,
  onOpen,
  ref,
}: {
  why: ReshapeClosed | null;
  onOpen: () => void;
  ref?: React.Ref<HTMLButtonElement>;
}) {
  if (why === 'off_map') return null;
  if (why !== null)
    return (
      <p
        data-slot="hazard-reshape-closed"
        className="m-0 text-assist leading-body text-fg2 [text-wrap:pretty]"
      >
        {RESHAPE_CLOSED_WORDS[why]}
      </p>
    );
  return (
    <Button ref={ref} size="sm" className="self-start" data-attr="hazard-reshape" onClick={onOpen}>
      {RESHAPE_LABEL}
    </Button>
  );
}
