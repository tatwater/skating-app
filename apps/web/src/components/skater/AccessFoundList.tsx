import type { AccessFound } from './accessFound';

/** Where a report's author got on, what they found there, where else they parked, then their own line. */
export function AccessFoundList({
  found,
  notes,
  gotOn = null,
  parked = null,
  hidden = null,
}: {
  found: readonly AccessFound[];
  notes: readonly string[];
  /** The launch they got on at (`gotOnLine`). */
  gotOn?: string | null;
  /** The lot they parked at and said nothing more of (`parkedLine`). */
  parked?: string | null;
  /** Who else sees any of it, when they keep it to themselves (`hiddenAccessLine`). */
  hidden?: string | null;
}) {
  return (
    <div data-slot="access-found" className="flex flex-col gap-(--space-1_5)">
      <ul className="m-0 flex list-none flex-col gap-(--space-1) p-0">
        {gotOn !== null && <li className="text-assist text-fg1">{gotOn}</li>}
        {found.map(({ place, found: words, onlySeenBy }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, and two lots can share a name.
          <li key={i} className="text-assist text-fg1">
            <span className="text-fg2">{place}:</span> {words}
            {onlySeenBy !== undefined && <p className="m-0 text-fg2">{onlySeenBy}</p>}
          </li>
        ))}
        {parked !== null && <li className="text-assist text-fg1">{parked}</li>}
      </ul>
      {notes.map((note) => (
        <p key={note} className="m-0 text-assist whitespace-pre-wrap text-fg1">
          {note}
        </p>
      ))}
      {hidden !== null && <p className="m-0 text-assist text-fg2">{hidden}</p>}
    </div>
  );
}
