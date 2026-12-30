import { crossedName, type HazardType } from '@skating/core';
import { useEffect, useId, useRef } from 'react';

import { Button } from '@/components/kit/button';
import { INK_PRIMARY } from '../styles';

/**
 * Asked once a ridge or a crack has been posted: did anyone get across it? Where they did is the most
 * useful thing to know about one, and marking it was a kind at the end of a list that had just closed.
 *
 * It's asked about what happened, never about the ice (D3): a crossing says where somebody crossed and
 * when, and its own page says it may be gone.
 */
export function CrossingOffer({
  type,
  onMark,
  onDone,
}: {
  type: HazardType;
  onMark: () => void;
  onDone: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that was pressed is gone with the form it was on.
  useEffect(() => heading.current?.focus(), []);
  const name = crossedName(type);
  const titleId = useId();
  return (
    <section
      data-slot="crossing-offer"
      aria-labelledby={titleId}
      className="flex flex-col gap-(--space-3_5)"
    >
      <h2
        ref={heading}
        id={titleId}
        tabIndex={-1}
        className="m-0 text-disp leading-tight font-semibold tracking-disp text-fg uppercase outline-none"
      >
        Did you get across it?
      </h2>
      <p className="m-0 text-row leading-snug text-fg1 [text-wrap:pretty]">
        {`Your ${name} is posted. If someone crossed it, you can mark the spot where they did.`}
      </p>
      <p className="m-0 text-assist leading-snug text-fg3 [text-wrap:pretty]">
        It shows where someone crossed and when. Crossings change hour to hour, so it never says
        anyone still can.
      </p>
      <div className="flex flex-wrap gap-(--space-2)">
        <Button
          variant="primary"
          data-attr="crossing-mark"
          className={`flex-1 basis-48 ${INK_PRIMARY}`}
          onClick={onMark}
        >
          Mark where someone crossed
        </Button>
        <Button data-attr="crossing-skip" className="flex-1 basis-28" onClick={onDone}>
          No, I’m done
        </Button>
      </div>
    </section>
  );
}
