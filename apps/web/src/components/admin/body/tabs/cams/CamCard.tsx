import { MAX_CAMERA_NOTE_CHARS, windDirToCompass } from '@skating/core';
import { Fragment, type ReactElement, type ReactNode, type RefObject, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/kit/alert-dialog';
import { Button } from '@/components/kit/button';
import { FactList } from '@/components/kit/fact-list';
import { Field, FieldLabel, Input } from '@/components/kit/input';
import { InsetCard, InsetCardFoot } from '@/components/kit/inset-card';
import { Kbd } from '@/components/kit/kbd';
import { Section } from '@/components/kit/section-slug';
import { CamPicture } from '../../../cams/CamPicture';
import { standingOf } from '../../../cams/camStanding';
import type { StaffCam } from '../../../cams/camTypes';
import {
  dayWords,
  HIDDEN_WORDS,
  OWNER_NO_WORDS,
  PERMISSION_WORDS,
  placedWords,
} from '../../../cams/camWords';
import type { CheckNow } from '../../../cams/checkNow';
import { useCameraClock } from '../../../cams/useCameraClock';
import { dayMonthYear, isoDay } from '../../../shell/timeWords';
import { useTabKeys } from '../../frame/tabKeys';
import { ReasonAsk } from '../access/ReasonAsk';
import { TabBody } from '../tabParts';
import { OVER_TAB } from './CamForm';
import { dayAt } from './camDraft';
import { flagWords, seesWords, troubleDetail, troubleWords } from './camsModel';

/** What can be done to a camera here. Each answers whether it landed; its receipt or refusal is a toast. */
export interface CamActions {
  edit: () => void;
  ownersYes: (note: string, at: number) => Promise<boolean>;
  unhide: () => Promise<boolean>;
  sayOff: () => Promise<boolean>;
  sayOn: () => Promise<boolean>;
  remove: () => Promise<boolean>;
}

/** One camera: what it shows, where it stands, why we may show it, and everything staff can do to it. */
export function CamCard({
  cam,
  now,
  check,
  pane,
  placeLink,
  takeDown,
  actions,
  player,
  onBack,
}: {
  cam: StaffCam;
  now: number;
  check: CheckNow;
  pane: RefObject<HTMLElement | null>;
  /** The way to its place on the map, as a link. */
  placeLink: ReactElement;
  /** *Take it down* and *Hide it completely*. */
  takeDown: ReactNode;
  /** Absent for a viewer who can only look. */
  actions?: CamActions | undefined;
  player?: ((videoId: string) => ReactNode) | undefined;
  onBack: () => void;
}) {
  const { camera } = cam;
  const at = useCameraClock(now, cam.servedAt);
  const day = dayWords(cam);
  const { ownerNo, hidden, saidOff, permission, pin, direction, privateHome } = camera;
  const [asking, setAsking] = useState<'yes' | 'remove' | null>(null);
  const [sending, setSending] = useState(false);
  const [yesOn, setYesOn] = useState(() => isoDay(now));
  // An owner's "no" and a hidden camera are where we remember what not to show.
  const removable = ownerNo === undefined && hidden === undefined;
  const run = async (act: () => Promise<boolean>) => {
    if (sending) return false;
    setSending(true);
    const landed = await act();
    setSending(false);
    return landed;
  };
  const idle = actions !== undefined && asking === null && !sending;
  const onOff = saidOff === undefined ? actions?.sayOff : actions?.sayOn;
  // Where skaters only get a link, nobody but staff can say it's off. Coming back on is always theirs to say.
  const mayOnOff = saidOff !== undefined || (hidden === undefined && standingOf(camera) !== 'play');
  useTabKeys(pane, [
    { key: 'E', run: () => actions?.edit(), enabled: idle },
    { key: 'B', run: () => setAsking('yes'), enabled: idle && ownerNo !== undefined },
    {
      key: 'U',
      run: () => actions && void run(actions.unhide),
      enabled: idle && hidden !== undefined,
    },
    { key: 'O', run: () => onOff && void run(onOff), enabled: idle && mayOnOff },
    { key: 'R', run: () => setAsking('remove'), enabled: idle && removable },
  ]);

  const nameOf = (id: string) => cam.people.find((p) => p.userId === id)?.displayName ?? null;
  const by = (id: string | undefined) => (id === undefined ? 'staff' : (nameOf(id) ?? 'staff'));
  const wrong = [
    ...cam.troubles
      .filter((t) => t.endedAt === undefined)
      .map((t) => ({ says: troubleWords(t), detail: troubleDetail(cam, t.trouble, at) })),
    ...(cam.openFlags > 0 ? [{ says: flagWords(cam.openFlags), detail: null }] : []),
  ];
  const button = (label: string, key: string, press: () => void) => (
    <Button size="sm" disabled={sending} onClick={press}>
      {label}
      <Kbd variant="dim" aria-hidden="true">
        {key}
      </Kbd>
    </Button>
  );
  const close = (open: boolean) => {
    if (!open) setAsking(null);
  };

  return (
    <InsetCard
      data-slot="cam-card"
      back="Back to lake cams"
      onBack={onBack}
      className={OVER_TAB}
      foot={
        actions && (
          <InsetCardFoot
            className="h-auto min-h-(--space-14) flex-wrap py-(--space-2_5)"
            end={removable ? button('Remove', 'R', () => setAsking('remove')) : undefined}
          >
            {button('Edit', 'E', actions.edit)}
            {ownerNo !== undefined && button('Bring it back', 'B', () => setAsking('yes'))}
            {hidden !== undefined && button('Unhide it', 'U', () => void run(actions.unhide))}
            {mayOnOff &&
              (saidOff === undefined
                ? button('It’s off', 'O', () => void run(actions.sayOff))
                : button('It’s on again', 'O', () => void run(actions.sayOn)))}
          </InsetCardFoot>
        )
      }
    >
      <TabBody className="pb-(--space-8)">
        <div className="flex min-w-0 flex-col gap-(--space-1_5)">
          <h2 className="m-0 text-title leading-tight font-semibold text-fg">{cam.name}</h2>
          {(camera.place ?? camera.ownerName) !== undefined && (
            <p className="m-0 text-row leading-snug text-fg2">
              {[camera.place, camera.ownerName].filter((w) => w !== undefined).join(' · ')}
            </p>
          )}
        </div>
        <CamPicture cam={cam} now={now} check={check} {...(player !== undefined && { player })} />
        <FactList
          rows={[
            { label: 'Showing', value: seesWords(cam, at) },
            ...(day === null ? [] : [{ label: 'Day back', value: day }]),
            ...(wrong.length > 0
              ? [
                  {
                    label: 'Wrong',
                    value: wrong.map(({ says, detail }) => (
                      <Fragment key={says}>
                        <span className="text-warn">{says}</span>
                        {detail !== null && <Small>{detail}</Small>}
                      </Fragment>
                    )),
                  },
                ]
              : []),
            ...(cam.saysBack ? [{ label: 'From skaters', value: 'One says it’s back' }] : []),
            ...(ownerNo !== undefined
              ? [
                  {
                    label: 'Taken down',
                    value: (
                      <>
                        <span>{OWNER_NO_WORDS[ownerNo.how]}</span>
                        <Small>{`${dayMonthYear(ownerNo.at)}, by ${by(ownerNo.recordedByUserId)}`}</Small>
                        {ownerNo.note !== undefined && <Small>{ownerNo.note}</Small>}
                      </>
                    ),
                  },
                ]
              : []),
            ...(hidden !== undefined
              ? [
                  {
                    label: 'Hidden',
                    value: (
                      <>
                        <span>{HIDDEN_WORDS[hidden.reason]}</span>
                        <Small>{`${dayMonthYear(hidden.at)}, by ${by(hidden.byUserId)}`}</Small>
                        {hidden.note !== undefined && <Small>{hidden.note}</Small>}
                      </>
                    ),
                  },
                ]
              : []),
            ...(saidOff !== undefined
              ? [
                  {
                    label: 'Said off',
                    value: `${dayMonthYear(saidOff.at)}, by ${by(saidOff.byUserId)}`,
                  },
                ]
              : []),
            {
              label: 'Allowed',
              value:
                permission === undefined ? (
                  'Nobody has looked yet'
                ) : (
                  <>
                    <span>{PERMISSION_WORDS[permission.basis]}</span>
                    <Small>{`Looked on ${dayMonthYear(permission.lookedAt)}`}</Small>
                    {permission.evidence !== undefined && <Small>{permission.evidence}</Small>}
                  </>
                ),
            },
            {
              label: 'Place',
              value: (
                <>
                  <span>
                    {privateHome === true
                      ? 'At somebody’s home, so it gets no pin'
                      : pin === undefined
                        ? 'No pin yet'
                        : placedWords(pin.placed, nameOf)}
                  </span>
                  {direction !== undefined && (
                    <Small>{`Looks ${windDirToCompass(direction.bearingDeg)}`}</Small>
                  )}
                  {privateHome !== true && (
                    <span className="pt-(--space-1)">
                      <Button
                        variant="link"
                        size="xs"
                        role="link"
                        nativeButton={false}
                        render={placeLink}
                      >
                        {pin === undefined
                          ? 'Place it'
                          : cam.notCheckedYet
                            ? 'Check its place'
                            : 'Move it'}
                      </Button>
                    </span>
                  )}
                </>
              ),
            },
            ...(camera.toConfirm !== undefined
              ? [{ label: 'To settle', value: camera.toConfirm }]
              : []),
            ...(camera.notes !== undefined ? [{ label: 'Notes', value: camera.notes }] : []),
          ]}
        />
        {actions !== undefined && !(ownerNo !== undefined && hidden !== undefined) && (
          <Section title="Taking it down">{takeDown}</Section>
        )}
      </TabBody>
      {actions !== undefined && (
        <>
          <ReasonAsk
            open={asking === 'yes'}
            onOpenChange={close}
            title={`Bring back ${cam.name}`}
            description="Only its owner’s yes does this."
            confirm="Bring it back"
            label="How they told us · staff only"
            maxLength={MAX_CAMERA_NOTE_CHARS}
            ready={yesOn !== ''}
            extra={
              <Field>
                <FieldLabel>They said yes on</FieldLabel>
                <Input
                  type="date"
                  className="w-auto self-start font-(family-name:--family-mono)"
                  value={yesOn}
                  onChange={(e) => setYesOn(e.currentTarget.value)}
                />
              </Field>
            }
            onConfirm={(note) => actions.ownersYes(note, dayAt(yesOn, Date.now()))}
          />
          <AlertDialog open={asking === 'remove'} onOpenChange={close}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{`Remove ${cam.name}`}</AlertDialogTitle>
                <AlertDialogDescription>
                  For one that should never have been here. We forget everything about it, and it
                  can’t be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  destructive
                  waiting={sending}
                  onClick={async () => {
                    if (await run(actions.remove)) setAsking(null);
                  }}
                >
                  Remove it
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      )}
    </InsetCard>
  );
}

function Small({ children }: { children: string }) {
  return <span className="text-assist leading-snug wrap-anywhere text-fg2">{children}</span>;
}
