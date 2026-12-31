import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowRotateLeft,
  faArrowRotateRight,
  faCamera,
  faCheck,
  faChevronDown,
  faMinus,
  faPlus,
  faXmark,
} from '@fortawesome/sharp-light-svg-icons';
import {
  DUPLICATE_NUDGE_CONFIRM,
  HAZARD_TYPE_LABELS,
  HAZARD_TYPE_PRESETS,
  HAZARD_TYPES,
  type HazardType,
  isPassageMarker,
  shoreBandRefusalText,
} from '@skating/core';
import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/kit/button';
import { InfoTip } from '@/components/kit/info-tip';
import { Note } from '@/components/kit/note';
import { Textarea } from '@/components/kit/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/kit/tooltip';
import { useUnits } from '@/lib/units';
import { useCoarsePointer } from '@/lib/useCoarsePointer';
import { cn } from '@/lib/utils';
import type { HazardDraft, HazardDrawKind } from '@/stores/hazardDraftStore';

import type { Phase } from '../sheet/GooglePhotos';
import { useSheetPhone } from '../sheet/sheetLayout';
import { useHoldStill } from '../sheet/useHoldStill';
import { INK_PRIMARY } from '../styles';
import {
  adjustLine,
  DRAW_KIND_LABELS,
  drawKindsFor,
  drawnPoints,
  postBlocker,
  postDistinctLabel,
  postLabel,
  replaceLabel,
  shoreFlipTip,
  shoreTip,
  shoreToggleLabel,
  sizeCopy,
  stepOf,
  stretchLine,
  whereLine,
} from './hazardFlowModel';
import { useMeantPress } from './useMeantPress';

/** A row or a chip a finger can land on; a mouse keeps the board's own height. */
const TOUCH_ROW = 'pointer-coarse:min-h-11';

/**
 * The hazard flow's screen (boards 3.1–3.8), Convex-free: one column of questions that fills in as
 * it goes — what you saw, where it is, how big, photos and a note — with Post at the foot. The map
 * is the "where": while it's listening, the Where question carries the brackets and everything
 * else steps back. `HazardFlow` connects it.
 *
 * Copy records what a person saw; nothing on this screen says or implies that ice is safe (D3).
 */

export interface PhotoPreview {
  id: string;
  url: string;
  name: string;
}

export interface NudgeView {
  text: string;
  /** Neither answer: back to the hazard being drawn. */
  onBack: () => void;
}

export interface HazardFlowViewProps {
  draft: HazardDraft;
  /** What's drawn is wholly off the lake (D508). */
  offLake?: boolean;
  /** The bay the whole of it is in, by name. */
  bay?: string | null;
  /** The ridge or crack a crossing stands on, as it's called in a sentence. */
  crossed?: string | null;
  /** A crossing from longer ago than one stays on the map (`isCrossingTooOld`). */
  crossingTooOld?: boolean;
  /** Why the time they saw it can't be posted (`seenRefusal`). */
  seenRefused?: 'too_old' | 'in_future' | null;
  /** *When did you see it?*, for a hazard of its own. One in a report goes by the report's day. */
  when?: ReactNode;
  photos: readonly PhotoPreview[];
  /** *From Google Photos*, where it's offered, and its line while a pick is on. */
  googlePhotos?: ReactNode;
  /** How far a pick at Google has got. Post waits for one, since its photos would miss the hazard. */
  picking?: Phase;
  /** How many photos a restored draft had that didn't come back (`0` hides the note). */
  lostPhotos: number;
  nudge: NudgeView | null;
  error: string | null;
  submitting: boolean;
  /** A portal container for the tooltips (a story's themed quad); the body when absent. */
  container?: HTMLElement | null;
  onChooseType: (type: HazardType) => void;
  onClearType: () => void;
  onChooseDrawKind: (kind: HazardDrawKind) => void;
  onStopPlacing: () => void;
  /** Is there a step in the drawing to take back, and one to put back? */
  undoable: boolean;
  /** What was drawn is gone, and *Undo* has it. */
  cleared?: boolean;
  redoable: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFlipShore: () => void;
  onResize: (direction: 1 | -1) => void;
  onNoteChange: (note: string) => void;
  onAddPhotos: (files: File[]) => void;
  onRemovePhoto: (id: string) => void;
  onConfirmNearby: () => void;
  onFileDistinct: () => void;
  onPost: () => void;
  onCancel: () => void;
}

