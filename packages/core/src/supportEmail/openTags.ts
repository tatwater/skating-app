/**
 * **Which elements are open**, for the one thing `emailText` needs of them: whether an end tag met
 * inside an `<svg>` or `<math>` closes an HTML element *around* it. A browser then closes the
 * drawing too, so `<td><svg><path></td><td>words` shows `words`; missing it loses the rest of a
 * person's email. Not a tree builder: names on a stack, with the rules of WHATWG HTML §13.2.6 that
 * decide what an end tag reaches.
 *
 * **Where it is simpler than a browser, it keeps an element open that a browser has closed**, which
 * ends a drawing early and shows words: a `<td>` doesn't close the cell before it, and a `<b>`
 * opened in a cell isn't forgotten when the cell closes.
 *
 * Every step is constant time, but for closing, which removes each entry once. So the whole stays
 * linear in the number of tags, however they nest: nothing here ever walks the stack to search it.
 */

/** Elements with no content and no end tag. `image` is read as `img`. */
const VOID = new Set(
  (
    'area base basefont bgsound br col embed frame hr image img input keygen link meta param ' +
    'source track wbr'
  ).split(' '),
);

/** Tags that open nothing when they are met again, and whose end tags close nothing. */
const DOCUMENT = new Set(['html', 'head', 'body']);

/**
 * HTML's formatting elements: one closed by the end of an element around it is opened again at the
 * next words, so it stays open until its own end tag.
 */
const FORMATTING = new Set('a b big code em font i nobr s small strike strong tt u'.split(' '));

/** HTML's "special" elements (void ones aside): an end tag naming any other stops at one. */
const SPECIAL = new Set(
  (
    'address applet article aside blockquote button caption center colgroup dd details dir div dl ' +
    'dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 header hgroup iframe li ' +
    'listing main marquee menu nav noembed noframes noscript object ol p plaintext pre script ' +
    'search section select style summary table tbody td template textarea tfoot th thead title tr ' +
    'ul xmp'
  ).split(' '),
);

/** The elements an end tag can't reach past, as `</div>` in a cell leaves a div around the table. */
const SCOPE = new Set('applet caption marquee object table td template th'.split(' '));

/** The parts of a table, whose end tags are stopped only by a table inside them. */
const TABLE_PARTS = new Set('caption colgroup table tbody td tfoot th thead tr'.split(' '));

/** The blocks whose start ends an open `<p>`. */
const ENDS_P = new Set(
  (
    'address article aside blockquote center dd details dialog dir div dl dt fieldset figcaption ' +
    'figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext ' +
    'pre search section summary ul xmp'
  ).split(' '),
);

/** The parts of a table a browser puts around one written without them, and what will do instead. */
const IMPLIED = new Map([
  ['td', ['tr']],
  ['th', ['tr']],
  ['tr', ['tbody', 'thead', 'tfoot']],
]);

const HEADING = /^h[1-6]$/;

/** Marks kept beside the names; no tag's name starts with `#`. */
const IS_SPECIAL = '#special';
const IS_SCOPE = '#scope';
const IS_TABLE = '#table';
const IS_HEADING = '#heading';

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

  push(labels: readonly string[]): void {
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

  /** Removes the entry at `size` and every one above it. */
  cutTo(size: number): void {
    while (this.entries.length > size) {
      for (const label of this.entries.pop() as readonly string[]) this.places.get(label)?.pop();
    }
  }
}

/** The HTML elements open at a point in an email. Names are lowercase. */
export class OpenHtml {
  private readonly stack = new LabelStack();
  /** For each formatting name, the stack's size when each one still open began. */
  private readonly formatting = new Map<string, number[]>();

  /** Reads a start tag. */
  open(name: string): void {
    if (DOCUMENT.has(name)) return;
    if (ENDS_P.has(name)) this.close('p');
    if (VOID.has(name)) return;
    if (FORMATTING.has(name)) {
      const begun = this.formatting.get(name);
      if (begun === undefined) this.formatting.set(name, [this.stack.size]);
      else begun.push(this.stack.size);
      return;
    }
    if (TABLE_PARTS.has(name) && name !== 'table') {
      // Outside a table its parts open nothing; inside one, a cell stands in a row, in a body.
      const table = this.stack.last(IS_TABLE);
      if (table < 0) return;
      const around = IMPLIED.get(name);
      if (around?.every((part) => this.stack.last(part) < table)) this.open(around[0] as string);
    }
    const labels = [name];
    if (SPECIAL.has(name)) labels.push(IS_SPECIAL);
    if (SCOPE.has(name)) labels.push(IS_SCOPE);
    if (name === 'table' || name === 'template') labels.push(IS_TABLE);
    if (HEADING.test(name)) labels.push(IS_HEADING);
    this.stack.push(labels);
  }

  /** Whether an end tag `</name>` closes an open element. */
  closes(name: string): boolean {
    return (this.formatting.get(name)?.length ?? 0) > 0 || this.reached(name) >= 0;
  }

  /** Reads an end tag: what it names closes, with what that holds. */
  close(name: string): void {
    const begun = this.formatting.get(name)?.pop();
    if (begun !== undefined) {
      // What it holds closes too, down to the last special element, which outlives it.
      this.stack.cutTo(Math.max(begun, this.stack.last(IS_SPECIAL) + 1));
      return;
    }
    const at = this.reached(name);
    if (at >= 0) this.stack.cutTo(at);
  }

  /** The index of the element `</name>` closes, or -1 when none is open or one between stops it. */
  private reached(name: string): number {
    // Any heading's end tag closes whichever heading is open.
    const at = this.stack.last(HEADING.test(name) ? IS_HEADING : name);
    // Nothing stops a `</template>`.
    if (name === 'template') return at;
    const stopper = TABLE_PARTS.has(name) ? IS_TABLE : SPECIAL.has(name) ? IS_SCOPE : IS_SPECIAL;
    return this.stack.last(stopper) > at ? -1 : at;
  }
}
