import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowUpRightFromSquare,
  faCamera,
  faDiamondTurnRight,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/sharp-light-svg-icons';
import {
  ACCESS_ALERT_REASONS,
  ACCESS_PROBLEM_CHOICE_LABELS,
  type AccessAlertReason,
  type AccessAlertVerdict,
  accessAlertVoteControls,
  accessReasonNeedsNote,
  describePostedAccess,
  describePostedAccessNow,
  groupFindings,
  launchesOnMapWords,
  MAX_ACCESS_PHOTOS,
  midSentence,
  POSTED_ACCESS_TIMEZONE,
  postedAccessStateAt,
} from '@skating/core';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/kit/alert-dialog';
import { Badge } from '@/components/kit/badge';
import { Button, buttonVariants } from '@/components/kit/button';
import { Field, FieldLabel } from '@/components/kit/input';
import { PhotoThumbButton, PhotoViewer } from '@/components/kit/photo-viewer';
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/kit/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/kit/select';
import { Textarea } from '@/components/kit/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { cn } from '@/lib/utils';

import type { FlagPhoto } from '../../panels/FlagDialog';
import { usePhotoViewer } from '../../usePhotoViewer';
import { TermList } from '../AboutTab';
import type {
  AccessAlertModel,
  DerivedPutInModel,
  PostedTarget,
  PutInCardModel,
} from './accessModel';

/**
 * The Getting there tab's views, props only (board 1.8). One card per put-in: what to do, how far
 * the walk is (kept apart from any drive), what the signs say, what's at the lot, the live access
 * alerts with their votes, the photos, and directions. The card's corner button reports an access
 * problem (its popover opens from it); the full-width button at its foot is directions.
 *
 * Nothing on a card says the ice is reachable or safe (D3) — a way in is a fact about land.
 */

type Container = { container?: HTMLElement | null | undefined };

const portal = (container: HTMLElement | null | undefined) =>
  container !== undefined && container !== null ? { container } : {};

// ── Posted rules ──────────────────────────────────────────────────────────────────────────────

/**
 * Re-render once a minute so "Closed now · opens 6:42 AM" doesn't go stale in an open tab. Every
 * value it drives is rendered to the minute; no interval at all without a rule.
 */
function useMinuteTick(active: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [active]);
  return nowMs;
}

/**
 * What a sign says and what it means right now — the rule (verifiable against the sign) over its
 * consequence at this minute. Core's words (`describePostedAccess`, `describePostedAccessNow`).
 * It annotates and never suppresses: nothing here disables anything.
 */
export function PostedLines({
  targets,
  nowMs,
}: {
  targets: readonly PostedTarget[];
  nowMs?: number;
}) {
  const ruled = targets.filter((t) => t.rule !== undefined);
  const tick = useMinuteTick(ruled.length > 0 && nowMs === undefined);
  const now = nowMs ?? tick;
  const lines = ruled.flatMap((t) => {
    // biome-ignore lint/style/noNonNullAssertion: filtered above.
    const rule = t.rule!;
    const described = describePostedAccess(rule);
    if (!described) return [];
    const state = postedAccessStateAt(rule, {
      nowMs: now,
      lat: t.coord.lat,
      lon: t.coord.lng,
      timeZone: POSTED_ACCESS_TIMEZONE,
    });
    return [
      {
        described,
        now: describePostedAccessNow(state, POSTED_ACCESS_TIMEZONE),
        closed: !state.open,
        permit: rule.permitRequired === true,
      },
    ];
  });
  if (lines.length === 0) return <span className="text-fg2">No posted rules on file</span>;
  return (
    <span className="flex flex-col gap-(--space-1)">
      {lines.map((l, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the launch's sign, then its lot's — fixed order.
        <span key={i} className="flex flex-col">
          <span className={cn(l.permit ? 'text-warn' : 'text-fg1')}>{l.described}</span>
          {l.now && <span className={cn(l.closed ? 'text-warn' : 'text-fg')}>{l.now}</span>}
        </span>
      ))}
    </span>
  );
}

// ── Alerts ────────────────────────────────────────────────────────────────────────────────────

