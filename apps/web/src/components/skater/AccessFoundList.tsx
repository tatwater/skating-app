import type { AccessFound } from './accessFound';

/** What a report's author found getting on, place by place, where else they parked, then their own line. */
export function AccessFoundList({
  found,
  notes,
  parked = null,
}: {
  found: readonly AccessFound[];
  notes: readonly string[];
  /** The lot they parked at and said nothing more of (`parkedLine`). */
  parked?: string | null;
}) {
  return (
    <div data-slot="access-found" className="flex flex-col gap-(--space-1_5)">
      <ul className="m-0 flex list-none flex-col gap-(--space-1) p-0">
        {found.map(({ place, found: words }, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, and two lots can share a name.
          <li key={i} className="text-assist text-fg1">
            <span className="text-fg2">{place}:</span> {words}
          </li>
        ))}
        {parked !== null && <li className="text-assist text-fg1">{parked}</li>}
      </ul>
      {notes.map((note) => (
        <p key={note} className="m-0 text-assist whitespace-pre-wrap text-fg1">
          {note}
        </p>
      ))}
    </div>
  );
}