/** Why Post waits while photos are picked at Google, and while they come over. */
const PICKING_WORDS: Record<Phase, string | null> = {
  idle: null,
  waiting: 'You’re still picking in Google Photos. Finish there, or cancel it here',
  adding: 'Your photos are still coming over',
};

const OTHER_TYPES = HAZARD_TYPES.filter(
  (t) => !(HAZARD_TYPE_PRESETS as readonly string[]).includes(t) && !isPassageMarker(t),
);
const PASSAGE_TYPES = HAZARD_TYPES.filter((t) => isPassageMarker(t));

const PRESSABLE =
  'cursor-pointer rounded-control border border-solid border-line2 bg-transparent text-left text-fg1 outline-none transition-[background-color,border-color,color] duration-(--duration-fast) ease-standard hover:bg-lift-05 hover:text-fg focus-visible:shadow-focus disabled:cursor-default disabled:text-fg-disabled';

export function HazardFlowView(props: HazardFlowViewProps) {
  const {
    draft,
    offLake,
    crossingTooOld,
    photos,
    lostPhotos,
    nudge,
    error,
    submitting,
    container,
  } = props;
  const step = stepOf(draft);
  const placing = draft.placing;
  const stretch = stretchLine(draft, props.undoable);
  const placed = step === 'details' || step === 'confirm';
  const blocker =
    postBlocker(draft, offLake, crossingTooOld, props.seenRefused) ??
    PICKING_WORDS[props.picking ?? 'idle'];
  const heldId = useId();
  const askedId = useId();
  const press = useCoarsePointer() ? 'tap' : 'click';
  const units = useUnits();
  const phone = useSheetPhone();
  // Drawing, on a phone held either way: the questions have a strip by the map, so the one being answered comes to
  // the top of it, and the drawing's own buttons take the foot from two that can't be pressed yet.
  const drawing =
    phone && placing && (draft.drawKind === 'line' || draft.drawKind === 'area') && nudge === null;
  // Post comes up right where Done was, already lit, and the nudge's answers right where Post was.
  const asking = nudge !== null;
  const inFoot = drawing ? 'drawing' : asking ? 'asking' : 'post';
  const meant = useMeantPress(inFoot, inFoot !== 'drawing');
  // The question takes the focus as it's asked, so it's heard and its answers are the next Tab; gone
  // back from, Post has it again.
  const question = useRef<HTMLFieldSetElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const goingBack = useRef(false);
  useEffect(() => {
    if (asking) question.current?.focus();
    else if (goingBack.current)
      foot.current?.querySelector<HTMLElement>('[data-attr="hazard-post"]')?.focus();
    goingBack.current = false;
  }, [asking]);
  const where = useRef<HTMLElement>(null);
  useEffect(() => {
    if (phone && placing) where.current?.scrollIntoView?.({ block: 'start' });
  }, [phone, placing]);
  const tip = container !== undefined ? { container } : {};
  const flow = useRef<HTMLDivElement>(null);
  useHoldStill(flow);
  return (
    <div
      ref={flow}
      data-slot="hazard-flow"
      data-step={step}
      className="flex flex-col gap-(--space-4)"
    >
      {lostPhotos > 0 && (
        <Note data-slot="hazard-restored">
          Your draft is back. The {lostPhotos === 1 ? 'photo' : `${lostPhotos} photos`} you added
          didn’t come with it — add {lostPhotos === 1 ? 'it' : 'them'} again if you still have{' '}
          {lostPhotos === 1 ? 'it' : 'them'}.
        </Note>
      )}

      <Question title="What did you see?" done={draft.hazardType !== null} dim={placing}>
        {draft.hazardType ? (
          <div
            data-slot="hazard-chosen"
            className="flex items-center gap-(--space-2) rounded-control bg-fg py-(--space-1_5) ps-(--space-3) pe-(--space-1_5) text-row font-medium text-bg"
          >
            <span className="min-w-0 flex-1">{HAZARD_TYPE_LABELS[draft.hazardType]}</span>
            <Button
              variant="bare"
              size="icon-sm"
              className="bg-bg text-fg"
              aria-label="Pick a different type"
              data-attr="hazard-clear-type"
              onClick={props.onClearType}
            >
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <>
            {stretch !== null && <Note data-slot="hazard-stretch">{stretch}</Note>}
            <TypePicker onChoose={props.onChooseType} />
          </>
        )}
      </Question>

      <Question
        ref={where}
        title="Where is it?"
        done={placed}
        dim={draft.hazardType === null}
        listening={placing}
      >
        {draft.hazardType !== null && stretch !== null && (
          <Note data-slot="hazard-stretch" role="status">
            {stretch}
          </Note>
        )}
        {draft.hazardType !== null && <WhereBody {...props} drawingInFoot={drawing} />}
        {draft.hazardType === null && (
          <p className="m-0 text-assist text-fg3">
            {whereLine(draft, press, false, null, null, units)}
          </p>
        )}
      </Question>

      {draft.hazardType !== null && (draft.drawKind !== 'spot' || placed) && (
        <SizeQuestion
          draft={draft}
          placed={placed}
          dim={placing}
          tip={tip}
          onResize={props.onResize}
        />
      )}

      {draft.hazardType !== null && props.when}

      <Optional
        title="Photos"
        open={!phone || placed || photos.length > 0 || (props.picking ?? 'idle') !== 'idle'}
        dim={placing}
      >
        <PhotosBody
          photos={photos}
          googlePhotos={props.googlePhotos}
          onAdd={props.onAddPhotos}
          onRemove={props.onRemovePhoto}
        />
      </Optional>
      <Optional
        title="Anything worth adding?"
        open={!phone || placed || draft.note !== ''}
        dim={placing}
      >
        <Textarea
          aria-label="Anything worth adding?"
          className="ph-no-capture"
          data-attr="hazard-note"
          rows={3}
          value={draft.note}
          placeholder="Running the length of the narrows, water showing at the edges"
          onChange={(e) => props.onNoteChange(e.target.value)}
        />
      </Optional>

      {error && (
        <Note tone="warn" role="alert">
          {error}
        </Note>
      )}

      <div
        ref={foot}
        data-slot="hazard-flow-foot"
        className={cn(
          'flex flex-wrap items-center justify-between gap-(--space-2_5) border-0 border-t border-solid border-line pt-(--space-3)',
          // The buttons step back while the map is listening, not the foot: it's stuck over the
          // questions scrolling behind it, and a see-through one reads as both at once.
          placing && !drawing && '*:opacity-50',
        )}
      >
        {drawing && <DrawingButtons {...props} />}
        {asking && !drawing && (
          // Where Post was, since that's where the person is: at the top of the form it was out of sight.
          <fieldset
            ref={question}
            data-slot="hazard-nudge"
            tabIndex={-1}
            aria-labelledby={askedId}
            className="m-0 flex min-w-0 basis-full flex-col gap-(--space-3) border-0 p-0 outline-none"
          >
            <p id={askedId} className="m-0 text-row text-fg [text-wrap:pretty]">
              {nudge.text} Is that the one you mean?
            </p>
            <div className="flex flex-wrap gap-(--space-2)">
              <Button
                variant="primary"
                className={INK_PRIMARY}
                data-attr="hazard-confirm-nearby"
                disabled={submitting}
                onClick={meant(props.onConfirmNearby)}
              >
                <FontAwesomeIcon icon={faCheck} aria-hidden="true" />
                {DUPLICATE_NUDGE_CONFIRM}
              </Button>
              <Button
                data-attr="hazard-file-distinct"
                disabled={submitting || blocker !== null}
                onClick={meant(props.onFileDistinct)}
              >
                {postDistinctLabel(draft)}
              </Button>
              <Button
                data-attr="hazard-nudge-back"
                disabled={submitting}
                onClick={() => {
                  goingBack.current = true;
                  nudge.onBack();
                }}
              >
                Go back
              </Button>
            </div>
          </fieldset>
        )}
        {!drawing && (
          <FootLine id={heldId} blocker={blocker}>
            {/* Read before the press it's about, whichever size the screen is. */}
            {inFoot === 'post' && (blocker === null || drawnPoints(draft).length > 0) && (
              <p
                data-slot="hazard-post-public"
                className={cn(FOOT_LINE, blocker !== null && 'invisible')}
              >
                This goes on the map as soon as you post it, for everyone to see.
                {draft.stackedInReport ? ' It doesn’t wait for your report.' : ''}
              </p>
            )}
          </FootLine>
        )}
        {inFoot === 'post' && (
          <Button data-attr="hazard-cancel" disabled={submitting} onClick={props.onCancel}>
            Cancel
          </Button>
        )}
        {inFoot !== 'post' ? null : blocker !== null ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="primary"
                  className={cn(INK_PRIMARY, 'ms-auto')}
                  data-attr="hazard-post"
                  aria-disabled="true"
                  // Drawn as disabled, not disabled: it still opens the tip that says why.
                  data-disabled=""
                  aria-describedby={heldId}
                  onClick={(e) => e.preventDefault()}
                />
              }
            >
              {postLabel(draft)}
            </TooltipTrigger>
            <TooltipContent {...tip}>{blocker}</TooltipContent>
          </Tooltip>
        ) : (
          <Button
            variant="primary"
            className={cn(INK_PRIMARY, 'ms-auto')}
            data-attr="hazard-post"
            loading={submitting}
            onClick={meant(props.onPost)}
          >
            {postLabel(draft)}
          </Button>
        )}
      </div>
    </div>
  );
}

