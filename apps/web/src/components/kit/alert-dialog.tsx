import { AlertDialog as AlertDialogPrimitive } from '@base-ui/react/alert-dialog';
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import { cn } from '@/lib/utils';

import { Button, type ButtonProps } from './button';
import {
  CENTERED,
  DialogBody,
  DialogFooter,
  type DialogFooterProps,
  FADE,
  POPUP_FACE,
} from './dialog';
import { Kbd } from './kbd';
import { type OverlayBackProps, useOverlayBack } from './overlay-back';
import { OverlayRoot, useNestedScrim } from './overlay-nesting';

/**
 * The kit's AlertDialog: shadcn's Base UI alert dialog, re-skinned to **the reason dialog** — the
 * one dialog every action that takes something away goes through.
 *
 * - **A question for a title** ("Hide this report?"), sentence case, then what happens; a press on
 *   the scrim never dismisses it (Esc and Cancel do). No blur, no ×, no zoom: it fades.
 * - **A reason only when something is taken away** (hide, remove, demote, suspend). Restoring or
 *   approving asks nothing — that is no dialog at all, so this component has no "optional reason".
 *   `AlertDialogReason` is the boxed field; the action `waits` (inert) until it holds something.
 * - **Never red at rest.** A `destructive` action rests like any outlined action. The first press
 *   *arms* it (red label and dots, "· again", and the foot says "Press again within 10 s"); only a
 *   second press inside the window acts. The window lapses back to rest on its own, and the foot
 *   says that nothing was done.
 * - **What it's pressed at doesn't move between the two.** The room for those words and for the longer
 *   label is there from the start: on a phone the dialog is centered, and a line more in its foot moved
 *   the action up from under the finger and Cancel into its place. They have a line of their own, over the
 *   buttons: beside them they were squeezed into four short ones, and ran out while being read.
 * - **⌘⏎ (or Ctrl+⏎) confirms** from anywhere in the dialog — it presses the action, so a
 *   destructive one still takes two, and a waiting one takes none. A held key counts once — the
 *   chord anywhere in the dialog, ⏎ on the focused action — so holding either arms a destructive
 *   action and stops there.
 * - **The server can say no**: `AlertDialogError` holds the refusal (what changed under you) over
 *   the reason, which is kept.
 */

/**
 * How long an armed destructive action waits for its second press: time to read what it now says, or hear
 * it read, and find the button again.
 */
const ARM_WINDOW_MS = 10_000;

/** What the foot says while it waits, and once it has waited that long. */
const ARMED_NOTE = 'Press again within 10 s';
const LAPSED_NOTE = 'Nothing’s changed. Press twice to confirm.';

type ArmState = {
  armed: boolean;
  setArmed: (armed: boolean) => void;
  /** The last arming ran out with no second press. */
  lapsed: boolean;
  lapse: () => void;
  /** The dialog's action takes two presses, so the foot keeps room for what it will say. */
  twice: boolean;
  setTwice: (twice: boolean) => void;
};
// The default only serves an action rendered outside `AlertDialogContent` — a misuse, not a case
// worth a test.
/* v8 ignore next */
const Arm = createContext<ArmState>({
  armed: false,
  setArmed: () => {},
  lapsed: false,
  lapse: () => {},
  twice: false,
  setTwice: () => {},
});

/** ⌘⏎ or Ctrl+⏎: the dialog's confirm. */
const isConfirmChord = (event: KeyboardEvent) =>
  event.key === 'Enter' && (event.metaKey || event.ctrlKey);

function AlertDialog(props: AlertDialogPrimitive.Root.Props & OverlayBackProps) {
  const { root, scope } = useOverlayBack(props);
  return scope(
    <OverlayRoot kind="dialog">
      <AlertDialogPrimitive.Root data-slot="alert-dialog" {...root} />
    </OverlayRoot>,
  );
}

function AlertDialogTrigger(props: AlertDialogPrimitive.Trigger.Props) {
  return <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />;
}

type AlertDialogContentProps = AlertDialogPrimitive.Popup.Props &
  Pick<AlertDialogPrimitive.Portal.Props, 'container'> & {
    /**
     * `dialog`: an ordinary dialog's layer. `top`: over any viewer (a sheet, or one stacked on it),
     * still under toasts and menus — for a question that can be raised while a viewer is up.
     */
    layer?: 'dialog' | 'top';
  };

