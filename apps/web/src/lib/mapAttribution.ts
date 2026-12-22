/**
 * The map's credits, folded behind an ⓘ from the moment they exist.
 *
 * **Compact: the credits live behind an ⓘ rather than across the map** (A06e §1.4, founder ask:
 * *"can we keep all attribution strings in the sidebar/drawer, instead of over the map itself?"*;
 * again 2026-11-07: *collapsed by default*).
 *
 * MapLibre's own compact mode *is* that affordance, and using it beats hand-rolling one for a reason
 * that outlives any phase: the control unions the `attribution` of every **active source**, so a
 * layer's credit (a winter frame's Copernicus line, the console's NAIP) appears the moment its source
 * is added and disappears when it is removed, with nothing to remember. A hand-composed string is
 * the version that goes stale the first time someone adds a layer.
 *
 * It also settles the ODbL question rather than skirting it. OSM's guidance wants the credit in the
 * corner of a browsable map *or* behind a clearly-labeled affordance on the map itself — an ⓘ that
 * stays on the map is the second of those. Credits reachable only from a drawer, on a map that
 * renders perfectly well with no drawer open, would be the configuration that risks it.
 *
 * ⚠ **`compact` does not mean *collapsed*, and MapLibre only decides it late.** The control mounts
 * before any source has loaded, so its first pass finds no credits, marks itself
 * `maplibregl-attrib-empty`, and *skips* compacting. The first source's metadata then re-runs
 * `_updateCompact`, which adds `maplibregl-compact` **and** `maplibregl-compact-show` — expanded —
 * and only a `drag` ever folds it again (not a zoom, not a click, not a fly-to). So a map that is
 * read rather than dragged wore *"© OpenStreetMap contributors | Copernicus Sentinel data 2025–2026"*
 * across its foot all session. The earlier fix removed the show class at mount, which was a no-op:
 * at mount there was nothing compact to fold yet.
 *
 * So the fold happens at the one moment MapLibre compacts the control, whenever that is: the first
 * `_updateCompact` that leaves it compact also drops `compact-show` and the `<details>`' `open` —
 * exactly what MapLibre's own minimize path and its toggle leave behind, so its toggle keeps working
 * from there (it reads the show class, and the native `<summary>` flips `open`). Once only: after
 * that the ⓘ is the skater's, and a source arriving later never re-folds what they opened.
 *
 * **One credit no source can declare: the contours'.** Whose contour lines are on screen is only
 * known once their features are read, so the contour source carries no `attribution`; the canvas
 * hands the credit in through `setExtraAttribution`, which keeps it in MapLibre's own
 * `customAttribution` and asks the control to rebuild. It is the same rebuild a source arriving runs,
 * so the fold above and the theme (all CSS, `styles/app.css`) see nothing new.
 *
 * **One credit per line, OpenStreetMap's first** (the founder, 2026-12-21: *"stack the
 * attributions instead of running them in one long wrapping line"*). MapLibre joins the credits
 * with ` | `, shortest first, each separator its own text node; after every rebuild the credits are
 * regrouped into a line each (`stackCredits`), the links inside them untouched. OpenStreetMap's
 * leads because the license asks for it, whatever its length; the rest keep MapLibre's order. The
 * regrouping runs after MapLibre's own rebuild, never instead of it, so the dedupe, the fold and
 * MapLibre's "nothing changed" check all work as before.
 */

import * as maplibregl from 'maplibre-gl';

/** The class each credit's line carries. */
export const CREDIT_LINE_CLASS = 'map-credit-line';

/** The credit that leads the stack: the license asks for OpenStreetMap's to be seen. */
const leadsTheStack = (line: HTMLElement) => /OpenStreetMap/i.test(line.textContent ?? '');

/**
 * Regroup MapLibre's joined credits into one line each, OpenStreetMap's first. MapLibre writes each
 * credit's nodes with a separate ` | ` text node between them, which is what splits them here. A
 * credit whose own markup put a bare ` | ` text between two of its links would split in two as well;
 * none of this map's credits does, and one that did would still show every word and link, only on
 * two lines. Run on credits already stacked (MapLibre skipped a rebuild because nothing changed), it
 * leaves them as they are.
 */
export function stackCredits(inner: HTMLElement): void {
  const nodes = [...inner.childNodes];
  if (
    nodes.length > 0 &&
    nodes.every((n) => n instanceof HTMLElement && n.classList.contains(CREDIT_LINE_CLASS))
  ) {
    return;
  }
  const groups: Node[][] = [[]];
  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent === ' | ') groups.push([]);
    else groups[groups.length - 1]?.push(node);
  }
  const lines = groups
    .filter((group) => group.length > 0)
    .map((group) => {
      const line = document.createElement('span');
      line.className = CREDIT_LINE_CLASS;
      line.append(...group);
      return line;
    });
  const lead = lines.findIndex(leadsTheStack);
  if (lead > 0) lines.unshift(...lines.splice(lead, 1));
  inner.replaceChildren(...lines);
}

/** The credit as text: `customAttribution` is HTML, and a tile's agency label is data. */
const asHtmlText = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

export class FoldedAttributionControl extends maplibregl.AttributionControl {
  constructor() {
    super({ compact: true });
    // MapLibre's `_updateCompact` is an arrow-function field, so it is wrapped here rather than
    // overridden; `onAdd` reads the field when it subscribes to `resize`, after this has run.
    const updateCompact = this._updateCompact;
    let folded = false;
    this._updateCompact = () => {
      updateCompact();
      const container = this._container;
      if (folded || !container.classList.contains('maplibregl-compact')) return;
      folded = true;
      container.classList.remove('maplibregl-compact-show');
      container.removeAttribute('open');
    };
    // MapLibre's own fold, on the first `drag` after the skater opened the credits, drops the show
    // class but leaves `open`, so the `<summary>` would go on announcing *expanded* over a folded
    // plate. Closing the `<details>` with it keeps the two in step for assistive tech.
    const minimize = this._updateCompactMinimize;
    this._updateCompactMinimize = () => {
      const wasShown = this._container.classList.contains('maplibregl-compact-show');
      minimize();
      if (wasShown && !this._container.classList.contains('maplibregl-compact-show')) {
        this._container.removeAttribute('open');
      }
    };
  }

  /** MapLibre's rebuild, then the credits stacked a line each. */
  override _updateAttributions(): void {
    super._updateAttributions();
    // `_innerContainer` exists only once the control is added; MapLibre's own rebuild bails before.
    if (this._innerContainer) stackCredits(this._innerContainer);
  }

  /**
   * Show `text` with the sources' credits, replacing whatever was set before — or drop it with
   * `null`. Replacing (one slot, not a list kept here) is what keeps a credit from going stale or
   * doubling when the lines in view change hands; MapLibre then dedupes it against the sources'
   * credits as it does theirs against each other. A list is several credits at once (the contours'
   * and the Tracks layer's), each on its own line. Safe before the control is added: `onAdd` reads
   * it.
   */
  setExtraAttribution(text: string | readonly string[] | null): void {
    const credits = (typeof text === 'string' ? [text] : (text ?? []))
      .map((t) => t.trim())
      .filter((t) => t !== '')
      .map(asHtmlText);
    this.options.customAttribution =
      credits.length === 0 ? undefined : credits.length === 1 ? credits[0] : credits;
    // Rebuilds only when the joined credits changed, and only then re-runs the (wrapped) compact.
    if (this._map) this._updateAttributions();
  }
}
