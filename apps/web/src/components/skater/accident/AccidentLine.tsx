import type { ReactNode } from 'react';

import { WarningLine } from '../../kit/warning-line';

/** The link at the end of the line, in the warning line's own underline. */
export const ACCIDENT_LINK =
  'font-medium whitespace-nowrap text-fg underline decoration-fg3 underline-offset-[3px] outline-none hover:decoration-fg focus-visible:shadow-focus';

/**
 * *Someone went through the ice here* (D503), on a lake's page and on the pin: that it happened and
 * when, in core's words, and the way to the story. Nothing about who, and nothing about how they are.
 */
export function AccidentLine({
  line,
  children,
  className,
}: {
  line: string;
  /** The link to the report, when there's one to read. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <WarningLine
      data-attr="accident-line"
      lead={line}
      {...(className !== undefined ? { className } : {})}
    >
      {children}
    </WarningLine>
  );
}
