import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faCheck, faCircleInfo, faLink, faVideo } from '@fortawesome/sharp-light-svg-icons';
import { api } from '@skating/convex/api';
import type { Id } from '@skating/convex/dataModel';
import { type LatLng, MAX_CAMERA_ADDRESS_CHARS, MAX_REQUEST_NOTE_LENGTH } from '@skating/core';
import { useMutation, useQuery } from 'convex/react';
import { useId, useState } from 'react';

import { toastServerRefusal } from '@/lib/limitToast';
import { sending } from '@/lib/sends';
import { useIsPhone } from '@/lib/usePhoneLayout';
import { useChromeStore } from '@/stores/chromeStore';
import { Button } from '../../../kit/button';
import { Field, FieldLabel, Input, InputGroup, InputGroupIcon } from '../../../kit/input';
import { Textarea } from '../../../kit/textarea';
import { toast } from '../../../kit/toast';
import { CharactersLeft } from '../../feedback/CharactersLeft';
import { useRoomToWrite } from '../../feedback/useRoomToWrite';
import { useMapInstance } from '../../map/useMapSpec';
import { StillWaiting } from '../../StillWaiting';
import { INK_PRIMARY } from '../../styles';
import { AskCard } from '../asks/AskCard';
import { useKeptAsk } from '../asks/keptAsks';
import { useOpen } from '../asks/useOpen';
import { PinOnMap, type SuggestedPlace } from './PinOnMap';
import { type LinkCheck, linkWords, SUGGEST as W } from './suggestWords';
import { useLinkCheck } from './useLinkCheck';

interface Fields extends SuggestedPlace {
  link: string;
  note: string;
}
const BLANK: Fields = { link: '', note: '', point: null, bearingDeg: null };

/** A camera of ours, for *Show me*. */
export type FoundCam = Extract<LinkCheck, { did: 'have_it' }>;

export interface SuggestCamProps {
  waterBodyId: Id<'waterBodies'>;
  /** The lake has a camera already, so this is *another one*. */
  another: boolean;
  /** The open bay's middle: the map is on the bay, and the lake's own could be miles out of view. */
  near?: LatLng | undefined;
  onShow: (camera: FoundCam) => void;
  /** Sent or closed. */
  onClose: () => void;
}

/**
 * *Know a camera here?* (boards 4.2, 4.3): a link, and if they like, where it is and a word about it. One
 * we have says so, and there's nothing to send.
 */
