import { Fragment, type ReactNode } from 'react';

import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/links';

import { TEXT_LINK } from './PublicFrame';

/**
 * A document's own words with every mention of the support address made a link to write to it,
 * so a reader presses the address beside the line that names it. The words are unchanged.
 */
export function MailLinked({ text }: { text: string }): ReactNode {
  const parts = text.split(SUPPORT_EMAIL);
  if (parts.length === 1) return text;
  return parts.map((part, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: a piece is its place in the sentence
    <Fragment key={i}>
      {i > 0 && (
        <a href={SUPPORT_MAILTO} className={TEXT_LINK}>
          {SUPPORT_EMAIL}
        </a>
      )}
      {part}
    </Fragment>
  ));
}