/** The layers each `layer` draws its scrim and popup on. */
const LAYERS = {
  dialog: { scrim: 'z-(--z-scrim)', popup: 'z-(--z-sheet)' },
  top: { scrim: 'z-[calc(var(--z-viewer)+1)]', popup: 'z-[calc(var(--z-viewer)+2)]' },
} as const;

function AlertDialogContent({
  className,
  container,
  layer = 'dialog',
  onKeyDown,
  children,
  ...props
}: AlertDialogContentProps) {
  const position = container != null ? 'absolute' : 'fixed';
  const drawn = container != null || layer === 'top';
  const nested = useNestedScrim(drawn);
  return (
    <AlertDialogPrimitive.Portal container={container}>
      <AlertDialogPrimitive.Backdrop
        data-slot="alert-dialog-scrim"
        // Base UI draws no backdrop for a dialog nested in another unless forced. Scoped inside a
        // container (a question over a viewer, opened inside it), or on the top layer (over a viewer
        // wherever it opens), the scrim is the only cover: without it the viewer stays undimmed and
        // its raised controls take presses through the question. Opened from a drawer or a sheet it
        // is forced too (`overlay-nesting`).
        forceRender={drawn || nested.forced}
        className={cn(
          position,
          'inset-0 bg-scrim data-open:pointer-events-auto',
          LAYERS[layer].scrim,
          layer !== 'top' && nested.className,
          FADE,
        )}
      />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        className={cn(
          position,
          POPUP_FACE,
          LAYERS[layer].popup,
          layer !== 'top' && nested.popup,
          CENTERED,
          FADE,
          className,
        )}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          if (!isConfirmChord(event)) return;
          // Cancelled before the repeat check: a held chord is one press, and a repeat left alone
          // reaches whatever has focus — Firefox presses a focused button on every repeated
          // Ctrl+⏎, which would confirm an armed action half a second on. Every browser honors a
          // cancelled keydown, so this order holds in each.
          event.preventDefault();
          if (event.repeat) return;
          event.currentTarget
            .querySelector<HTMLButtonElement>('[data-slot="alert-dialog-action"]')
            ?.click();
        }}
        {...props}
      >
        <ArmScope>{children}</ArmScope>
      </AlertDialogPrimitive.Popup>
    </AlertDialogPrimitive.Portal>
  );
}

/**
 * The armed state, held inside the popup: `AlertDialogContent` itself stays mounted while the
 * dialog is closed, but the popup's subtree unmounts — so a cancelled, armed action can't survive
 * into the next open, and a reopened dialog always starts at rest.
 */
function ArmScope({ children }: { children: ReactNode }) {
  const [arming, setArming] = useState<'rest' | 'armed' | 'lapsed'>('rest');
  const setArmed = useCallback((armed: boolean) => {
    // At rest already, it stays as it was: what a lapse says holds until the next press.
    setArming((now) => (armed ? 'armed' : now === 'armed' ? 'rest' : now));
  }, []);
  const lapse = useCallback(() => setArming('lapsed'), []);
  const [twice, setTwice] = useState(false);
  const armed = arming === 'armed';
  return (
    <Arm.Provider value={{ armed, setArmed, lapsed: arming === 'lapsed', lapse, twice, setTwice }}>
      {children}
    </Arm.Provider>
  );
}

/** The head: the question, then what happens. Ruled from the body. */
function AlertDialogHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        'flex shrink-0 flex-col gap-(--space-1_5) border-b border-solid border-line px-gutter py-(--space-4) max-md:px-(--space-5)',
        className,
      )}
      {...props}
    />
  );
}

function AlertDialogTitle({ className, ...props }: AlertDialogPrimitive.Title.Props) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn('m-0 text-body leading-(--lead-snug) font-semibold text-fg', className)}
      {...props}
    />
  );
}

function AlertDialogDescription({ className, ...props }: AlertDialogPrimitive.Description.Props) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn('m-0 text-assist leading-body font-regular text-fg2', className)}
      {...props}
    />
  );
}

/** The body: the reason, any extra fields, a refusal. Reserves its size while it loads. */
const AlertDialogBody = DialogBody;

/** Room for words not said yet: laid out and never seen, read out or found on the page. */
function Room({ words, className }: { words: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-words={words}
      className={cn('invisible before:content-[attr(data-words)]', className)}
    />
  );
}

