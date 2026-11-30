import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faSpinnerThird } from '@fortawesome/sharp-regular-svg-icons';
import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';

/**
 * **A spinner the size of the words beside it** — a kit candidate (the kit has none of its own; the
 * pieces that spin today draw the same glyph inline: `LiveMark`'s *Checking*, the kit button's
 * pending state). The sharp-regular third-circle at `1em`, in the text's own color unless a class
 * says otherwise, so it sits on the line of whatever it follows without moving the line's height.
 *
 * Decorative: it is `aria-hidden`, and the words around it say what is loading (a reader-only line,
 * `aria-busy` on the region). It turns only under `motion-safe:` — reduced motion leaves it still,
 * which still reads as *working*.
 */
export function Spinner({ className, ...props }: Omit<ComponentProps<'span'>, 'children'>) {
  return (
    <span
      data-slot="spinner"
      aria-hidden="true"
      className={cn('inline-flex shrink-0 items-center', className)}
      {...props}
    >
      <FontAwesomeIcon icon={faSpinnerThird} className="h-[1em] motion-safe:animate-spin" />
    </span>
  );
}
