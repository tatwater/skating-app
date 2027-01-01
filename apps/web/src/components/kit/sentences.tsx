import { unbroken } from '@skating/core';
import { Fragment } from 'react';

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

export { NeverSafe, Sentences };