const FOOT_LINE = 'm-0 text-assist text-fg2 [text-wrap:pretty]';

/**
 * Why the foot's button is asleep, said out loud where there's no hover to ask it with, or what pressing it
 * does. Whichever isn't being said has its room kept: with the questions scrolled to their end, a foot that
 * got shorter moved all of them down, and the − or + being pressed with them.
 */
export function FootLine({
  id,
  blocker,
  children,
}: {
  id: string;
  blocker: string | null;
  children?: ReactNode;
}) {
  const [last, setLast] = useState(blocker);
  if (blocker !== null && blocker !== last) setLast(blocker);
  const held = blocker ?? last;
  if (held === null && !children) return null;
  return (
    <div
      className={cn(
        'basis-full *:[grid-area:1/1]',
        children ? 'grid' : 'hidden max-md:grid pointer-coarse:grid',
      )}
    >
      {held !== null && (
        <p
          {...(blocker !== null
            ? { id, 'data-slot': 'hazard-post-held' }
            : { 'aria-hidden': true as const })}
          className={cn(
            FOOT_LINE,
            'hidden max-md:block pointer-coarse:block',
            blocker === null && 'invisible',
          )}
        >
          {held}.
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * One question: a small square that fills once it's answered, the title, then the body. While the
 * map is listening the Where question wears the brackets; the rest step back.
 */
export function Question({
  ref,
  title,
  done,
  dim = false,
  listening = false,
  aside,
  children,
}: {
  ref?: Ref<HTMLElement>;
  title: string;
  done: boolean;
  dim?: boolean;
  listening?: boolean;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <section
      ref={ref}
      aria-labelledby={id}
      data-slot="hazard-question"
      data-listening={listening ? '' : undefined}
      className={cn(
        'relative flex scroll-mt-(--space-4) flex-col gap-(--space-2_5)',
        dim && 'opacity-50',
        listening && 'outline outline-1 outline-offset-[6px] outline-acc',
      )}
    >
      <h3
        id={id}
        className="m-0 flex items-center gap-(--space-2) text-kick leading-none font-semibold tracking-head text-fg uppercase"
      >
        <span
          aria-hidden="true"
          className={cn('size-2 border border-solid border-fg2', done && 'border-fg bg-fg')}
        />
        {title}
        {aside}
      </h3>
      {children}
    </section>
  );
}

/** Beside the title of a question nobody has to answer. */
export const OPTIONAL = (
  <span className="text-assist font-regular tracking-normal text-fg3 normal-case">Optional</span>
);

/** An optional question: on a phone, folded to its title line until it's worth opening. */
function Optional({
  title,
  open,
  dim,
  children,
}: {
  title: string;
  open: boolean;
  dim: boolean;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  const shown = open || opened;
  if (shown) {
    return (
      <Question title={title} done={false} dim={dim} aside={OPTIONAL}>
        {children}
      </Question>
    );
  }
  return (
    <button
      type="button"
      data-slot="hazard-folded"
      aria-expanded="false"
      onClick={() => setOpened(true)}
      className={cn(
        'flex w-full cursor-pointer items-center gap-(--space-2) border-0 bg-transparent p-0 text-left outline-none focus-visible:shadow-focus',
        'text-kick leading-none font-semibold tracking-head text-fg uppercase',
        TOUCH_ROW,
        dim && 'opacity-50',
      )}
    >
      <span aria-hidden="true" className="size-2 border border-solid border-fg2" />
      {title}
      {OPTIONAL}
      <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" className="ms-auto h-2.5 text-fg3" />
    </button>
  );
}

/** What did you see (3.1): the three most-reported as tiles, every other danger, then a crossing. */
function TypePicker({ onChoose }: { onChoose: (type: HazardType) => void }) {
  return (
    <div className="flex flex-col gap-(--space-2_5)">
      <div className="grid grid-cols-3 gap-(--space-2)">
        {HAZARD_TYPE_PRESETS.map((type) => (
          <button
            key={type}
            type="button"
            data-attr={`hazard-type-${type}`}
            className={cn(
              PRESSABLE,
              'flex min-h-14 items-end px-(--space-3) py-(--space-2_5) text-row font-medium',
            )}
            onClick={() => onChoose(type)}
          >
            {HAZARD_TYPE_LABELS[type]}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-(--space-1_5)">
        {OTHER_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            data-attr={`hazard-type-${type}`}
            className={cn(PRESSABLE, TOUCH_ROW, 'px-(--space-3) py-(--space-2) text-row')}
            onClick={() => onChoose(type)}
          >
            {HAZARD_TYPE_LABELS[type]}
          </button>
        ))}
      </div>
      <p className="m-0 mt-(--space-2) flex items-center gap-(--space-3) text-kick leading-none font-medium tracking-head text-fg3 uppercase">
        Getting across
        <span aria-hidden="true" className="h-px flex-1 bg-line" />
      </p>
      <div className="flex flex-col gap-(--space-1_5)">
        {PASSAGE_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            data-attr={`hazard-type-${type}`}
            className={cn(
              PRESSABLE,
              'flex flex-col gap-(--space-1) px-(--space-3) py-(--space-2) text-row',
            )}
            onClick={() => onChoose(type)}
          >
            {HAZARD_TYPE_LABELS[type]}
            <small className="text-assist text-fg3">Where you got across, not a warning</small>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The drawing's own buttons, and what they're drawn from. */
export type DrawingButtonsProps = Pick<
  HazardFlowViewProps,
  'draft' | 'undoable' | 'redoable' | 'onUndo' | 'onRedo' | 'onStopPlacing'
>;

const CLEARED = 'What you’d drawn is off the map. Undo brings it back.';

/** Where is it (3.2–3.6): the draw chips, what's placed, and the controls of the current mode. */
export function WhereBody({
  draft,
  offLake,
  bay,
  crossed,
  container,
  onChooseDrawKind,
  onFlipShore,
  drawingInFoot,
  cleared = false,
  ...rest
}: DrawingButtonsProps &
  Pick<
    HazardFlowViewProps,
    'cleared' | 'offLake' | 'bay' | 'crossed' | 'container' | 'onChooseDrawKind' | 'onFlipShore'
  > & {
    /** The foot has Undo and Done (a phone, drawing). */
    drawingInFoot: boolean;
  }) {
  const kinds = drawKindsFor(draft.hazardType);
  const replace = replaceLabel(draft);
  const adjust = cleared ? CLEARED : adjustLine(draft);
  const press = useCoarsePointer() ? 'tap' : 'click';
  const units = useUnits();
  const tip = container !== undefined ? { container } : {};
  return (
    <div className="flex flex-col gap-(--space-2_5)">
      <fieldset className="m-0 flex flex-wrap gap-(--space-1_5) border-0 p-0">
        <legend className="mb-(--space-2_5) p-0 text-kick leading-none font-medium tracking-head text-fg3 uppercase">
          Draw it as
        </legend>
        {kinds.map((kind) => {
          const chip = (
            <DrawChip
              key={kind}
              kind={kind}
              on={draft.drawKind === kind}
              onClick={() => onChooseDrawKind(kind)}
            />
          );
          return kind === 'shore' ? (
            <Tooltip key={kind}>
              <TooltipTrigger render={chip}>{DRAW_KIND_LABELS[kind]}</TooltipTrigger>
              <TooltipContent {...tip}>{shoreTip(press)}</TooltipContent>
            </Tooltip>
          ) : (
            <DrawChip
              key={kind}
              kind={kind}
              on={draft.drawKind === kind}
              onClick={() => onChooseDrawKind(kind)}
            >
              {DRAW_KIND_LABELS[kind]}
            </DrawChip>
          );
        })}
      </fieldset>
      <div className="flex flex-wrap items-start gap-(--space-2_5) gap-x-(--space-3)">
        <p
          data-slot="hazard-where"
          aria-live="polite"
          className="m-0 min-w-[12rem] flex-1 text-row text-fg2 [text-wrap:pretty]"
        >
          {whereLine(draft, press, offLake, bay, crossed, units)}
        </p>
        <div className="flex flex-wrap gap-(--space-1_5)">
          {!drawingInFoot && <DrawingButtons draft={draft} {...rest} />}
          {draft.drawKind === 'shore' && draft.shore && draft.shore.taps.length === 2 && (
            <Tooltip>
              <TooltipTrigger
                render={<Button size="sm" data-attr="hazard-shore-flip" onClick={onFlipShore} />}
              >
                {shoreToggleLabel(draft.shore)}
              </TooltipTrigger>
              <TooltipContent {...tip}>{shoreFlipTip(draft.shore, press)}</TooltipContent>
            </Tooltip>
          )}
          {replace !== null && (
            <Button
              size="sm"
              data-attr="hazard-replace"
              onClick={() => draft.drawKind && onChooseDrawKind(draft.drawKind)}
            >
              {replace}
            </Button>
          )}
        </div>
      </div>
      {adjust !== null && (
        <p data-slot="hazard-adjust" className="m-0 text-assist text-fg3 [text-wrap:pretty]">
          {adjust}
        </p>
      )}
    </div>
  );
}

/**
 * What anything is drawn with: a step back, a step forward, and *Done* while a line or an area is still
 * taking points. The steps are there once anything is drawn, there to take or not: coming up with the
 * first change, they would push down the − or + that made it.
 */
export function DrawingButtons({
  draft,
  undoable,
  redoable,
  onUndo,
  onRedo,
  onStopPlacing,
}: DrawingButtonsProps) {
  const drawing = draft.placing && (draft.drawKind === 'line' || draft.drawKind === 'area');
  if (!drawing && !undoable && !redoable && drawnPoints(draft).length === 0) return null;
  return (
    <>
      <Button
        size="sm"
        data-attr="hazard-undo"
        aria-keyshortcuts="Control+Z Meta+Z"
        disabled={!undoable}
        onClick={onUndo}
      >
        <FontAwesomeIcon icon={faArrowRotateLeft} aria-hidden="true" />
        Undo
      </Button>
      <Button
        size="sm"
        data-attr="hazard-redo"
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
        disabled={!redoable}
        onClick={onRedo}
      >
        <FontAwesomeIcon icon={faArrowRotateRight} aria-hidden="true" />
        Redo
      </Button>
      {drawing && (
        <Button
          size="sm"
          variant="primary"
          className={cn(INK_PRIMARY, 'ms-auto')}
          data-attr="hazard-done"
          onClick={onStopPlacing}
        >
          Done
        </Button>
      )}
    </>
  );
}

/** A "Draw it as" chip: a pressable that reads pressed while it's the way you're drawing. */
function DrawChip({
  kind,
  ...props
}: ComponentProps<'button'> & { kind: HazardDrawKind; on: boolean }) {
  return <AnswerChip data-attr={`hazard-draw-${kind}`} {...props} />;
}

/** One of a question's few answers, reading pressed while it's the answer. */
export function AnswerChip({
  on,
  className,
  ...props
}: ComponentProps<'button'> & { on: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        PRESSABLE,
        TOUCH_ROW,
        'px-(--space-2_5) py-(--space-1_5) text-assist',
        on && 'border-fg bg-fg text-bg hover:bg-fg hover:text-bg',
        className,
      )}
      {...props}
    />
  );
}

/**
 * How big (3.7): a step down, what it comes to, a step up. The two buttons are pressed over and over, so
 * nothing a press changes is above them, and what it says beside them has its room kept.
 */
export function SizeQuestion({
  draft,
  placed,
  dim,
  tip,
  onResize,
}: {
  draft: HazardDraft;
  placed: boolean;
  dim: boolean;
  tip: { container?: HTMLElement | null };
  onResize: (direction: 1 | -1) => void;
}) {
  const copy = sizeCopy(draft, useUnits());
  if (copy === null) return null;
  // The shore band's width is live as soon as the two ends are in, refused or not: narrowing is
  // the way out of the commonest refusal.
  const live = placed || (draft.drawKind === 'shore' && (draft.shore?.taps.length ?? 0) === 2);
  return (
    <Question title={copy.question} done={placed} dim={dim || !live}>
      <div className="flex items-start gap-(--space-2_5)">
        <Button
          size="icon-sm"
          aria-label={copy.narrower}
          data-attr="hazard-size-down"
          disabled={!live || copy.end?.at === -1}
          // It turns off under the finger that pressed it: the keyboard stays where it was.
          focusableWhenDisabled={live}
          onClick={() => onResize(-1)}
        >
          <FontAwesomeIcon icon={faMinus} aria-hidden="true" />
        </Button>
        <span className="flex min-w-0 flex-1 flex-col gap-(--space-0_5) text-center">
          <span
            data-slot="hazard-size"
            aria-live="polite"
            className="flex min-h-btn-sm flex-col justify-center text-row text-fg1"
          >
            <InfoTip
              content={copy.tip}
              className="pointer-coarse:underline pointer-coarse:decoration-dotted pointer-coarse:underline-offset-4"
              {...tip}
            >
              {copy.value}
            </InfoTip>
            <span className="sr-only">{copy.end?.words}</span>
          </span>
          {/* Between the buttons, where a phone shows it: under them it was behind the foot. */}
          {live && (
            <span
              aria-hidden="true"
              {...(copy.end !== null ? { 'data-slot': 'hazard-size-end' } : {})}
              className="min-h-[1lh] text-assist text-fg3"
            >
              {copy.end?.words}
            </span>
          )}
        </span>
        <Button
          size="icon-sm"
          aria-label={copy.wider}
          data-attr="hazard-size-up"
          disabled={!live || copy.end?.at === 1}
          focusableWhenDisabled={live}
          onClick={() => onResize(1)}
        >
          <FontAwesomeIcon icon={faPlus} aria-hidden="true" />
        </Button>
      </div>
      {/* Under the buttons, one of which is the way out of it. */}
      {draft.shore?.refusal && (
        <Note tone="warn" role="alert">
          {shoreBandRefusalText(draft.shore.refusal)}
        </Note>
      )}
    </Question>
  );
}

function PhotosBody({
  photos,
  googlePhotos,
  onAdd,
  onRemove,
}: {
  photos: readonly PhotoPreview[];
  googlePhotos?: ReactNode;
  onAdd: (files: File[]) => void;
  onRemove: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="ph-no-capture flex flex-wrap items-center gap-(--space-2)">
      {photos.map((photo) => (
        <div key={photo.id} className="relative size-16 border border-solid border-line2">
          <img src={photo.url} alt="" className="block size-full object-cover" />
          <Button
            variant="bare"
            size="icon-xs"
            aria-label={`Remove ${photo.name}`}
            data-attr="hazard-photo-remove"
            className="absolute top-0 right-0 bg-panel"
            onClick={() => onRemove(photo.id)}
          >
            <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
          </Button>
        </div>
      ))}
      <button
        type="button"
        data-attr="hazard-photo-add"
        className={cn(
          PRESSABLE,
          'flex size-16 flex-col items-center justify-center gap-(--space-1) border-dashed text-assist',
        )}
        onClick={() => input.current?.click()}
      >
        <FontAwesomeIcon icon={faCamera} aria-hidden="true" />
        Add
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label="Add photos"
        data-testid="hazard-photo-input"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onAdd(files);
          e.target.value = '';
        }}
      />
      {googlePhotos}
    </div>
  );
}
