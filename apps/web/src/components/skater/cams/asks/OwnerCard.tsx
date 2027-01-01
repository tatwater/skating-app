import { api } from '@skating/convex/api';
import { MAX_CAMERA_ASK_CHARS, MAX_EMAIL_ADDRESS_LENGTH } from '@skating/core';
import { useMutation } from 'convex/react';
import { useId, useState } from 'react';

import { toastServerRefusal } from '@/lib/limitToast';
import { sending } from '@/lib/sends';
import { Button } from '../../../kit/button';
import { CheckboxRow } from '../../../kit/checkbox';
import { Field, FieldDescription, FieldLabel, Input } from '../../../kit/input';
import { Textarea } from '../../../kit/textarea';
import { toast } from '../../../kit/toast';
import { CharactersLeft } from '../../feedback/CharactersLeft';
import { useRoomToWrite } from '../../feedback/useRoomToWrite';
import { StillWaiting } from '../../StillWaiting';
import { INK_PRIMARY } from '../../styles';
import { AskCard } from './AskCard';
import { type CamAskProps, ownerAsk, OWNER_FORM as W, whoseCamera } from './camAskWords';
import { useKeptAsk } from './keptAsks';
import { useOpen } from './useOpen';

interface OwnerWords {
  /** `null` until they touch it: the account's address, which may still be loading. */
  address: string | null;
  message: string;
  linkToo: boolean;
}
const BLANK: OwnerWords = { address: null, message: '', linkToo: false };

/** The form, told whose account it is. */
export function OwnerCard({
  cam,
  onDone,
  onClose,
  accountAddress,
}: CamAskProps & {
  accountAddress: string;
}) {
  const ask = useMutation(api.lakeCamsAsks.itsMyCamera);
  const [words, write, forget] = useKeptAsk(`owner:${cam._id}`, BLANK);
  const [busy, setBusy] = useState(false);
  const room = useRoomToWrite(MAX_CAMERA_ASK_CHARS);
  const open = useOpen();
  const formId = useId();

  // Read as it opens: taken down meanwhile, the card would say something else under somebody's typing.
  const [{ offer, linkToo }] = useState(() => ownerAsk(cam));
  const address = words.address ?? accountAddress;

  const send = async () => {
    if (busy) return;
    if (address.trim() === '') return void toast({ title: W.noAddress, tone: 'bad' });
    setBusy(true);
    try {
      await sending(
        'camera',
        ask({
          cameraId: cam._id,
          message: words.message.trim(),
          wants: linkToo === null || words.linkToo ? 'nothing' : 'link_only',
          replyTo: address.trim(),
        }),
      );
      forget();
      toast({ title: W.sent });
      if (open.current) onDone();
    } catch (error) {
      if (!toastServerRefusal(error)) toast({ title: W.notSent, tone: 'bad' });
    } finally {
      setBusy(false);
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
            type="submit"
            form={formId}
            variant="primary"
            className={INK_PRIMARY}
            data-attr="cam-owner-send"
            loading={busy}
          >
            {W.ask}
          </Button>
        </>
      }
    >
      <p className="-mt-(--space-3) mb-0 text-body leading-snug text-fg1">{whoseCamera(cam)}</p>
      <p className="m-0 text-body leading-body text-fg1">{offer}</p>
      <form
        id={formId}
        noValidate
        className="ph-no-capture flex flex-col gap-(--space-5_5)"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {linkToo !== null && (
          <CheckboxRow
            label={linkToo}
            checked={words.linkToo}
            disabled={busy}
            onCheckedChange={(checked) => write({ linkToo: checked })}
          />
        )}
        <Field>
          <FieldLabel>{W.reach}</FieldLabel>
          <Input
            type="email"
            autoComplete="email"
            maxLength={MAX_EMAIL_ADDRESS_LENGTH}
            value={address}
            readOnly={busy}
            onValueChange={(value) => write({ address: value })}
          />
          <FieldDescription>{W.reachHelp}</FieldDescription>
        </Field>
        <div ref={room.around} className="flex flex-col gap-(--space-2)">
          <Field>
            <FieldLabel>{W.know}</FieldLabel>
            <Textarea
              placeholder={W.optional}
              grows
              value={words.message}
              readOnly={busy}
              maxLength={MAX_CAMERA_ASK_CHARS}
              onPaste={room.onPaste}
              onValueChange={(value) => {
                room.changed(value);
                write({ message: value });
              }}
            />
          </Field>
          <CharactersLeft
            length={words.message.length}
            max={MAX_CAMERA_ASK_CHARS}
            cut={room.cut}
            className="self-end"
          />
        </div>
      </form>
      <p className="m-0 text-assist leading-body text-fg2">{W.next}</p>
      <StillWaiting waiting={busy} />
    </AskCard>
  );
}