/**
 * What someone found at this launch or its lot, with the community's two answers. Confirming
 * resets its clock; two "It's open" resolve it — being wrong about a gate costs a drive either way.
 * "Walk in", "Plowed trail" and "Worth knowing" keep nobody out, so they are a plain note with answers that
 * fit (D609, D620).
 * A moderator's pinned alert takes no votes, except its own author's "It's open".
 */
export function AccessAlertBox({
  alert,
  busy,
  error,
  said,
  onVote,
  onRetract,
  takeBack,
  noteBelow = false,
}: {
  alert: AccessAlertModel;
  busy: boolean;
  error: string | null;
  /** The answer they've given while this is open: its button reads as pressed. The other changes it. */
  said?: AccessAlertVerdict | undefined;
  onVote: ((verdict: AccessAlertVerdict) => void) | null;
  /** A moderator's retract ("this never existed"); `null` for everyone else. */
  onRetract: (() => void) | null;
  /** *Take it back*, on its author's own. */
  takeBack?: ReactNode;
  /** One report found this and more here, and its line is said once under the last of them. */
  noteBelow?: boolean;
}) {
  const votes = onVote ? accessAlertVoteControls(alert) : { stillBlocked: false, open: false };
  const plain = alert.finding === 'note';
  const answer = (verdict: AccessAlertVerdict) => ({
    'aria-pressed': said === verdict,
    // Under the mouse that pressed it too, where a button has no outline.
    className: cn(said === verdict && 'text-fg inset-ring-fg lit:inset-ring-fg'),
    // It keeps the focus while it's sent, so what it became is read out.
    disabled: busy,
    focusableWhenDisabled: true,
  });
  return (
    <div
      data-slot="access-alert"
      data-finding={alert.finding}
      className={cn(
        'flex flex-col gap-(--space-2_5) border-0 border-l-2 border-solid px-(--space-3) py-(--space-2_5)',
        plain ? 'border-line2 bg-raise' : 'border-warn bg-warn-wash',
      )}
    >
      <p className="m-0 text-row text-fg1 [text-wrap:pretty]">
        <span className={cn('font-semibold', plain ? 'text-fg' : 'text-warn')}>{alert.reason}</span>{' '}
        — {alert.when}
        {alert.official && <span className="text-fg2"> · confirmed by a moderator</span>}
      </p>
      {alert.note && !noteBelow && <AccessNote>{alert.note}</AccessNote>}
      {(votes.stillBlocked || votes.open || onRetract || takeBack) && (
        <div
          className={cn(
            'flex flex-wrap gap-(--space-2)',
            // Three of them: closer, as a phone's tabs are, so the third isn't left on a line by itself.
            takeBack != null &&
              '[&_button]:px-(--space-1_5) [&_button]:tracking-normal max-[24rem]:[&_button]:px-(--space-1)',
          )}
        >
          {onVote && votes.stillBlocked && (
            <Button
              size="sm"
              {...answer('still_blocked')}
              data-attr="access-alert-still-blocked"
              onClick={() => onVote('still_blocked')}
            >
              {alert.answers.holds}
            </Button>
          )}
          {/* A pin takes no votes — except its author's own "it's open" (D248). */}
          {onVote && votes.open && (
            <Button
              size="sm"
              {...answer('open')}
              data-attr="access-alert-open"
              onClick={() => onVote('open')}
            >
              {alert.answers.over}
            </Button>
          )}
          {onRetract && (
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              data-attr="access-alert-retract"
              onClick={onRetract}
            >
              Retract
            </Button>
          )}
          {takeBack}
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-assist text-warn">
          {error}
        </p>
      )}
    </div>
  );
}

const AccessNote = ({ children }: { children: ReactNode }) => (
  <p className="m-0 text-assist text-fg2 [text-wrap:pretty]">{children}</p>
);

/** Over the cards, where the lake has more launches than one answer holds: the count above is of these. */
export function PutInsOnMap({ leftOut }: { leftOut: number | undefined }) {
  const words = launchesOnMapWords(leftOut);
  return words === undefined ? null : (
    <p data-slot="put-ins-on-map" className="m-0 text-assist text-fg2">
      {words}
    </p>
  );
}

