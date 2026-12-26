import type { MouseEvent, ReactNode } from 'react';

import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/links';
import { cn } from '@/lib/utils';

import { buttonVariants } from '../kit/button';
import { Logo } from '../kit/logo';
import { FOOTER, HOME } from './publicWords';

/**
 * **The frame around every public page** (B07 §7.1): the home page a visitor sees, the privacy
 * notice, the terms to read, *Support* and *Delete your account*. The logo, the way in (or the map,
 * for someone signed in), one column, and the links every page carries at its foot.
 *
 * Props only, and nothing from the skater app or the console: these pages are what a signed-out
 * visitor downloads, and they must stay small. Sized by container, not viewport, so a story at a
 * phone's width draws the phone layout.
 */

/** Where a link goes inside the app, handed to the router; absent, a link is a plain page load. */
export type Navigate = (href: string) => void;

/** A plain left click, which the router may take; anything else (new tab, modifiers) is the browser's. */
function isPlainLeftClick(event: MouseEvent<HTMLElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** A link inside the app: a real `<a href>`, taken by the router on a plain click. */
export function PublicLink({
  href,
  onNavigate,
  className,
  children,
}: {
  href: string;
  onNavigate?: Navigate;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      onClick={(event) => {
        if (!onNavigate || !isPlainLeftClick(event)) return;
        event.preventDefault();
        onNavigate(href);
      }}
    >
      {children}
    </a>
  );
}

/**
 * The way in, in the skater app's own solid ink (`skater/styles`' `INK_PRIMARY`, which this can't
 * import: it brings the kit's popover with it). The kit's primary is a pale face with dots, and beside
 * an outlined *Sign in* it read as switched off. `PublicPages.test.tsx` holds the two alike.
 */
export const WAY_IN = cn(
  buttonVariants({ variant: 'primary' }),
  'bg-inv-bg text-inv-fg [--dot-opacity:0] lit:bg-inv-bg lit:text-inv-fg lit:[--dot-opacity:0] pressed:bg-inv-bg data-disabled:bg-raise',
);

const TEXT_LINK =
  'text-fg underline underline-offset-[3px] outline-none focus-visible:shadow-focus';

/** The footer's links, in the order a visitor looks for them. */
const FOOT_LINKS = [
  { href: '/terms', label: FOOTER.terms },
  { href: '/privacy', label: FOOTER.privacy },
  { href: '/support', label: FOOTER.support },
  { href: '/delete-account', label: FOOTER.deleteAccount },
  { href: '/about', label: FOOTER.about },
] as const;

/**
 * The top of a page outside the skater shell: the logo, home, and the way in. A phone's width holds
 * the logo and one button, so there *Create an account* is left to the page, which must offer it.
 */
export function PublicHeader({
  signedIn,
  onNavigate,
}: {
  /**
   * Signed in, the header offers the map; signed out, the way in; `undefined` while the session is
   * still loading (an open page renders before it knows), neither.
   */
  signedIn: boolean | undefined;
  onNavigate?: Navigate;
}) {
  return (
    <div className="@container/header flex-none">
      <header className="flex h-top flex-none items-center gap-(--space-2) border-0 border-line border-b border-solid px-bar-x">
        <PublicLink
          href="/"
          onNavigate={onNavigate}
          className="flex items-center outline-none focus-visible:shadow-focus"
        >
          <Logo className="h-[1.375rem]" />
        </PublicLink>
        <span className="ml-auto flex gap-(--space-2)">
          {signedIn === undefined ? null : signedIn ? (
            <PublicLink href="/" onNavigate={onNavigate} className={buttonVariants()}>
              {FOOTER.openMap}
            </PublicLink>
          ) : (
            <>
              <PublicLink href="/sign-in" onNavigate={onNavigate} className={buttonVariants()}>
                {HOME.signIn}
              </PublicLink>
              <PublicLink
                href="/sign-up"
                onNavigate={onNavigate}
                className={cn(WAY_IN, 'hidden @min-[30rem]/header:inline-flex')}
              >
                {HOME.signUp}
              </PublicLink>
            </>
          )}
        </span>
      </header>
    </div>
  );
}

export function PublicFrame({
  signedIn,
  onNavigate,
  children,
}: {
  /** Who is looking, as `PublicHeader` takes it. */
  signedIn: boolean | undefined;
  onNavigate?: Navigate;
  children: ReactNode;
}) {
  return (
    <div
      data-surface="skater"
      data-slot="public-frame"
      className="@container/public flex min-h-(--app-h) flex-col bg-bg font-(family-name:--family-sans) text-fg"
    >
      <PublicHeader signedIn={signedIn} onNavigate={onNavigate} />
      <main className="mx-auto flex w-full max-w-[44rem] flex-1 flex-col px-(--space-4) pt-(--space-8) pb-(--space-14) @min-[48rem]/public:pt-(--space-10)">
        {children}
      </main>
      <footer className="flex-none border-0 border-line border-t border-solid">
        <div className="mx-auto flex w-full max-w-[44rem] flex-col gap-(--space-3) px-(--space-4) py-(--space-6)">
          <nav aria-label={FOOTER.navLabel}>
            {/* On a phone each link is a finger tall, and that height is the gap between lines. */}
            <ul className="m-0 flex list-none flex-wrap gap-x-(--space-4) gap-y-(--space-2) p-0 text-assist @max-[48rem]/public:gap-y-0">
              {FOOT_LINKS.map((link) => (
                <li key={link.href}>
                  <PublicLink
                    href={link.href}
                    onNavigate={onNavigate}
                    className="text-fg2 underline-offset-[3px] outline-none hover:text-fg hover:underline focus-visible:shadow-focus @max-[48rem]/public:inline-flex @max-[48rem]/public:min-h-(--space-10) @max-[48rem]/public:items-center"
                  >
                    {link.label}
                  </PublicLink>
                </li>
              ))}
            </ul>
          </nav>
          <p className="m-0 text-assist text-fg3">
            <a
              href={SUPPORT_MAILTO}
              className={cn(
                TEXT_LINK,
                '@max-[48rem]/public:inline-flex @max-[48rem]/public:min-h-(--space-10) @max-[48rem]/public:items-center',
              )}
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}

/** A public page's heading: the kicker over the display line, as the app's other pages set them. */
export function PublicHeading({ kicker, title }: { kicker: string; title: string }) {
  return (
    <div className="mb-(--space-6) flex flex-col gap-heading">
      <span className="font-medium text-fg3 text-kick uppercase leading-none tracking-kick">
        {kicker}
      </span>
      <h1 className="m-0 font-semibold text-disp text-fg uppercase leading-[1.1] tracking-disp">
        {title}
      </h1>
    </div>
  );
}

/** Running text on a public page: the body step, in the reading color. */
export const PROSE = 'm-0 text-pretty text-body text-fg1 leading-body';

/** A heading inside a public page. */
export const PROSE_HEADING =
  'm-0 mt-(--space-6) font-semibold text-fg text-kick uppercase leading-none tracking-kick';

export { TEXT_LINK };
