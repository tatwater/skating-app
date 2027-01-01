import { SIGN_IN_FAILED_COPY } from '@skating/core';
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

// In the code itself: some of these are drawn with no network to fetch a picture over.
import logoBlack from '@/assets/gli-black-duotone.svg?inline';
import logoWhite from '@/assets/gli-white-duotone.svg?inline';
import type { Leaving } from '@/lib/startAfresh';
import { useBrowserOnline } from '@/lib/useConnection';
import { cn } from '@/lib/utils';

import { Button } from '../kit/button';
import { CellLoader } from '../kit/meter';
import { INK_PRIMARY } from './styles';

/**
 * The whole-screen states (row 8: 8.10–8.14), props only, on the same ground as sign-in so a cold
 * start, a crash and a dead link feel like one place. The ground is the region picture — never one
 * lake — passed in as `backdrop` (the connected screens hand them `RegionBackdrop`), with the
 * picture's credit in the corner.
 */

/** "9:42 AM", in the reader's zone. */
export function formatClock(ms: number, timeZone?: string): string {
  return new Date(ms).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : {}),
  });
}

/** Where the region picture sits: the whole stage, or — under the top bar — the whole window. */
export const BACKDROP_FILL =
  'pointer-events-none absolute inset-0 size-full object-cover select-none';
export const BACKDROP_UNDER_TOP_BAR =
  'pointer-events-none absolute inset-x-0 -top-(--size-top) h-[calc(100%+var(--size-top))] w-full object-cover select-none';

export interface SystemStageProps {
  backdrop: ReactNode;
  /** The logo where the top bar keeps it (off under the top bar, and on the splash). */
  logo?: boolean;
  children: ReactNode;
  className?: string;
}

export function SystemStage({ backdrop, logo = true, children, className }: SystemStageProps) {
  return (
    <div
      data-slot="system-stage"
      className={cn(
        'relative isolate h-full min-h-(--app-h) w-full overflow-hidden bg-bg font-(family-name:--family-sans) text-fg',
        className,
      )}
    >
      {backdrop}
      {logo && (
        <div className="absolute top-0 left-bar-x z-1 flex h-top items-center">
          <img src={logoBlack} alt="Gli" className="block h-[1.375rem] w-auto dark:hidden" />
          <img src={logoWhite} alt="Gli" className="hidden h-[1.375rem] w-auto dark:block" />
        </div>
      )}
      {backdrop && (
        <div className="absolute right-bar-x bottom-bar-x z-1 bg-bg px-[0.5625rem] py-(--space-1_5)">
          <span className="text-[0.6875rem] leading-none text-fg3">
            State lines: U.S. Census Bureau · Water: OpenStreetMap contributors
          </span>
        </div>
      )}
      {children}
    </div>
  );
}

export interface SystemMessageProps {
  kicker: string;
  title: string;
  lede: ReactNode;
  /** A ruled strip between the words and the buttons (an address, a last try). */
  strip?: ReactNode;
  /** Something they sent hasn't been answered, and would go with the page. */
  unsent?: boolean;
  /** There's no connection, whatever the browser thinks. */
  offline?: boolean;
  actions: ReactNode;
}

/** On the screens that take the place of the page, where the thing's own line can't be seen. */
export const UNSENT_WORDS = {
  offline:
    'Something you sent hasn’t gone through yet. Keep Gli open and it’ll send when you’re back online.',
  online: 'Something you sent hasn’t gone through yet. Keep Gli open until it does.',
} as const;

function Unsent({ offline }: { offline: boolean }) {
  return (
    <p data-slot="unsent" className="m-0 text-row leading-body text-pretty text-fg1">
      {UNSENT_WORDS[offline ? 'offline' : 'online']}
    </p>
  );
}

/** The message card: one plain column, centered, no fields. */
export function SystemMessage({
  kicker,
  title,
  lede,
  strip,
  unsent = false,
  offline = false,
  actions,
}: SystemMessageProps) {
  const online = useBrowserOnline();
  return (
    <section
      aria-labelledby="system-message-title"
      data-slot="system-message"
      className="absolute inset-0 z-2 m-auto flex h-fit w-[27.5rem] max-w-[calc(100%-2*var(--space-4))] flex-col gap-(--space-4_5) rounded-container border border-solid border-line2 bg-bg px-9 pt-9 pb-[2.125rem] shadow-plate"
    >
      <div className="flex flex-col gap-(--space-3)">
        <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
          {kicker}
        </span>
        <h1
          id="system-message-title"
          className="m-0 text-disp leading-[1.1] font-semibold tracking-disp text-fg uppercase"
        >
          {title}
        </h1>
        <p className="m-0 text-row leading-body text-pretty text-fg2">{lede}</p>
      </div>
      <div role="status" className="contents">
        {unsent && <Unsent offline={offline || !online} />}
      </div>
      {strip}
      {/* Side by side while both labels fit; on the narrowest phones each takes its own line. */}
      <div className="flex flex-wrap gap-(--space-2) [&>*]:flex-1">{actions}</div>
    </section>
  );
}