/**
 * What's been found at one launch and its lot, or at a lot by itself. What one report found together stands
 * together, each with its own answers, and what it wrote is under the last of them (D742): it was in every
 * box, so a report of four conditions said the same line four times.
 */
export function AccessFindings({
  alerts,
  children,
}: {
  alerts: readonly AccessAlertModel[];
  /** One finding's box. `noteBelow` when its line is said under the group. */
  children: (alert: AccessAlertModel, noteBelow: boolean) => ReactNode;
}) {
  return groupFindings(alerts).map(({ note, findings }) => {
    const together = findings.length > 1;
    const boxes = findings.map((finding) => children(finding, together));
    if (!together) return boxes;
    return (
      <div
        key={findings[0]?.id}
        data-slot="access-findings"
        className="flex flex-col gap-(--space-1)"
      >
        {boxes}
        <div className="border-0 border-l-2 border-solid border-line2 bg-raise px-(--space-3) py-(--space-2_5)">
          <AccessNote>{note}</AccessNote>
        </div>
      </div>
    );
  });
}

/** What becomes of the words with a finding that's taken back: one line goes with everything a report found. */
const TAKE_BACK_NOTE = {
  alone: 'What you wrote goes too, unless something else on your report still has it.',
  shared: 'What you wrote stays with the other things you found, and goes with the last of them.',
} as const;

/**
 * The author takes down what they said of a launch or a lot, without saying it's open: they may not have
 * been back. Asked first, since nothing brings it back.
 */
