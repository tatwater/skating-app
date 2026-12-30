import type { MouseEvent, ReactNode } from 'react';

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
  label,
  current,
  children,
}: {
  href: string;
  onNavigate?: Navigate;
  className?: string;
  /** The link's name, where what it shows doesn't say it (the logo). */
  label?: string;
  /** This is the page being read. */
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      className={className}
      aria-label={label}
      aria-current={current ? 'page' : undefined}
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