function Strip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-(--space-2_5) border-0 border-y border-solid border-line py-(--space-3)">
      <span className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase">
        {label}
      </span>
      {children}
    </div>
  );
}

const MONO_VALUE = 'font-(family-name:--family-mono) text-mono-sm leading-none';

// ── 8.14 Not found ───────────────────────────────────────────────────────────────────────────

export interface NotFoundViewProps {
  backdrop: ReactNode;
  /** The path that wasn't found, shown back so a typo is visible. */
  address: string;
  onBack: () => void;
}

/** Signed in, this sits under the top bar, so every way out is where it always is. */
export function NotFoundView({ backdrop, address, onBack }: NotFoundViewProps) {
  return (
    <SystemStage backdrop={backdrop} logo={false} className="min-h-full">
      <SystemMessage
        kicker="Page not found"
        title="Not on the map"
        lede="There’s nothing at this address. The link may be broken, or what it pointed to may have moved."
        strip={
          <Strip label="Address">
            <span className={cn(MONO_VALUE, 'min-w-0 truncate text-fg1')}>{address}</span>
          </Strip>
        }
        actions={
          <Button variant="primary" className={INK_PRIMARY} onClick={onBack}>
            Back to the map
          </Button>
        }
      />
    </SystemStage>
  );
}

// ── 8.11 Something broke ─────────────────────────────────────────────────────────────────────

export interface CrashViewProps {
  backdrop: ReactNode;
  unsent?: boolean;
  onRetry: () => void;
  onReload: () => void;
}

export function CrashView({ backdrop, unsent = false, onRetry, onReload }: CrashViewProps) {
  return (
    <SystemStage backdrop={backdrop}>
      <SystemMessage
        kicker="Error"
        title="Something broke"
        lede="The app hit an unexpected error. It’s been reported — try again, and if it keeps happening, reload the page."
        unsent={unsent}
        actions={
          <>
            <Button variant="primary" className={INK_PRIMARY} onClick={onRetry}>
              Try again
            </Button>
            <Button onClick={onReload}>Reload the page</Button>
          </>
        }
      />
    </SystemStage>
  );
}

// ── Sign-in refused ──────────────────────────────────────────────────────────────────────────

export interface SignInFailedViewProps {
  backdrop: ReactNode;
  onRetry: () => void;
  onSignOut: () => void;
}

/**
 * Clerk signed the person in and the backend wouldn't take it (an issuer or a key out of step on our
 * side). Said plainly, without pretending the account is gone: before this screen, the same moment
 * read as "no account" and offered to create one.
 */
export function SignInFailedView({ backdrop, onRetry, onSignOut }: SignInFailedViewProps) {
  return (
    <SystemStage backdrop={backdrop}>
      <SystemMessage
        kicker={SIGN_IN_FAILED_COPY.kicker}
        title={SIGN_IN_FAILED_COPY.heading}
        lede={SIGN_IN_FAILED_COPY.lede}
        actions={
          <>
            <Button variant="primary" className={INK_PRIMARY} onClick={onRetry}>
              {SIGN_IN_FAILED_COPY.retry}
            </Button>
            <Button onClick={onSignOut}>{SIGN_IN_FAILED_COPY.signOut}</Button>
          </>
        }
      />
    </SystemStage>
  );
}

// ── Whoever was signed in has left, and the page hasn't loaded again ─────────────────────────────