export function TakeBackAccess({
  reason,
  over,
  note,
  onTakeBack,
  container,
}: Container & {
  /** What it says, as the box heads it: "Icy lot". */
  reason: string;
  /** The answer beside it that says it has cleared, as its button reads: "It’s open". */
  over: string;
  /** What they wrote, and whether it's said under a group of their findings. None with nothing written. */
  note?: 'alone' | 'shared' | undefined;
  /** Resolves `true` once it's down; `false` when it wasn't, which a toast has said. */
  onTakeBack: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        data-attr="access-alert-take-back"
        aria-label={`Take it back: ${reason}`}
        render={<Button size="sm" />}
      >
        Take it back
      </AlertDialogTrigger>
      <AlertDialogContent {...portal(container)}>
        <AlertDialogHeader>
          <AlertDialogTitle>Take this off the lake’s page?</AlertDialogTitle>
          <AlertDialogDescription>
            It comes off your report too, if that’s where you said it, and you can’t bring it back.{' '}
            {note !== undefined && `${TAKE_BACK_NOTE[note]} `}
            If it was true and has cleared since, “{over}” tells people more.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel />
          <AlertDialogAction
            destructive
            loading={busy}
            onClick={async () => {
              setBusy(true);
              const down = await onTakeBack();
              setBusy(false);
              if (down) setOpen(false);
            }}
          >
            Take it back
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ── Photos ────────────────────────────────────────────────────────────────────────────────────

export interface AccessPhotoModel {
  id: string;
  /** The photo's own id, where this reader can flag it: `id` is its place at this launch. */
  flagId?: string;
  thumbUrl: string | null;
  /** The full photo; `null` when only its thumbnail is left. */
  url: string | null;
  /** The server would let this viewer take it down: their own, or any for a moderator. */
  canRemove: boolean;
}

/**
 * A photo's tile, and *Add*'s. Big enough to tell one dirt road from another, and for a press on the
 * photo to land on the photo: *Remove* takes a press well outside its corner, and asks nothing.
 */
const TILE = 'h-21 w-28';

/**
 * Photos of a launch — "is this the right dirt road?" Infrastructure, not conditions, so they
 * outlive the season. One opens full size, under the launch's own name. The Add tile picks files; up to {@link MAX_ACCESS_PHOTOS} per access point.
 */
export function AccessPhotoStrip({
  name,
  photos,
  uploading,
  error,
  onAdd,
  onRemove,
  flag,
}: {
  name: string;
  photos: readonly AccessPhotoModel[];
  uploading: boolean;
  error: string | null;
  onAdd: ((files: FileList) => void) | null;
  onRemove: ((id: string) => void) | null;
  /** Flags somebody else's, from the viewer. Absent signed out. */
  flag?: FlagPhoto | undefined;
}) {
  const input = useRef<HTMLInputElement>(null);
  const room = photos.length < MAX_ACCESS_PHOTOS;
  // One whose thumbnail file is gone has nothing to press, so it isn't counted; it can be removed.
  const shown = photos.flatMap((photo) =>
    photo.thumbUrl === null
      ? []
      : [
          {
            id: photo.id,
            thumb: photo.thumbUrl,
            src: photo.url ?? photo.thumbUrl,
            caption: name,
            ...(flag !== undefined && photo.flagId !== undefined
              ? { action: flag(photo.flagId) }
              : {}),
          },
        ],
  );
  const { open, viewer } = usePhotoViewer(shown);
  return (
    <div data-slot="access-photos" className="flex flex-col gap-(--space-2)">
      <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase max-md:leading-snug">
        Photos — {name}
      </span>
      {/* The gap is as wide as *Remove* reaches, so none of it is over the next photo. */}
      <ul className="m-0 flex list-none flex-wrap gap-(--space-3) p-0">
        {photos.map((photo) => {
          const index = shown.findIndex((s) => s.id === photo.id);
          const thumb = shown[index];
          return (
            <li key={photo.id} className={cn('relative', TILE)}>
              {thumb ? (
                <PhotoThumbButton
                  photo={thumb}
                  index={index}
                  count={shown.length}
                  onOpen={open}
                  attr="access-photo"
                />
              ) : (
                <div className="size-full border border-solid border-line bg-raise" />
              )}
              {onRemove && photo.canRemove && (
                <Button
                  variant="bare"
                  size="icon-xs"
                  aria-label="Remove photo"
                  className="absolute top-0 right-0 bg-panel"
                  onClick={() => onRemove(photo.id)}
                >
                  <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
                </Button>
              )}
            </li>
          );
        })}
        {onAdd && room && (
          <li>
            <button
              type="button"
              data-attr="access-photo-add"
              aria-busy={uploading || undefined}
              disabled={uploading}
              onClick={() => input.current?.click()}
              className={cn(
                TILE,
                'flex cursor-pointer flex-col items-center justify-center gap-(--space-1) rounded-control',
                'border border-dashed border-line2 bg-transparent text-fg2 outline-none',
                'text-kick leading-none font-semibold tracking-label uppercase',
                'hover:text-fg focus-visible:shadow-focus disabled:cursor-progress',
              )}
            >
              <FontAwesomeIcon icon={faCamera} aria-hidden="true" className="h-[1.1em]" />
              {uploading ? 'Adding' : 'Add'}
            </button>
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              hidden
              aria-label={`Add photos of ${name}`}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) onAdd(e.target.files);
                e.target.value = '';
              }}
            />
          </li>
        )}
      </ul>
      <PhotoViewer photos={shown} {...viewer} />
      {!room && (
        <p className="m-0 text-assist text-fg3">
          {MAX_ACCESS_PHOTOS} photos is the limit for one access point.
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-assist text-warn">
          {error}
        </p>
      )}
    </div>
  );
}

// ── Directions ────────────────────────────────────────────────────────────────────────────────

export function DirectionsLink({
  directions,
  onOpen,
  container,
}: {
  directions: PutInCardModel['directions'];
  onOpen: () => void;
} & Container) {
  const link = (
    <Tooltip>
      <TooltipTrigger
        render={
          <a
            href={directions.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onOpen}
            data-attr={`directions-${directions.target === 'parking' ? 'parking' : 'put-in'}`}
            className={cn(buttonVariants({ size: 'sm' }), 'w-full')}
          />
        }
      >
        <FontAwesomeIcon icon={faDiamondTurnRight} aria-hidden="true" className="h-[1.05em]" />
        {directions.label}
        <FontAwesomeIcon
          icon={faArrowUpRightFromSquare}
          aria-hidden="true"
          className="h-[0.85em] text-fg2"
        />
        <span className="sr-only">(opens in a new tab)</span>
      </TooltipTrigger>
      <TooltipContent {...portal(container)}>{directions.tip}</TooltipContent>
    </Tooltip>
  );
  if (directions.approximate !== true) return link;
  return (
    <div className="flex flex-col gap-(--space-1_5)">
      {link}
      {/* Someone is about to drive there: a finger hears this without a hover. */}
      <p className="m-0 hidden text-assist text-fg3 pointer-coarse:block">
        The spot is approximate.
      </p>
    </div>
  );
}

