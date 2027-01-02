import { api } from '@skating/convex/api';
import { waterBodyDisplayName } from '@skating/core';
import { useQuery } from 'convex/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { useIsPhone } from '@/lib/usePhoneLayout';
import { useChromeStore } from '@/stores/chromeStore';
import { blockingModalOpen } from '../../chrome';
import { InsetCard, useCardEscape } from '../../panels/InsetCard';
import { escBelongsElsewhere, LAKE_SIDEBAR_SELECTOR } from '../../panels/panelNavigation';
import type { LakeCamView } from './camAskWords';

/** The page's view, over the map: where a route draws its own card on a phone. */
const PAGE_VIEW = '[data-slot="map-frame-view"]';

/**
 * The inset card a question about a camera is asked in (board 6.2): over the lake's sidebar, or on a
 * phone a sheet over the map. It's opened from a camera, wherever that's drawn, so it finds its own place.
 */
export function AskCard({
  cam,
  title,
  foot,
  onClose,
  children,
}: {
  /** Whose button the focus goes back to. `suggest` is the one that asks for a camera we don't have. */
  cam: Pick<LakeCamView, 'waterBodyId'> & { _id: LakeCamView['_id'] | 'suggest' };
  title: string;
  foot: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const phone = useIsPhone();
  const body = useQuery(api.waterBodies.get, { waterBodyId: cam.waterBodyId });
  // `undefined` until it has looked; `null` with neither on the page, where it's drawn as it's written.
  const [place, setPlace] = useState<HTMLElement | null>();
  useLayoutEffect(() => {
    setPlace(document.querySelector<HTMLElement>(phone ? PAGE_VIEW : LAKE_SIDEBAR_SELECTOR));
  }, [phone]);

  // The lake under the card is out of reach while it's asked, as it is under a report's card
  // (`LakeBehind`). Reached again before the focus goes back, which is often to something in it.
  useLayoutEffect(() => {
    if (phone || place == null) return;
    const shut = new Set<Element>();
    const shutAll = () => {
      for (const child of place.children) {
        if (child.matches('[data-base-ui-portal]') || child.hasAttribute('inert')) continue;
        child.setAttribute('inert', '');
        shut.add(child);
      }
    };
    shutAll();
    const added = new MutationObserver(shutAll);
    added.observe(place, { childList: true });
    return () => {
      added.disconnect();
      for (const child of shut) child.removeAttribute('inert');
    };
  }, [phone, place]);

  // One Esc per screen, and it's this card's: heard before the camera and the lake it lies over, which
  // listen for their own. On a phone it steps the sheet down first, as every sheet's does.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || escBelongsElsewhere() || blockingModalOpen()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const chrome = useChromeStore.getState();
      if (phone && chrome.phoneDrawerSnap === 'full') chrome.setPhoneDrawerSnap('half');
      else close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [phone]);

  if (place === undefined) return null;

  const card = (
    <InsetCard
      backTo={body?.available ? waterBodyDisplayName(body.body.name) : null}
      onClose={onClose}
      returnKey={`cam:${cam._id}`}
      label={title}
      foot={foot}
      unheard
      {...(phone || place === null ? {} : { container: place })}
    >
      {/* All of it is the sheet's first screen: what's asked for shows before the button that sends it. */}
      <div data-sheet-first="" className="flex shrink-0 flex-col gap-(--space-5_5)">
        <h2 className="m-0 pt-(--space-6) text-[1.25rem] leading-(--lead-snug) font-semibold text-fg">
          {title}
        </h2>
        {children}
      </div>
      <EscHeardAlready />
    </InsetCard>
  );
  return phone && place !== null ? createPortal(card, place) : card;
}

/**
 * `AskCard` has had every Esc that's its own before the card hears one. Any the card does hear was for
 * something over it (the camera full screen), and would close both.
 */
function EscHeardAlready() {
  useCardEscape(true, () => {});
  return null;
}
