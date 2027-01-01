import {
  CAMERA_HIDDEN_REASONS,
  type CameraHiddenReason,
  type CameraStanding,
  MAX_CAMERA_NOTE_CHARS,
  type OwnerNoSource,
} from '@skating/core';
import { type RefObject, useState } from 'react';

import { Button } from '@/components/kit/button';
import { FactList } from '@/components/kit/fact-list';
import { Kbd } from '@/components/kit/kbd';
import { RadioGroup, RadioRow } from '@/components/kit/radio';
import { usePaneKeys } from '@/lib/keys';
import { ReasonAsk } from '../body/tabs/access/ReasonAsk';
import { HIDDEN_WORDS, hideFacts, OWNER_NO_WORDS, takeDownFacts } from './camWords';

/** What the two actions need to know of the camera to say what they will do. */
export interface TakeDownState {
  standing: CameraStanding;
  /** There is a page of its owner's we may send somebody to. */
  hasLink: boolean;
  /** Its owner has said no already. */
  isDown: boolean;
  isHidden: boolean;
}

const OWNER_NO_ORDER: readonly OwnerNoSource[] = ['asked', 'terms'];

/** *Take it down* and *Hide it completely*, each asking why first. Each sender answers whether it landed. */
export function TakeDownView({
  cameraName,
  state: { standing, hasLink, isDown, isHidden },
  pane,
  onTakeDown,
  onHide,
}: {
  cameraName: string;
  state: TakeDownState;
  /** The pane `T` and `H` act in. */
  pane: RefObject<HTMLElement | null>;
  onTakeDown: (how: OwnerNoSource, note: string) => Promise<boolean>;
  onHide: (reason: CameraHiddenReason, note: string) => Promise<boolean>;
}) {
  const [asking, setAsking] = useState<'down' | 'hide' | null>(null);
  const [how, setHow] = useState<OwnerNoSource>('asked');
  const [why, setWhy] = useState<CameraHiddenReason | null>(null);
  const ask = (next: 'down' | 'hide') => {
    setHow('asked');
    setWhy(null);
    setAsking(next);
  };
  usePaneKeys(pane, [
    { key: 'T', run: () => ask('down'), enabled: !isDown && asking === null },
    { key: 'H', run: () => ask('hide'), enabled: !isHidden && asking === null },
  ]);
  const close = (open: boolean) => {
    if (!open) setAsking(null);
  };
  return (
    <div data-slot="take-down-cam" className="flex flex-wrap items-center gap-(--space-2_5)">
      {!isDown && (
        <Button variant="danger" onClick={() => ask('down')}>
          Take it down
          <Kbd variant="dim" aria-hidden="true">
            T
          </Kbd>
        </Button>
      )}
      {!isHidden && (
        <Button variant="danger" onClick={() => ask('hide')}>
          Hide it completely
          <Kbd variant="dim" aria-hidden="true">
            H
          </Kbd>
        </Button>
      )}
      <ReasonAsk
        open={asking === 'down'}
        onOpenChange={close}
        title={`Take down ${cameraName}`}
        confirm="Take it down"
        label="Note · staff only"
        optional
        maxLength={MAX_CAMERA_NOTE_CHARS}
        extra={
          <>
            <RadioGroup
              aria-label="Why it comes down"
              value={how}
              onValueChange={(v) => setHow(v as OwnerNoSource)}
            >
              {OWNER_NO_ORDER.map((v) => (
                <RadioRow key={v} value={v} label={OWNER_NO_WORDS[v]} />
              ))}
            </RadioGroup>
            <FactList rows={takeDownFacts(standing, hasLink)} />
          </>
        }
        onConfirm={(note) => onTakeDown(how, note)}
      />
      <ReasonAsk
        open={asking === 'hide'}
        onOpenChange={close}
        title={`Hide ${cameraName}`}
        confirm="Hide it completely"
        label="Note · staff only"
        optional
        ready={why !== null}
        maxLength={MAX_CAMERA_NOTE_CHARS}
        extra={
          <>
            <RadioGroup
              aria-label="Why it’s hidden"
              value={why}
              onValueChange={(v) => setWhy(v as CameraHiddenReason)}
            >
              {CAMERA_HIDDEN_REASONS.map((v) => (
                <RadioRow key={v} value={v} label={HIDDEN_WORDS[v]} />
              ))}
            </RadioGroup>
            <FactList rows={hideFacts(standing, why)} />
          </>
        }
        // The dialog waits for a reason, so there is one.
        onConfirm={(note) => onHide(why as CameraHiddenReason, note)}
      />
    </div>
  );
}
