/** Shows an answer's place and puts the author in it, without the browser's own jump on focus. */
export function bringTo(node: HTMLElement | null): void {
  node?.scrollIntoView?.({ block: 'start' });
  node?.focus({ preventScroll: true });
}

/**
 * Where a refused *Post* sends the author: the lake if it has none yet, else the first question
 * marked *Needed*, as they read down the page — or the photos, while one has no lake. Focus lands on the question's own row, which says what
 * it is and that it's needed; the accident's has no such row, so there it's the first answer.
 */
function firstGap(sheet: ParentNode, photos: boolean): HTMLElement | null {
  if (photos) return sheet.querySelector<HTMLElement>('[data-unassigned] button');
  const lake = sheet.querySelector<HTMLElement>('[data-attr="which-lake-search"]');
  if (lake !== null) return lake;
  const gap = sheet.querySelector('[data-gap]');
  // Nothing missing: the box whose words are past their limit, or an answer with
  // something still to give: a reading's number, how something was seen.
  if (gap === null) {
    const wrong = sheet.querySelector<HTMLElement>('[data-too-long], [data-to-fix]');
    return wrong?.matches('[data-to-fix]')
      ? (wrong.querySelector<HTMLElement>('input') ?? wrong.querySelector<HTMLElement>('button'))
      : wrong;
  }
  return (
    gap.querySelector<HTMLElement>(
      '[data-slot="accident-who"] button, [data-slot="sheet-section-trigger"]',
    ) ?? null
  );
}

/**
 * Goes there, and stays with it while the question unfolds: near the end of the sheet there's
 * nothing under it to scroll to until its answers are open. Returns a way to stop.
 */
export function goToFirstGap(sheet: ParentNode, { photos = false } = {}): () => void {
  return goTo(firstGap(sheet, photos));
}

/** Goes to one answer in the sheet, the same way. */
export function goTo(at: HTMLElement | null): () => void {
  bringTo(at);
  const panel = at
    ?.closest('[data-slot="sheet-section"], [data-gap]')
    ?.querySelector('[data-slot="collapsible-content"]');
  if (at === null || !panel || typeof ResizeObserver === 'undefined') return () => {};
  const unfolding = new ResizeObserver(() => at.scrollIntoView({ block: 'start' }));
  const stop = () => {
    unfolding.disconnect();
    for (const event of THEIRS) window.removeEventListener(event, stop, true);
  };
  unfolding.observe(panel);
  // The moment they do anything the page is theirs again.
  for (const event of THEIRS) window.addEventListener(event, stop, true);
  return stop;
}

const THEIRS = ['pointerdown', 'wheel', 'touchmove', 'keydown'] as const;