// ── Report an access problem ──────────────────────────────────────────────────────────────────

/**
 * The quick path for an access problem: a popover from the card's corner button, to the right of
 * it (over the map). The reasons are the blocking kinds — core's `ACCESS_ALERT_REASONS`. None is picked
 * for them, so a note alone never posts "Not plowed", and *Something else* asks for the note (D620).
 */
export function AccessProblemPopover({
  putInName,
  onPost,
  defaultOpen = false,
  container,
}: {
  putInName: string;
  onPost: ((reason: AccessAlertReason, note: string | undefined) => Promise<unknown>) | null;
  defaultOpen?: boolean;
} & Container) {
  const [open, setOpen] = useState(defaultOpen);
  const [reason, setReason] = useState<AccessAlertReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();
  const items = ACCESS_PROBLEM_CHOICE_LABELS;
  const noteNeeded = reason !== null && accessReasonNeedsNote(reason);

  const post = () => {
    if (!onPost || reason === null) return;
    setBusy(true);
    setError(null);
    onPost(reason, note.trim() || undefined)
      .then(() => {
        setOpen(false);
        setReason(null);
        setNote('');
      })
      .catch(() => setError('Could not send that. Try again.'))
      .finally(() => setBusy(false));
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  size="icon-sm"
                  aria-label={`Report an access problem at ${midSentence(putInName)}`}
                  data-attr="access-problem-open"
                  disabled={onPost === null}
                  className={cn('shrink-0', open && 'inset-ring-fg text-fg')}
                />
              }
            />
          }
        >
          <FontAwesomeIcon icon={faTriangleExclamation} aria-hidden="true" className="h-[1em]" />
        </TooltipTrigger>
        <TooltipContent {...portal(container)}>Report an access problem</TooltipContent>
      </Tooltip>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={12}
        className="w-[21rem]"
        {...portal(container)}
      >
        <div className="flex flex-col gap-(--space-3_5) p-(--space-4)">
          <div className="flex items-start gap-(--space-3)">
            <div className="flex min-w-0 flex-1 flex-col gap-(--space-2)">
              <PopoverTitle>Report an access problem</PopoverTitle>
              <PopoverDescription>{putInName}</PopoverDescription>
            </div>
            <PopoverClose render={<Button variant="bare" size="icon-xs" aria-label="Close" />}>
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
            </PopoverClose>
          </div>
          <Field>
            <FieldLabel>What’s the problem?</FieldLabel>
            <Select
              items={items}
              value={reason}
              onValueChange={(v) => v && setReason(v as AccessAlertReason)}
            >
              <SelectTrigger aria-label="What’s the problem?" data-attr="access-problem-reason">
                <SelectValue placeholder="Pick one" />
              </SelectTrigger>
              <SelectContent {...portal(container)}>
                {ACCESS_ALERT_REASONS.map((r) => (
                  <SelectItem key={r} value={r}>
                    {ACCESS_PROBLEM_CHOICE_LABELS[r]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <div className="flex flex-col gap-(--space-1_5)">
            <label
              htmlFor={noteId}
              className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
            >
              Note
            </label>
            <Textarea
              id={noteId}
              rows={2}
              value={note}
              required={noteNeeded}
              placeholder={
                noteNeeded ? 'Say what it is (required)' : 'Anything else worth knowing (optional)'
              }
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {error && (
            <p role="alert" className="m-0 text-assist text-warn">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-(--space-2)">
            <PopoverClose render={<Button size="sm" />}>Cancel</PopoverClose>
            <Button
              size="sm"
              variant="primary"
              loading={busy}
              disabled={reason === null || (noteNeeded && note.trim() === '')}
              data-attr="access-problem-post"
              onClick={post}
            >
              Post
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ── The cards ─────────────────────────────────────────────────────────────────────────────────

/** The put-in mark, as the map draws it: an accent square with a dark center, on the ground. */
function PutInMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 22 22" className="mt-px size-[1.375rem] shrink-0">
      <rect x="2" y="2" width="18" height="18" className="fill-bg" />
      <rect x="4" y="4" width="14" height="14" className="fill-acc" />
      <circle cx="11" cy="11" r="2.6" className="fill-bg" />
    </svg>
  );
}

/** A card's frame: square, a hairline; the recommended way in carries the accent edge. */
function CardFrame({
  label,
  recommended = false,
  children,
}: {
  label: string;
  recommended?: boolean;
  children: ReactNode;
}) {
  return (
    <article
      aria-label={label}
      data-slot="put-in-card"
      data-recommended={recommended || undefined}
      className={cn(
        'flex flex-col gap-(--space-3) border border-solid border-line p-(--space-3_5)',
        recommended && 'border-line2 shadow-[inset_2px_0_0_var(--acc)]',
      )}
    >
      {children}
    </article>
  );
}

function CardHead({ name, sub, action }: { name: string; sub: string; action?: ReactNode }) {
  return (
    <div className="flex items-start gap-(--space-3)">
      <PutInMark />
      <div className="flex min-w-0 flex-1 flex-col gap-(--space-0_5)">
        <h3 className="m-0 text-row font-medium text-fg">{name}</h3>
        <p className="m-0 text-assist text-fg2">{sub}</p>
      </div>
      {action}
    </div>
  );
}

export function PutInCard({
  card,
  problem,
  alerts,
  photos,
  onDirections,
  nowMs,
  container,
}: {
  card: PutInCardModel;
  /** The corner button and its popover. */
  problem: ReactNode;
  /** The live alerts, already connected. */
  alerts: ReactNode;
  /** The photo strip, already connected (or nothing). */
  photos: ReactNode;
  onDirections: () => void;
  /** Holds the posted rules' clock (stories). */
  nowMs?: number;
} & Container) {
  const facts = [
    ...(card.approach && !card.hikeIn ? [{ term: 'Approach', value: card.approach }] : []),
    {
      term: 'Posted',
      value: <PostedLines targets={card.posted} {...(nowMs !== undefined ? { nowMs } : {})} />,
    },
    { term: 'Here', value: card.here ?? 'No parking on file' },
  ];
  return (
    <CardFrame label={card.name} recommended={card.recommended}>
      <CardHead name={card.name} sub={card.sub} action={problem} />
      {card.lede && <p className="m-0 text-row text-fg1 [text-wrap:pretty]">{card.lede}</p>}
      {card.hikeIn && (
        // The walk stays its own line: a 55-minute drive and a 25-minute walk are never summed.
        <div data-slot="hike-in" className="flex flex-wrap items-center gap-(--space-2_5)">
          <Badge tone="warn">Hike-in</Badge>
          {card.approach && <span className="text-assist text-fg2">{card.approach}</span>}
        </div>
      )}
      <TermList rows={facts} />
      {alerts}
      {photos}
      <DirectionsLink directions={card.directions} onOpen={onDirections} container={container} />
    </CardFrame>
  );
}

/** A spot known only from reports: no row, so nothing to report against or photograph. */
export function DerivedPutInCard({
  model,
  onDirections,
  container,
}: {
  model: DerivedPutInModel;
  onDirections: () => void;
} & Container) {
  return (
    <CardFrame label={model.name}>
      <CardHead name={model.name} sub={model.sub} />
      <DirectionsLink directions={model.directions} onOpen={onDirections} container={container} />
    </CardFrame>
  );
}

/** A lot no launch names — parking that serves the lake on its own. */
export function ParkingRow({
  name,
  line,
  alerts,
  directions,
  onDirections,
  container,
}: {
  name: string;
  line: string | null;
  /** The live alerts, already connected. */
  alerts?: ReactNode;
  directions: PutInCardModel['directions'];
  onDirections: () => void;
} & Container) {
  return (
    <li
      data-slot="parking-row"
      className="flex flex-col gap-(--space-2) border-0 border-b border-solid border-line py-(--space-3) last:border-b-0"
    >
      <span className="text-row font-medium text-fg">{name}</span>
      {line !== null && <span className="text-assist text-fg2">{line}</span>}
      {alerts}
      <DirectionsLink directions={directions} onOpen={onDirections} container={container} />
    </li>
  );
}

export { PutInMark };