const LEAVING_WORDS = {
  signingOut: {
    kicker: 'Signing out',
    title: 'Still signing you out',
    lede: 'This is taking longer than it should. You can wait, or reload the page to see whether you’re still signed in.',
  },
  unsure: {
    kicker: 'Signing out',
    title: 'Checking whether you’re signed out',
    lede: 'This is taking longer than it should, and you may still be signed in. You can wait, or reload the page to check again.',
  },
  signedOut: {
    kicker: 'Signing out',
    title: 'Reload the page to finish',
    lede: 'Signing out isn’t finished until the page has started again.',
  },
  signedOutOffline: {
    kicker: 'Signing out',
    title: 'You may still be signed in',
    lede: 'The connection dropped while you were signing out. Gli will check when you’re back online. If other people use this device, wait until it has.',
  },
  notSignedOut: {
    kicker: 'Signing out',
    title: 'You’re still signed in',
    lede: 'Gli couldn’t reach the service that signs you out. Check your connection, then reload the page and try again.',
  },
  left: {
    kicker: 'Sign-in',
    title: 'Reload the page to go on',
    lede: 'Who’s signed in here has changed, so the page has to start again.',
  },
  offline: {
    kicker: 'Sign-in',
    title: 'You’re offline',
    lede: 'Who’s signed in here has changed, so the page has to start again. It will once you’re back online.',
  },
} as const;

export interface LeavingViewProps {
  backdrop: ReactNode;
  why: Leaving | 'offline' | 'signedOutOffline' | 'unsure';
  onReload: () => void;
}

export function LeavingView({ backdrop, why, onReload }: LeavingViewProps) {
  const { kicker, title, lede } = LEAVING_WORDS[why === 'refused' ? 'left' : why];
  return (
    <SystemStage backdrop={backdrop}>
      <SystemMessage
        kicker={kicker}
        title={title}
        lede={lede}
        actions={
          <Button variant="primary" className={INK_PRIMARY} onClick={onReload}>
            Reload the page
          </Button>
        }
      />
    </SystemStage>
  );
}

// ── 8.12 Offline, first load ─────────────────────────────────────────────────────────────────

export interface OfflineViewProps {
  backdrop: ReactNode;
  /** When the screen last stamped a try. */
  lastTriedAt: number | null;
  unsent?: boolean;
  /** `false` when there was no network to try. */
  onRetry: () => boolean;
}

/** Only for a first load that never reached the server; mid-session it's the plate (8.13). */
export function OfflineView({ backdrop, lastTriedAt, unsent = false, onRetry }: OfflineViewProps) {
  return (
    <SystemStage backdrop={backdrop}>
      <SystemMessage
        kicker="Offline"
        title="You’re offline"
        lede="Gli can’t reach the internet, so no reports or hazards can load. A blank map while you’re offline says nothing about the ice."
        unsent={unsent}
        offline
        strip={
          <Strip label="Last tried">
            <span className={cn(MONO_VALUE, 'text-fg2')}>
              {lastTriedAt === null ? '—' : formatClock(lastTriedAt)}
            </span>
            <span className="ml-auto text-assist leading-none text-fg2">Retrying every 30 s</span>
          </Strip>
        }
        actions={<TryAgain variant="primary" className={INK_PRIMARY} onRetry={onRetry} />}
      />
    </SystemStage>
  );
}

/** How long a press of *Try again* shows that it's trying, when the page stays. */
export const TRYING_MS = 3_000;

/** *Try again*, where a press may leave the page as it is: it says that it's trying. */
function TryAgain({
  onRetry,
  ...button
}: Omit<ComponentProps<typeof Button>, 'onClick' | 'loading' | 'children'> & {
  onRetry: () => boolean;
}) {
  const [trying, setTrying] = useState(false);
  useEffect(() => {
    if (!trying) return;
    const timer = window.setTimeout(() => setTrying(false), TRYING_MS);
    return () => window.clearTimeout(timer);
  }, [trying]);
  return (
    <Button {...button} loading={trying} onClick={() => setTrying(onRetry())}>
      Try again
    </Button>
  );
}

// ── A page that won't open ───────────────────────────────────────────────────────────────────

export interface StillOpeningViewProps {
  backdrop: ReactNode;
  unsent?: boolean;
  onRetry: () => boolean;
}

/** The page has held for too long, and it isn't known why: the server answers, or hasn't said no. */
export function StillOpeningView({ backdrop, unsent = false, onRetry }: StillOpeningViewProps) {
  return (
    <SystemStage backdrop={backdrop}>
      <SystemMessage
        kicker="Loading"
        title="Still opening"
        lede="This is taking longer than it should. You can wait, or try again."
        unsent={unsent}
        actions={<TryAgain variant="primary" className={INK_PRIMARY} onRetry={onRetry} />}
      />
    </SystemStage>
  );
}

// ── 8.13 / 8.17 Offline over the page ────────────────────────────────────────────────────────

/** What somebody may be part-way down: the page, and a report or a hazard open over it or beside it. */
const READ_IN = ['skater-page', 'panel-drawer-body', 'inset-card-body']
  .map((slot) => `[data-slot="${slot}"]`)
  .join();

