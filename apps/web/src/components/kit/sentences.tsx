import { unbroken } from '@skating/core';
import { Fragment, type ReactNode } from 'react';

/**
 * A few words over a map, each sentence starting its own line where they don't all fit on one, and never broken
 * inside a "not … safe" (`unbroken`). The screen's own rules for long words are left out of it: they'd break that.
 */
function Sentences({ children }: { children: string }) {
  return children.split(/(?<=[.?!]) /).map((sentence, i) => (
    <Fragment key={sentence}>
      {i > 0 && ' '}
      <span data-slot="sentence" className="inline-block [overflow-wrap:normal]">
        {unbroken(sentence)}
      </span>
    </Fragment>
  ));
}

/**
 * Words with an unbreakable "not … safe", in a column of their own: no bigger than keeps that whole in it, where
 * somebody has the text at twice its size on a small phone. At the usual size it changes nothing.
 */
function KeptWhole({ children }: { children: ReactNode }) {
  return (
    <span className="@container block">
      <span className="block text-[length:min(1em,8.8cqi)]">{children}</span>
    </span>
  );
}

/**
 * Prose with a "never … safe" too long to be unbreakable at any size: it starts its own line before it breaks, and
 * only where even that hasn't the room does it take two.
 */
function NeverSafe({ children }: { children: string }) {
  const [before, said, after] = children.split(/\b((?:not|never)\b[^.!?;]*?\bsafe\b[.,;]?)/);
  return (
    <>
      {before}
      {said !== undefined && <span className="inline-block text-balance">{said}</span>}
      {after}
    </>
  );
}

export { KeptWhole, NeverSafe, Sentences };