export function SuggestCam({ waterBodyId, another, near, onShow, onClose }: SuggestCamProps) {
  const suggest = useMutation(api.lakeCamsAsks.suggest);
  const body = useQuery(api.waterBodies.get, { waterBodyId });
  const [fields, write, forget] = useKeptAsk(`suggest:${waterBodyId}`, BLANK);
  const { told, learn, look } = useLinkCheck(waterBodyId, fields.link);
  const [busy, setBusy] = useState(false);
  const room = useRoomToWrite(MAX_REQUEST_NOTE_LENGTH);
  const open = useOpen();
  const mapUp = useMapInstance().map !== null;
  const formId = useId();
  // Somebody typing on a phone has the sheet over all of the map, the pin with it.
  const phone = useIsPhone();
  const covered = useChromeStore((s) => s.phoneDrawerSnap === 'full') && phone;

  const lake = body?.available ? body.body : null;
  const start = lake === null ? null : (near ?? lake.interiorPoint ?? lake.centroid);
  const answer = told === 'looking' ? null : told;
  const ours = answer?.did === 'have_it' ? answer : null;
  const settled = ours !== null || answer?.did === 'known';

  const send = async () => {
    if (busy || settled) return;
    if (fields.link.trim() === '') return void toast({ title: W.noLink, tone: 'bad' });
    setBusy(true);
    const { point, bearingDeg } = fields;
    try {
      // Sent before its answer was in: only YouTube can say that a new stream is a camera we have.
      const found = await look();
      if (found?.did === 'have_it' || found?.did === 'known') return learn(found);
      const done = await sending(
        'camera',
        suggest({
          waterBodyId,
          address: fields.link.trim(),
          ...(fields.note.trim() !== '' && { note: fields.note.trim() }),
          // Turned but never moved, the pin is still where we put it, which isn't where anything is.
          ...(point !== null && { point, ...(bearingDeg !== null && { bearingDeg }) }),
        }),
      );
      if (done.did !== 'sent') return learn(done);
      forget();
      toast({ title: W.sent });
      if (open.current) onClose();
    } catch (error) {
      if (!toastServerRefusal(error)) toast({ title: W.notSent, tone: 'bad' });
    } finally {
      setBusy(false);
    }
  };

  const foot =
    ours !== null ? (
      <Button
        size="sm"
        className="ml-auto"
        data-attr="cam-suggest-show"
        onClick={() => {
          // There's nothing to send of this one, so the next starts blank.
          forget();
          onShow(ours);
        }}
      >
        {W.show}
      </Button>
    ) : settled ? (
      <Button size="sm" className="ml-auto" onClick={onClose}>
        {W.close}
      </Button>
    ) : (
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
          data-attr="cam-suggest-send"
          loading={busy}
        >
          {W.send}
        </Button>
      </>
    );

  return (
    <AskCard
      cam={{ _id: 'suggest', waterBodyId }}
      title={another ? W.another : W.first}
      onClose={onClose}
      foot={foot}
    >
      <form
        id={formId}
        noValidate
        className="ph-no-capture flex flex-col gap-(--space-5_5)"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="flex flex-col gap-(--space-2_5)">
          <Field>
            <FieldLabel>{W.link}</FieldLabel>
            <InputGroup>
              <InputGroupIcon>
                <FontAwesomeIcon icon={faLink} />
              </InputGroupIcon>
              <Input
                type="url"
                inputMode="url"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={MAX_CAMERA_ADDRESS_CHARS}
                value={fields.link}
                readOnly={busy}
                onValueChange={(link) => write({ link })}
              />
            </InputGroup>
          </Field>
          <LinkLine told={told} />
        </div>
        {!settled && (
          <>
            {mapUp && start !== null && (
              <div className="flex flex-col gap-(--space-2)">
                <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
                  {W.where}
                </span>
                <p className="m-0 text-body leading-snug text-fg1">{W.whereHelp}</p>
                {covered && (
                  <Button
                    size="sm"
                    className="self-start"
                    data-attr="cam-suggest-map"
                    onClick={() => useChromeStore.getState().setPhoneDrawerSnap('half')}
                  >
                    {W.showMap}
                  </Button>
                )}
                <PinOnMap
                  waterBodyId={waterBodyId}
                  place={fields}
                  start={start}
                  onPlace={(patch) => !busy && write(patch)}
                />
              </div>
            )}
            <div ref={room.around} className="flex flex-col gap-(--space-2)">
              <Field>
                <FieldLabel>{W.know}</FieldLabel>
                <Textarea
                  placeholder={W.knowExample}
                  grows
                  value={fields.note}
                  readOnly={busy}
                  maxLength={MAX_REQUEST_NOTE_LENGTH}
                  onPaste={room.onPaste}
                  onValueChange={(note) => {
                    room.changed(note);
                    write({ note });
                  }}
                />
              </Field>
              <CharactersLeft
                length={fields.note.length}
                max={MAX_REQUEST_NOTE_LENGTH}
                cut={room.cut}
                className="self-end"
              />
            </div>
          </>
        )}
      </form>
      <StillWaiting waiting={busy} />
    </AskCard>
  );
}

const ICON = { have_it: faVideo, known: faCheck, new: faCheck, not_a_link: faCircleInfo } as const;

/** Always there, so what comes into it is read out. */
function LinkLine({ told }: { told: LinkCheck | 'looking' | null }) {
  return (
    <div role="status" className="contents">
      {told !== null && (
        <p className="m-0 flex items-start gap-(--space-2_5) text-assist leading-snug text-fg1">
          {told === 'looking' ? (
            W.looking
          ) : (
            <>
              <FontAwesomeIcon
                icon={ICON[told.did]}
                aria-hidden="true"
                className="mt-[0.15em] h-[1em] w-4 shrink-0 text-fg2"
              />
              {linkWords(told)}
            </>
          )}
        </p>
      )}
    </div>
  );
}