/** Somebody part-way down something keeps their place in it as the strip comes and goes. */
function keepPlaces(strip: HTMLElement, it: 'comes' | 'goes') {
  const shell = strip.closest('[data-slot="skater-shell"]');
  const top = (el: Element) => el.getBoundingClientRect().top;
  const places = [...(shell?.querySelectorAll(READ_IN) ?? [])].map((el) => {
    return { el, at: el.scrollTop, under: top(el) };
  });
  // How far it moves each of them, by what's there now: a phone may have been turned since it came.
  strip.style.display = 'none';
  const moves = places.map(({ el, under }) => under - top(el));
  strip.style.display = '';
  places.forEach(({ el, at }, i) => {
    const by = moves[i] as number;
    if (it === 'goes') el.scrollTop = at - by;
    else if (at > 0) el.scrollTop = at + by;
  });
}

export interface OfflinePlateProps {
  /** When the connection was last up: how old what's on screen is. */
  since: number | null;
  /** `false` when there was no network to try. */
  onRetry: () => boolean;
}

/**
 * The connection dropped mid-session: the page stays, and one plate says how old it is. An amber rule
 * on its leading edge (amber waits on something).
 *
 * It takes a strip of its own at the head of the page area (`SkaterFrame`'s overlay slot) and the page
 * starts under it. Floating, it was covered by the first report opened, and lifted over that it would
 * have covered the report's way back or a warning. Raised only past what Base UI lays over the window
 * under an open sheet, so that *Try again* can be pressed. `aria-live` is spelled out because Base UI
 * hides from a screen reader whatever is outside an open sheet and hasn't got it.
 */
export function OfflinePlate({ since, onRetry }: OfflinePlateProps) {
  const online = useBrowserOnline();
  const [triedWithNone, setTriedWithNone] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const own = strip.current;
    if (!own) return;
    keepPlaces(own, 'comes');
    return () => keepPlaces(own, 'goes');
  }, []);
  return (
    <div
      ref={strip}
      role="status"
      aria-live="polite"
      data-slot="offline-plate"
      className="relative z-(--z-raised) flex shrink-0 items-center gap-(--space-3_5) border-0 border-b border-l-2 border-solid border-line2 border-l-warn bg-panel px-(--space-4) py-(--space-2_5)"
    >
      <div className="flex min-w-0 flex-col gap-(--space-0_5)">
        <span className="text-body leading-(--lead-snug) font-medium text-fg">
          {triedWithNone && !online ? 'Still no signal' : 'You’re offline'}
        </span>
        <span className="text-assist leading-body text-fg2">
          {since === null ? (
            'What’s on screen may be out of date.'
          ) : (
            <>
              What’s on screen is from{' '}
              <b className={cn(MONO_VALUE, 'font-medium text-fg1')}>{formatClock(since)}</b>.
            </>
          )}{' '}
          New reports and hazards can’t reach you until you’re back online.
        </span>
      </div>
      <TryAgain
        size="sm"
        className="ml-auto shrink-0"
        onRetry={() => {
          const tried = onRetry();
          setTriedWithNone(!tried);
          return tried;
        }}
      />
    </div>
  );
}

// ── 8.10 Loading ─────────────────────────────────────────────────────────────────────────────

/**
 * The holding frame while auth and the profile resolve: the logo over the kit's cell loader — seven
 * cells filling from the middle out — on a plate, because the region's water would run through it.
 */
export function SplashView({ backdrop }: { backdrop: ReactNode }) {
  return (
    <SystemStage backdrop={backdrop} logo={false}>
      <div
        data-slot="splash-plate"
        className="absolute inset-0 z-2 m-auto flex h-fit w-fit flex-col items-center gap-[1.375rem] rounded-container border border-solid border-line2 bg-bg px-[2.125rem] pt-[1.625rem] pb-(--space-6)"
      >
        <img src={logoBlack} alt="Gli" className="block h-9 w-auto dark:hidden" />
        <img src={logoWhite} alt="Gli" className="hidden h-9 w-auto dark:block" />
        {/* The board's cells: wider and shorter than the kit's default, the same middle-out fill. */}
        <CellLoader
          label="Loading"
          className="items-center gap-[3px] [&>[data-slot=cell]]:h-1.5 [&>[data-slot=cell]]:w-[1.375rem]"
        />
        <span
          aria-hidden="true"
          className="text-kick leading-none font-medium tracking-kick text-fg3 uppercase"
        >
          Loading…
        </span>
      </div>
    </SystemStage>
  );
}
