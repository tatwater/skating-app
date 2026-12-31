import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faXmark } from '@fortawesome/sharp-light-svg-icons';
import { type PostSheet, reportsInTimeOrder } from '@skating/core';
import { type ReactNode, useEffect, useRef } from 'react';
import { Button } from '@/components/kit/button';
import { useBodyOutlines } from '@/lib/bodyOutlines';
import { sheetCandidates } from '@/lib/sheetCandidates';
import { updateSheet } from '@/lib/sheetStore';
import {
  dismissMoved,
  homeChanges,
  type MovedAside,
  photosHome,
  photosThere,
  stillAside,
  trackCanGoHome,
  trackHome,
  useMoved,
  wordsNow,
} from './movedAside';
import { placesThatGo } from './offItsLake';

/**
 * What went to another Report than the one it was given to, over the questions, each with the press
 * that puts it back where they meant and the one that goes to it (`movedAside`). Newest first, and
 * brought into view: it's news about what was just done, maybe from the other end of the sheet.
 */
export function MovedNotes({
  post,
  activeId,
  onActivate,
}: {
  post: PostSheet;
  activeId: string;
  onActivate: (reportId: string) => void;
}) {
  const outlines = useBodyOutlines();
  const shown = useMoved()
    .filter((a) => stillAside(post, a))
    .reverse();
  const root = useRef<HTMLDivElement>(null);
  const newest = shown[0]?.id;
  useEffect(() => {
    if (newest !== undefined) root.current?.scrollIntoView?.({ block: 'nearest' });
  }, [newest]);
  if (shown.length === 0) return null;

  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const ordered = reportsInTimeOrder(post);
  const numbered = (id: string) => `report ${ordered.findIndex((r) => r.id === id) + 1}`;
  const goTo = (id: string) => {
    onActivate(id);
    // The button pressed may be gone: on to the tab it opened.
    const sheet = root.current?.closest('[data-slot="report-sheet"]');
    requestAnimationFrame(() =>
      sheet
        ?.querySelector<HTMLElement>(`[data-report="${CSS.escape(id)}"] [role="tab"]`)
        ?.focus({ preventScroll: true }),
    );
  };

  const note = (aside: MovedAside): ReactNode => {
    if (aside.kind === 'words') return null;
    const home = post.reports.find((r) => r.id === aside.homeId);
    /* v8 ignore next -- `stillAside` has it on the Post. */
    if (home === undefined) return null;
    const [went, ...more] = aside.kind === 'track' ? [aside.went] : aside.went;
    const there = more.length === 0 ? went?.after.id : undefined;
    const can = aside.kind === 'photos' || trackCanGoHome(post, aside);
    const putHome = () => {
      updateSheet((p) =>
        aside.kind === 'photos'
          ? photosHome(p, aside, sheetCandidates(p, outlines))
          : trackHome(p, aside, timeZone, () => crypto.randomUUID()),
      );
      dismissMoved(aside.id);
      goTo(home.id);
    };
    return (
      <>
        {aside.kind === 'track' && can ? (
          <TrackHomeWords
            to={numbered(home.id)}
            changes={homeChanges(home, aside, timeZone)}
            goes={placesThatGo(home)}
          />
        ) : null}
        <span className="flex flex-wrap gap-(--space-2) pt-(--space-1)">
          {can ? (
            <Button size="xs" data-attr="moved-put-back" onClick={putHome}>
              {aside.kind === 'track' || photosThere(post, aside).length === 1
                ? 'Put it'
                : 'Put them'}{' '}
              on {numbered(home.id)}
            </Button>
          ) : null}
          {there !== undefined && there !== activeId ? (
            <Button size="xs" data-attr="moved-go-to" onClick={() => goTo(there)}>
              Go to {numbered(there)}
            </Button>
          ) : null}
        </span>
      </>
    );
  };

  return (
    <div ref={root} data-slot="moved-notes" className="flex flex-col gap-(--space-3)">
      {shown.map((aside) => (
        <MovedNote
          key={aside.id}
          // `stillAside` has them.
          words={wordsNow(post, aside) ?? aside.words}
          // A track's is a toast as well, which has already read it out.
          quiet={aside.kind === 'track'}
          onDismiss={() => dismissMoved(aside.id)}
        >
          {note(aside)}
        </MovedNote>
      ))}
    </div>
  );
}

/** What putting the track back changes on that Report, said before it's pressed. */
export function TrackHomeWords({
  to,
  changes: { lake, times },
  goes,
}: {
  to: string;
  changes: ReturnType<typeof homeChanges>;
  goes: string | null;
}) {
  if (lake === null && !times) return null;
  return (
    <span>
      {lake !== null
        ? `On ${to}, it would move that report to ${lake}${times ? ' and set its times' : ''}. Your answers there stay.${goes === null ? '' : ` ${goes}`}`
        : `On ${to}, its times would replace the ones you gave. Your other answers there stay.`}
    </span>
  );
}

/** One line of news on the sheet, what can be done about it, and its dismiss (5.17.1's). */
export function MovedNote({
  words,
  quiet = false,
  onDismiss,
  children,
}: {
  words: string;
  /** Said out loud somewhere else already. */
  quiet?: boolean;
  onDismiss: () => void;
  children?: ReactNode;
}) {
  return (
    <div
      {...(quiet ? {} : { role: 'status' })}
      data-slot="photo-sort-note"
      className="flex items-start gap-(--space-3) border border-solid border-line2 p-(--space-3) text-assist leading-body text-fg2 [text-wrap:pretty]"
    >
      <span className="flex flex-1 flex-col gap-(--space-1)">
        <span className="text-fg1">{words}</span>
        {children}
      </span>
      <button
        type="button"
        aria-label="Dismiss"
        data-attr="photo-sort-dismiss"
        onClick={onDismiss}
        className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-fg2 outline-none hover:text-fg focus-visible:shadow-focus"
      >
        <FontAwesomeIcon icon={faXmark} />
      </button>
    </div>
  );
}
