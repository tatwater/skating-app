import {
  mayBeAnothers,
  type PostSheet,
  reportEndMs,
  type SheetReport,
  selectedChips,
  sheetReducer,
  unassignedPhotos,
} from '@skating/core';

/**
 * When someone got off the ice, as the sheet guesses it on a phone until they say: the last of the
 * report's photos, else the minute the sheet opened (`EndTimePanel`). A guess is on the sheet as any
 * answer is, marked `defaulted`, so the rules that sort photos by day have to be told it isn't one:
 * a photo's own time says more than the sheet's guess, and never more than the author.
 */

/**
 * The end time the *author* gave, if any: neither a guess, which refuses no track or photo from
 * another day, nor nothing.
 */
export function authoredEndMs(report: SheetReport): number | undefined {
  const [chip] = selectedChips(report.sheet, 'endTime');
  return chip === undefined || chip.defaulted === true ? undefined : chip.value.ms;
}

/** The guess on a Report, if that is what its end time is. */
export function guessedEndMs(report: SheetReport): number | undefined {
  const [chip] = selectedChips(report.sheet, 'endTime');
  return chip?.defaulted === true ? chip.value.ms : undefined;
}

export function withGuess(report: SheetReport, ms: number): SheetReport {
  const sheet = sheetReducer(report.sheet, {
    type: 'select',
    field: 'endTime',
    key: 'pinned',
    value: { ms, precision: 'minute' },
    defaulted: true,
  });
  return { ...report, sheet };
}

/** Takes the guess off, leaving the question as it was: a `deselect` would be the author's answer. */
export function withoutGuess(report: SheetReport): SheetReport {
  if (guessedEndMs(report) === undefined) return report;
  const { fields } = report.sheet;
  return {
    ...report,
    sheet: {
      ...report.sheet,
      fields: { ...fields, endTime: { ...fields.endTime, chips: [] } },
    },
  };
}

const MINUTE_MS = 60_000;

/**
 * What a Report's photos say of when it ended: the last one's minute. `null` when they can't say (two
 * days of them, or a camera whose clock is ahead), and then neither can the time the sheet opened;
 * `undefined` when none has a time. Photos no Report has taken yet count where there is only the one,
 * unless their place may be another lake's (`mayBeAnothers`).
 */
export function endFromPhotos(
  post: PostSheet,
  report: SheetReport,
  { now, dayOf }: { now: number; dayOf: (ms: number) => string },
): number | null | undefined {
  const photos =
    post.reports.length === 1
      ? [...report.photos, ...unassignedPhotos(post).filter((p) => !mayBeAnothers(p))]
      : report.photos;
  const times = photos.flatMap((p) => (p.takenAtMs === undefined ? [] : [p.takenAtMs]));
  if (times.length === 0) return undefined;
  const last = Math.max(...times);
  if (last > now || dayOf(last) !== dayOf(Math.min(...times))) return null;
  return Math.floor(last / MINUTE_MS) * MINUTE_MS;
}

/** The Post as the author has it: every guess off, for a rule that sorts by what's been said. */
export function withoutGuesses(post: PostSheet): PostSheet {
  return post.reports.some((r) => guessedEndMs(r) !== undefined)
    ? { ...post, reports: post.reports.map(withoutGuess) }
    : post;
}

/**
 * Puts back what {@link withoutGuesses} took off, on the Reports that still have no end: guessed again
 * from the photos they hold now, so a guess is never left standing against them.
 */
export function guessAgain(
  post: PostSheet,
  before: PostSheet,
  opts: Parameters<typeof endFromPhotos>[2],
): PostSheet {
  let next = post;
  for (const was of before.reports) {
    const guess = guessedEndMs(was);
    const now = next.reports.find((r) => r.id === was.id);
    if (guess === undefined || now === undefined || reportEndMs(now) !== undefined) continue;
    const end = endFromPhotos(next, now, opts);
    if (end === null) continue;
    const guessed = withGuess(now, end ?? guess);
    next = { ...next, reports: next.reports.map((r) => (r.id === was.id ? guessed : r)) };
  }
  return next;
}