/** The note over the buttons, at the foot's full width. On a phone the foot is stacked already. */
const OWN_LINE = 'md:flex-wrap md:*:data-[slot=dialog-note]:w-full';

/**
 * The foot. While the action is armed, its note says how to finish, in the action's own red; once that
 * runs out, that nothing was done. Both are read out: the button's own new words may not be.
 */
function AlertDialogFooter({ note, className, ...props }: DialogFooterProps) {
  const { armed, lapsed, twice } = useContext(Arm);
  const says = armed ? ARMED_NOTE : lapsed ? LAPSED_NOTE : null;
  const said =
    says === null ? (
      note
    ) : (
      <span aria-hidden="true" className={cn('leading-snug', armed && 'text-bad')}>
        {says}
      </span>
    );
  return (
    <>
      <span data-slot="alert-dialog-said" aria-live="polite" className="sr-only">
        {says}
      </span>
      <DialogFooter
        note={
          twice ? (
            <span className="grid items-center *:[grid-area:1/1]">
              <Room words={ARMED_NOTE} className="leading-snug" />
              <Room words={LAPSED_NOTE} className="leading-snug" />
              {/* The caller's own note too, so it takes no room back once it's said over. */}
              {says !== null && note != null ? (
                <span aria-hidden="true" className="invisible">
                  {note}
                </span>
              ) : null}
              {said == null ? null : <span>{said}</span>}
            </span>
          ) : (
            said
          )
        }
        className={cn(twice && OWN_LINE, className)}
        {...props}
      />
    </>
  );
}

/** Closes without acting. */
function AlertDialogCancel({ children = 'Cancel', ...props }: ButtonProps) {
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      render={<Button variant="outline" {...props} />}
    >
      {children}
    </AlertDialogPrimitive.Close>
  );
}

type AlertDialogActionProps = Omit<ButtonProps, 'variant' | 'armed' | 'style'> & {
  /** Takes something away for good: rests outlined, arms red on the first press, acts on the second. */
  destructive?: boolean;
  /** Inert until the dialog has what it needs (a reason, a typed word). */
  waiting?: boolean;
  /** The armed window, in ms. */
  armFor?: number;
  /** The least time between two presses, in ms: a sooner one is the other half of a double tap. */
  apart?: number;
  /**
   * What a press would do, as a key: when it changes (a box that widens what goes), an armed press
   * doesn't survive it — the second press confirms only what the first was shown.
   */
  armedFor?: string;
};

/** What an armed action's label ends in. */
const AGAIN = ' · again';

/** The label and what follows it, as the Button lays its own out. */
const LABEL =
  'inline-flex items-center gap-[inherit] skater-narrow:flex-wrap skater-narrow:justify-center';

/**
 * The one action. Not a close: it calls `onClick` and the caller closes the dialog when the work
 * lands — or keeps it open with an `AlertDialogError` when the server refuses.
 */
