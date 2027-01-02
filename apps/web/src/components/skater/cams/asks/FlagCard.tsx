import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronRight } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { flagNoteRoom } from '@skating/core';
import { useMutation } from 'convex/react';
import { useState } from 'react';

import { toastServerRefusal } from '@/lib/limitToast';
import { sending } from '@/lib/sends';
import { useSignedInArgs } from '@/lib/signedInArgs';
import { Button } from '../../../kit/button';
import { Field, FieldLabel } from '../../../kit/input';
import { RadioGroup, RadioRow } from '../../../kit/radio';
import { Textarea } from '../../../kit/textarea';
import { toast } from '../../../kit/toast';
import { CharactersLeft } from '../../feedback/CharactersLeft';
import { useRoomToWrite } from '../../feedback/useRoomToWrite';
import { CardSection } from '../../panels/InsetCard';
import { agoInSentence } from '../../panels/panelTime';
import { answerOf, useSpareRead } from '../../panels/useSpareRead';
import { StillWaiting } from '../../StillWaiting';
import { INK_PRIMARY } from '../../styles';
import { AskCard } from './AskCard';
import {
  CAM_REASONS,
  type CamAskProps,
  type CamFlagReason,
  reasonsFor,
  FLAG_FORM as W,
  whoseCamera,
} from './camAskWords';
import { useKeptAsk } from './keptAsks';
import { useOpen } from './useOpen';

interface FlagWords {
  reason: CamFlagReason | null;
  note: string;
}
const BLANK: FlagWords = { reason: null, note: '' };

/** One flag of theirs still waiting for a moderator. */
interface Told {
  flagId: string;
  reason: CamFlagReason;
  note?: string;
  sentAt: number;
}

/** The reasons, the way to the owner's own form, and the note. */
export function FlagCard({ cam, onDone, onClose, onMine }: CamAskProps & { onMine: () => void }) {
  const flag = useMutation(api.lakeCamsAsks.flag);
  const retract = useMutation(api.contentFlags.retract);
  const [kept, write, forget] = useKeptAsk(`flag:${cam._id}`, BLANK);
  const reasons = reasonsFor(cam);
  const { note } = kept;
  // One they picked while it was off isn't there to send once it's on.
  const reason = kept.reason !== null && reasons.includes(kept.reason) ? kept.reason : null;
  const [busy, setBusy] = useState<'send' | string | null>(null);
  const [now] = useState(() => Date.now());
  const open = useOpen();

  const told = (answerOf(
    useSpareRead(
      api.contentFlags.mine,
      useSignedInArgs({ targetType: 'lakeCam' as const, targetId: cam._id }),
    ),
  ) ?? []) as readonly Told[];
  const held = told.find((f) => f.reason === reason);
  const most = flagNoteRoom(held?.note);
  const room = useRoomToWrite(most);
  const words = note.trim();
  const canSend = reason !== null && words.length <= most && (held === undefined || words !== '');

  const send = async () => {
    if (reason === null || !canSend || busy !== null) return;
    setBusy('send');
    try {
      await sending(
        'flag',
        flag({ cameraId: cam._id, reason, ...(words === '' ? {} : { note: words }) }),
      );
      forget();
      toast({ title: reason === 'its_back' ? W.sentBack : W.sent });
      if (open.current) onDone();
    } catch (error) {
      if (!toastServerRefusal(error)) toast({ title: W.notSent, tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };
  const takeBack = async (flagId: string) => {
    setBusy(flagId);
    try {
      await sending('flag', retract({ flagId: flagId as Id<'contentFlags'> }));
      toast({ title: W.tookBack });
    } catch (error) {
      if (!toastServerRefusal(error)) toast({ title: W.notTakenBack, tone: 'bad' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <AskCard
      cam={cam}
      title={W.title}
      onClose={onClose}
      foot={
        <>
          <Button size="sm" className="ml-auto" onClick={onClose}>
            {W.cancel}
          </Button>
          <Button
            size="sm"
            variant="primary"
            className={INK_PRIMARY}
            data-attr="cam-flag-send"
            disabled={!canSend || (busy !== null && busy !== 'send')}
            loading={busy === 'send'}
            onClick={() => void send()}
          >
            {W.send}
          </Button>
        </>
      }
    >
      <p className="-mt-(--space-3) mb-0 text-body leading-snug text-fg1">{whoseCamera(cam)}</p>
      {told.length > 0 && (
        <CardSection label={W.sentBefore}>
          <ul data-slot="cam-told" className="m-0 flex list-none flex-col gap-(--space-3) p-0">
            {told.map((f) => (
              <li key={f.flagId} className="flex items-start gap-(--space-3)">
                <div className="flex min-w-0 flex-1 flex-col gap-(--space-1)">
                  <span className="text-body leading-snug text-fg">{CAM_REASONS[f.reason]}</span>
                  <span className="text-assist leading-snug text-fg2">
                    Sent {agoInSentence(f.sentAt, now)}
                  </span>
                  {f.note !== undefined && (
                    <p className="ph-no-capture m-0 text-row leading-body wrap-anywhere whitespace-pre-wrap text-fg1">
                      {f.note}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  className="flex-none text-fg2"
                  aria-label={`${W.takeBack}: ${CAM_REASONS[f.reason]}`}
                  loading={busy === f.flagId}
                  disabled={busy !== null && busy !== f.flagId}
                  onClick={() => void takeBack(f.flagId)}
                >
                  {W.takeBack}
                </Button>
              </li>
            ))}
          </ul>
        </CardSection>
      )}
      <div className="flex flex-col">
        <RadioGroup
          aria-label={W.title}
          value={reason}
          onValueChange={(value) => write({ reason: value as CamFlagReason })}
        >
          {reasons.map((r) => (
            <RadioRow
              key={r}
              value={r}
              label={CAM_REASONS[r]}
              className="max-md:min-h-11"
              {...(held?.reason === r ? { description: W.addsToIt } : {})}
            />
          ))}
        </RadioGroup>
        {/* One of the things it may be, and the one that isn't a flag: it goes to the owner's own form. */}
        <Button
          variant="bare"
          className="m-0 h-auto min-h-td w-full border-0 border-t border-dotted border-line px-0 text-body text-fg1 [&>[data-slot=label]]:flex-1 [&>[data-slot=label]]:gap-0 max-md:min-h-11"
          data-attr="cam-its-mine"
          disabled={busy === 'send'}
          onClick={onMine}
        >
          {/* Where a reason has its circle, so the words line up. */}
          <span aria-hidden="true" className="me-(--space-2_5) w-(--type-kick) shrink-0" />
          <span>{W.mine}</span>
          <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" className="ms-auto h-3" />
        </Button>
      </div>
      <div ref={room.around} className="flex flex-col gap-(--space-2)">
        <Field>
          <FieldLabel>{W.note}</FieldLabel>
          <Textarea
            className="ph-no-capture"
            placeholder={W.optional}
            grows
            value={note}
            readOnly={busy === 'send'}
            maxLength={most}
            onPaste={room.onPaste}
            onValueChange={(value) => {
              room.changed(value);
              write({ note: value });
            }}
          />
        </Field>
        <CharactersLeft length={note.length} max={most} cut={room.cut} className="self-end" />
      </div>
      <StillWaiting waiting={busy !== null} />
    </AskCard>
  );
}
