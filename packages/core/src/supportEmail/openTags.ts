/**
 * **Which elements are open**, for the one thing `emailText` needs of them: whether an end tag met
 * inside an `<svg>` or `<math>` closes an HTML element *around* it. A browser then closes the
 * drawing too, so `<td><svg><path></td><td>words` shows `words`; missing it loses the rest of a
 * person's email.
 *
 * Not a tree builder. A browser's rules for what a misplaced end tag closes are long, and each one
 * missed would lose somebody's words, so {@link OpenHtml} has none: an element is closed only by
 * its own end tag met while it is the last one open, and in anything misnested it stays open. So
 * well-nested mail is read as a browser reads it, and a guess errs toward ending a drawing too early,
 * which shows its own text, not too late, which loses a person's.
 *
 * Every step is constant time, but for cutting, which removes each entry once. So the whole stays
 * linear in the number of tags, however they nest: nothing here ever searches a stack.
 */

/** Elements with no content and no end tag (`image` is read as `img`). */
const VOID = new Set(
  (
    'area base basefont bgsound br col embed frame hr image img input keygen link meta param ' +
    'source track wbr'
  ).split(' '),
);

/** Elements whose end tag closes nothing a drawing is in. */
const DOCUMENT = new Set(['html', 'head', 'body']);

/** The parts of a table, which a browser adds itself where they are not written. */
const TABLE_PARTS = new Set('caption col colgroup tbody td tfoot th thead tr'.split(' '));

const HEADING = /^h[1-6]$/;
/** Any heading's end tag closes whichever heading is open. */
const sameName = (name: string) => (HEADING.test(name) ? 'h1' : name);

/** Whether a start tag opens an element that stays open. */
export const staysOpen = (name: string) => !VOID.has(name) && !DOCUMENT.has(name);

/** Whether `name` is a part of a table, which only a table can hold. */
export const isTablePart = (name: string) => TABLE_PARTS.has(name);

/** Whether the end tag `</name>` closes one open outside a drawing even from inside its HTML. */
export const reachesOut = (name: string) =>
  name === 'table' || name === 'template' || name === 'noscript' || TABLE_PARTS.has(name);

/**
 * A stack whose entries each carry a few labels, and that knows where the last entry with any label
 * is without searching for it.
 */
export class LabelStack {
  private readonly entries: (readonly string[])[] = [];
  private readonly places = new Map<string, number[]>();

  get size(): number {
    return this.entries.length;
  }

  push(...labels: readonly string[]): void {
    for (const label of labels) {
      const places = this.places.get(label);
      if (places === undefined) this.places.set(label, [this.entries.length]);
      else places.push(this.entries.length);
    }
    this.entries.push(labels);
  }

  /** The index of the last entry labeled `label`, or -1. */
  last(label: string): number {
    return this.places.get(label)?.at(-1) ?? -1;
  }

  /** Whether the last entry of all is labeled `label`. */
  endsWith(label: string): boolean {
    return this.size > 0 && this.last(label) === this.size - 1;
  }

  /** Removes the entry at `size` and every one above it, and returns them, that one first. */
  cutTo(size: number): (readonly string[])[] {
    const cut = this.entries.splice(size);
    for (const labels of cut) for (const label of labels) this.places.get(label)?.pop();
    return cut;
  }
}

/** The HTML elements that may be open at a point in an email. Names are lowercase. */
export class OpenHtml {
  private readonly stack = new LabelStack();

  /** Reads a start tag. */
  open(name: string): void {
    if (!staysOpen(name)) return;
    if (TABLE_PARTS.has(name) && this.stack.last('table') < 0) return; // as a browser ignores it
    this.stack.push(sameName(name));
  }

  /** Reads an end tag. */
  close(name: string): void {
    if (this.endsWith(name)) this.stack.cutTo(this.stack.size - 1);
  }

  /** Whether `</name>` closes the last element open. */
  endsWith(name: string): boolean {
    return this.stack.endsWith(sameName(name));
  }

  /** Whether the end tag `</name>` may close an open element. */
  closes(name: string): boolean {
    return (
      this.stack.last(sameName(name)) >= 0 ||
      (TABLE_PARTS.has(name) && this.stack.last('table') >= 0)
    );
  }
}