function AlertDialogAction({
  destructive = false,
  waiting = false,
  armFor = ARM_WINDOW_MS,
  apart = 0,
  armedFor,
  disabled,
  onClick,
  onKeyDown,
  children,
  ...props
}: AlertDialogActionProps) {
  const { armed, setArmed, lapse, setTwice } = useContext(Arm);
  const isArmed = destructive && armed;
  /** Its width as it was pressed: the armed label can be the narrower, and Cancel sits beside it. */
  const [pressedWidth, setPressedWidth] = useState<number>();
  const inert = waiting || disabled === true;
  const pressedAt = useRef(0);

  useLayoutEffect(() => {
    setTwice(destructive);
    return () => setTwice(false);
  }, [destructive, setTwice]);

  useEffect(() => {
    if (!isArmed) return;
    const timer = setTimeout(lapse, armFor);
    return () => clearTimeout(timer);
  }, [isArmed, armFor, lapse]);

  // Something it waits for went away (the reason was cleared): an armed press doesn't survive it.
  useEffect(() => {
    if (inert) setArmed(false);
  }, [inert, setArmed]);

  // What it would do changed while armed: the next press arms again rather than acting.
  // biome-ignore lint/correctness/useExhaustiveDependencies: armedFor is the trigger, not a read.
  useEffect(() => {
    setArmed(false);
  }, [armedFor, setArmed]);

  return (
    <Button
      data-slot="alert-dialog-action"
      variant={destructive ? 'danger' : 'primary'}
      armed={isArmed}
      disabled={inert}
      aria-keyshortcuts="Meta+Enter Control+Enter"
      onClick={(event) => {
        const since = performance.now() - pressedAt.current;
        pressedAt.current = performance.now();
        if (destructive && !armed) {
          setPressedWidth(event.currentTarget.offsetWidth);
          setArmed(true);
          return;
        }
        if (isArmed && since < apart) return;
        setArmed(false);
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        // A held ⏎ on the focused action is one press, too: every browser presses a focused button
        // again on each repeat, so the first would arm and the next confirm. The action cancels
        // every repeated ⏎ on itself, the chord's included; the dialog cancels the chord's repeats
        // wherever focus is. Both, so a caller's handler that stops the chord short of the dialog
        // still leaves the action's own repeats cancelled.
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
      }}
      {...props}
      style={isArmed ? { minWidth: pressedWidth } : undefined}
    >
      <span className="grid items-center justify-items-center gap-[inherit] *:[grid-area:1/1]">
        {destructive && typeof children === 'string' ? (
          <span aria-hidden="true" className={LABEL}>
            <Room words={children} />
            <Room words={AGAIN} />
          </span>
        ) : null}
        <span className={LABEL}>
          {children}
          {isArmed ? (
            <span data-slot="alert-dialog-again">{AGAIN}</span>
          ) : (
            <Kbd variant="dim" aria-hidden="true" disabled={inert}>
              ⌘⏎
            </Kbd>
          )}
        </span>
      </span>
    </Button>
  );
}

type AlertDialogReasonProps = Omit<ComponentProps<'textarea'>, 'children'> & {
  /** The kicker over the box: "Reason", or who will read it ("Reason · audit log and the author"). */
  label?: ReactNode;
};

/**
 * The boxed reason field. Focus brightens its edge to `fg2` — never the bright ink; a refused or
 * invalid reason (`aria-invalid`) edges in red.
 */
function AlertDialogReason({
  label = 'Reason',
  id,
  className,
  placeholder = 'Why?',
  ...props
}: AlertDialogReasonProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  return (
    <div data-slot="alert-dialog-reason" className="flex flex-col gap-(--space-2)">
      <label
        htmlFor={fieldId}
        className="text-kick leading-none font-semibold tracking-kick text-fg3 uppercase"
      >
        {label}
      </label>
      <textarea
        id={fieldId}
        placeholder={placeholder}
        className={cn(
          'block min-h-[4rem] w-full resize-y rounded-none border border-solid border-line2 bg-bg',
          'px-(--space-2_5) py-(--space-2) font-(family-name:--family-sans) text-row leading-body text-fg',
          'outline-none placeholder:text-fg3',
          'transition-[border-color] duration-(--duration-fast) ease-standard',
          '[@media(hover:hover)]:hover:border-fg3 focus:border-fg2 focus:hover:border-fg2',
          'aria-invalid:border-bad aria-invalid:hover:border-bad',
          'disabled:cursor-default disabled:border-line disabled:text-fg-disabled',
          className,
        )}
        {...props}
      />
    </div>
  );
}

type AlertDialogErrorProps = ComponentProps<'div'> & {
  /** The lead, in red ("Not saved."). */
  title?: ReactNode;
};

/** The server said no: a red rule at the left, the lead in red, then what changed and what to do. */
function AlertDialogError({
  className,
  title = 'Not saved.',
  children,
  ...props
}: AlertDialogErrorProps) {
  return (
    <div
      data-slot="alert-dialog-error"
      role="alert"
      className={cn(
        'border-0 border-l-(length:--stroke-note) border-solid border-bad px-(--space-2_5) py-(--space-1)',
        'text-assist leading-body text-fg1',
        className,
      )}
      {...props}
    >
      <b className="font-medium text-bad">{title}</b> {children}
    </div>
  );
}

export {
  AlertDialog,
  AlertDialogAction,
  type AlertDialogActionProps,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  type AlertDialogContentProps,
  AlertDialogDescription,
  AlertDialogError,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogReason,
  type AlertDialogReasonProps,
  AlertDialogTitle,
  AlertDialogTrigger,
  ARM_WINDOW_MS,
};
