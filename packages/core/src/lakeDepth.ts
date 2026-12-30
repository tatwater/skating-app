/**
 * Lake depth: the provenance ladder, the shallow classifier, and the display framing (D68/D69, A06a).
 *
 * **Why a ladder rather than a source.** No single dataset gives us lake depth. Some of what exists is
 * measured (a state agency's depth-sounder transects; LAGOS-US DEPTH's ~65 compiled monitoring sources)
 * and some is modeled (HydroLAKES' `Depth_avg` = volume/area off a 90 m DEM; GLOBathy's `Dmax` from a
 * random forest). A modeled depth is perfectly adequate as a volatility signal and must **not** be
 * rendered like a survey, so every stored depth carries where it came from — and because LAGOS-US holds
 * 17,675 maxima against 6,137 means, a body routinely carries a measured max next to a modeled mean.
 * Provenance is therefore **per measurement**, never per body (D68).
 *
 * **Why shallowness is a boolean.** The decay consumer (D69) needs one bit, and it has to be a bit,
 * because the manual `shallow_early_thaw` `bodyFeature` — which is how a local flags a pond nobody
 * has ever sounded — carries no number and feeds the same input. That flag is permanent infrastructure,
 * not a stand-in: 73% of the corpus sits below every global source's area floor, and small ponds are
 * exactly where "goes out early" is most predictive.
 *
 * The thresholds here are the tunable-magnitude kind (like `HAZARD_DECAY`): the *direction* is locked by
 * physics, the numbers are defaults to refit. Surfaced read-only on the Phase 07-2 tuning page.
 */

import { formatDepth, type Units } from './units';

/**
 * Where a stored depth came from, best first. The order **is** the precedence ladder (D68) — see
 * `DEPTH_SOURCE_RANK`, which derives from this array so the two can never disagree.
 *
 *  - `operator`            — typed into the per-lake editor by a moderator: a state-agency survey read
 *                            off a chart, or local knowledge. Beats every automated rung and is never
 *                            overwritten by an import.
 *  - `state_agency`        — bulk-loaded from a state bathymetry dataset (deferred to A06b, where those
 *                            datasets are fetched for their contours anyway).
 *  - `lagos_us`            — LAGOS-US DEPTH v1.0: *observed* depth compiled from ~65 sources, lakes > 1 ha.
 *  - `alsc_1987`           — the Adirondack Lakes Survey, 1,345 ponds sounded **1984–87**. Measured, so
 *                            it outranks every model below it; four decades old, so it loses to every
 *                            newer measurement above it. See the note under `DEPTH_SOURCES`.
 *  - `hydrolakes_reported` — HydroLAKES `Depth_avg` where `Vol_src` is 1 or 2, i.e. derived from a
 *                            **reported** volume rather than the geostatistical model. Splitting this out
 *                            is free and treating all of HydroLAKES as modeled would discard real data.
 *  - `hydrolakes_modeled`  — HydroLAKES `Depth_avg` where `Vol_src` is 3 (modeled volume ÷ area).
 *  - `globathy`            — GLOBathy `Dmax`, a random forest over shoreline length / area / volume /
 *                            elevation / watershed area, validated at 1,503 waterbodies *globally*.
 *  - `osm_tag`             — an OSM `depth`/`maxdepth` tag. Last not because tags are untrustworthy but
 *                            because inland coverage is near-zero and the tag's datum and units are
 *                            unverifiable per-feature; a real one is usually nautical.
 */
/**
 * ## Where `alsc_1987` sits, and why it is one rung rather than a rule (founder, 2026-08-08)
 *
 * *"ALSC is great for data pre-fill, so we have some data in places we otherwise wouldn't. But it's
 * 40 years old, and from well before 2000, when GPS became available to civilians with high
 * accuracy. We should trust our own coordinates for bodies, not theirs. And we should trust any
 * newer source of depth information that we find, even when they disagree with ALSC."*
 *
 * That resolves into exactly one position on this ladder, and no other machinery:
 *
 * - **Above every model.** Somebody put a line in the water. A sounding taken in 1986 is still a
 *   measurement, and a lake's basin does not move — where the two disagree, the random forest is the
 *   one guessing.
 * - **Below every newer measurement**, which is `state_agency` (the modern state surveys: NH since
 *   2000, VT's 2020 BioBase logs, MA, ME) and `lagos_us`. A newer instrument simply wins, and
 *   because the ladder is *ordered*, that is enforced by position rather than by a special case
 *   anybody has to remember. Nothing needs to know ALSC is old except this array.
 *
 * **And it contributes depth ONLY.** ALSC publishes coordinates, elevation and surface area too, and
 * we take none of them: our polygons are drawn by OSM and NHD, our elevation is 1 m 3DEP LiDAR, and
 * D94 measures area from the polygon we actually store. Its coordinates are pre-GPS and measured
 * out at **sd ~340 m** against our own outlines, so a pond only lands where our polygon contains its
 * point or sits within the shared 500 m proximity bound with its name or area corroborating — the
 * same join every other source gets, and never a looser one. See `scripts/lake-depth/src/alsc.ts`
 * for the measurement behind that, and for the wider name join it argues for.
 */
/**
 * ## Where `cslap` sits, and why it is its own rung (founder, 2026-08-09)
 *
 * NYSDEC's **Citizen Statewide Lake Monitoring Assessment Program** publishes a mean depth for
 * **278 of its 294 New York lakes**, sampled through 2024. It is measured, it is current, and DEC
 * publishes it — but volunteers collect it, which is not the same claim as a NHDES depth-sounder
 * transect. Folding it into `state_agency` would make those two indistinguishable in a stored row
 * and in the caption; a separate rung keeps the difference visible at no cost, because the ladder is
 * ordered and position *is* the precedence rule.
 *
 * **Above `lagos_us` deliberately, even though LAGOS-US probably contains it.** LAGOS-US DEPTH is a
 * compilation of ~65 programs and CSLAP is plausibly one of them — so where the two disagree, this
 * is the primary source and that is the compilation, one re-publication removed and possibly a
 * decade stale. A primary beats its own aggregator.
 *
 * It contributes **mean depth only**: the program does not publish a maximum.
 */
export const DEPTH_SOURCES = [
  'operator',
  'state_agency',
  'cslap',
  'lagos_us',
  'alsc_1987',
  'hydrolakes_reported',
  'hydrolakes_modeled',
  'globathy',
  'osm_tag',
] as const;

export type DepthSource = (typeof DEPTH_SOURCES)[number];

/** Precedence rank, 0 = best. Derived from `DEPTH_SOURCES` order so there is one ordering, not two. */
export const DEPTH_SOURCE_RANK: Record<DepthSource, number> = Object.fromEntries(
  DEPTH_SOURCES.map((source, i) => [source, i]),
) as Record<DepthSource, number>;

/**
 * Sources whose numbers come from someone putting an instrument in the water. Drives the display
 * framing (D3): a measured depth reads plainly and names its source, a modeled one reads as an estimate.
 * `osm_tag` counts — a mapper read it off something — while every global rung does not.
 */
const MEASURED_DEPTH_SOURCES = new Set<DepthSource>([
  'operator',
  'state_agency',
  // Volunteers, but they went out in a boat with a line. See `DEPTH_SOURCES` for why the *rung* is
  // separate while the *framing* is the same.
  'cslap',
  'lagos_us',
  // Somebody put a line in the water in 1986. Its **label** carries the vintage rather than this
  // set carrying an exception — see `DEPTH_SOURCE_LABELS`, where it reads "1984–87 Adirondack
  // survey". Framing a forty-year-old sounding as measured is honest; framing it as measured
  // *without saying when* is not, and the label is the place that belongs.
  'alsc_1987',
  'osm_tag',
]);

export function isMeasuredDepthSource(source: DepthSource): boolean {
  return MEASURED_DEPTH_SOURCES.has(source);
}

/**
 * A depth is *shallow* at or below this mean depth. 3 m is the **conventional** shallow/polymictic
 * boundary in limnology: such a basin mixes to the bottom, so it sheds heat fast enough to take first ice
 * and warms fast enough to go out first.
 *
 * Left at the convention deliberately (founder call, 2026-07-30) rather than tuned by taste — it is the
 * one number here with outside support, and moving it drags `SHALLOW_MAX_DEPTH_M` with it, since that is
 * derived *from* this. Change it when real data says to, not before.
 */
export const SHALLOW_MEAN_DEPTH_M = 3;

/**
 * The max-depth fallback, used only when a body has no mean depth — **the common case**, since LAGOS-US
 * carries roughly three times more maxima than means and GLOBathy gives *only* a max.
 *
 * **7 m is the middle of a wide band, not a derived number, and it is deliberately on the generous side.**
 * It comes from `SHALLOW_MEAN_DEPTH_M / 0.4`, using a typical basin mean:max ratio — but that ratio
 * (Hutchinson's volume development, `Dv = 3 × mean/max`) runs from ~0.33 for a cone to ~0.6 for a
 * flat-bottomed basin, which puts the honest range at **5–9 m**. Worse, it varies *with the thing being
 * classified*: flat shallow ponds sit at the high end, so a genuinely shallow pond often has a max nearer
 * 5–6 m. On that alone 7 m over-classifies.
 *
 * **The errors are asymmetric, and that is why it stays high.** Under D69 being shallow only amplifies the
 * *thaw* term, so a false positive makes a `refreeze_healed`/`rotten` warning linger and prompts a ridge
 * recheck sooner — costs bounded by the never-hide rule and the map's opacity floor. A false negative
 * loses the signal outright on a lake that deserved it. Cheap error, expensive error: lean generous.
 *
 * The false negative has a named shape worth remembering: a broad shallow sheet with one deep hole or a
 * dredged channel — mean 2 m, max 9 m — reads as not shallow. Two things already catch it, and they are
 * the reason this is a limitation rather than a hole: a mean **always wins** when we have one, and a
 * moderator's `shallow_early_thaw` flag overrides the number entirely.
 *
 * **How this gets settled, rather than argued (founder call, 2026-07-30).** LAGOS-US DEPTH holds ~6,137
 * lakes with *both* a mean and a max — a labeled validation set. Once the ETL has run, fit the max cutoff
 * that best reproduces the `mean ≤ 3 m` classification on our region's own lakes, and test whether
 * *relative depth* (max as a fraction of basin width, computable from the area every source carries)
 * separates "broad shallow sheet" from "small deep hole" well enough to earn its complexity. Step 6 of
 * `scripts/lake-depth/README.md` is where that check actually happens.
 */
export const SHALLOW_MAX_DEPTH_M = 7;

/**
 * Upper sanity bound on a stored depth, in meters. The deepest lake in our five states is Seneca at
 * ~188 m, so 400 m is roughly double anything real here.
 *
 * **A backstop, not a unit detector** — and worth being precise about, because it is tempting to claim
 * more. A chart in feet reads ~3.3× too deep, which this only catches on genuinely deep lakes: 618 ft
 * typed for Seneca sails through, while 200 ft typed for a 60 m lake is indistinguishable from a real
 * number. It stops the transcription slip that turns a pond into a trench; it cannot stop a units mistake
 * in general, which is why the operator UI labels its field in both units instead of relying on this.
 */
export const MAX_PLAUSIBLE_DEPTH_M = 400;

export interface LakeDepths {
  meanDepthM?: number;
  maxDepthM?: number;
}

/**
 * Whether a body's depth makes it shallow. **Mean wins when present** (it describes the sheet; a max
 * describes one point). Unknown depth is **not** shallow — fail-open in the sense that matters here:
 * absent data must not silently apply a decay amplifier, and the `shallow_early_thaw` `bodyFeature`
 * is the path for a body we have no number for. Non-finite or non-positive values are treated as absent.
 */
export function isShallowDepth(depths: LakeDepths): boolean {
  const mean = depths.meanDepthM;
  if (typeof mean === 'number' && Number.isFinite(mean) && mean > 0) {
    return mean <= SHALLOW_MEAN_DEPTH_M;
  }
  const max = depths.maxDepthM;
  if (typeof max === 'number' && Number.isFinite(max) && max > 0) {
    return max <= SHALLOW_MAX_DEPTH_M;
  }
  return false;
}

// A `resolveDepth(candidates)` helper lived here until the review of 2026-07-31. It was written when
// the plan had the transform resolving the ladder locally; the join moved server-side mid-build, and
// `waterBodies.applyDepthLadder` — which resolves the ladder *against what is already stored*, one
// measurement at a time — is the surviving implementation. Keeping a second one would have been the
// duplicate that `applyDepthLadder`'s own docstring says it exists to prevent.

/** Short human label per source, for the display caption and the operator editor. */
export const DEPTH_SOURCE_LABELS: Record<DepthSource, string> = {
  operator: 'entered by a moderator',
  state_agency: 'state survey',
  // Names the program rather than "New York State", because who took the reading is the thing a
  // reader would want to weigh — the same reason `alsc_1987` names a date.
  cslap: 'NY Citizen Statewide Lake Monitoring (CSLAP)',
  lagos_us: 'LAGOS-US DEPTH',
  // **The vintage is in the label on purpose.** This is the one measured source old enough that
  // "measured" alone would mislead, and a skater reading a depth deserves to know it was sounded
  // before they were born. Every other label names a publisher; this one names a publisher and a
  // date, because the date is the thing that qualifies it.
  alsc_1987: '1984–87 Adirondack survey',
  hydrolakes_reported: 'HydroLAKES (reported volume)',
  hydrolakes_modeled: 'HydroLAKES (modeled)',
  globathy: 'GLOBathy (modeled)',
  osm_tag: 'OpenStreetMap',
};

/**
 * What each depth source's **license** requires us to render, as opposed to what we call it.
 *
 * **A label is not an attribution, and `DEPTH_SOURCE_LABELS` above is a label.** `'LAGOS-US DEPTH'`
 * tells a skater where a number came from; it does not identify the creators, name the license, or
 * link the material, which is what CC BY 4.0 §3.a.1 actually asks for. That distinction is the same
 * one `CONTOUR_SOURCE_TERMS` exists for in `contourLayer.ts` — *"the tile carries a short agency
 * label; the license requires particular words"* — and depth needs it for the same reason.
 *
 * **Two of the three bulk sources are CC BY**, confirmed at download on 2026-08-02 rather than
 * assumed: HydroLAKES from hydrosheds.org, and LAGOS-US DEPTH from its EDI package page (that one
 * had been an open question since the phase was scoped). Neither is free-to-use; both carry an
 * obligation that only discharges where the data is displayed.
 *
 * `null` means **no obligation**, and it is a claim, not a gap — GLOBathy is CC0 and a moderator's
 * own reading belongs to us. `credit: undefined` on a licensed source means the opposite: the
 * obligation exists and has not been met yet. {@link attributionGaps} is what keeps the two apart.
 */
export interface DepthSourceTerms {
  /** Short license name, for the caption. */
  license: string;
  licenseUrl?: string;
  /**
   * Whether this license obliges us to credit the source where its data is shown.
   *
   * **Stated, never inferred.** The first cut of this derived it from `credit === undefined`, which
   * quietly reported CC0 GLOBathy as an unmet obligation — a license permitting use without
   * attribution and one whose attribution we simply haven't written down are opposite situations
   * that look identical from the outside. Whether a license requires attribution is a legal claim,
   * and legal claims do not belong in a substring match on a license name.
   */
  requiresAttribution: boolean;
  /**
   * The attribution exactly as the source requires it. Never paraphrased — the point of copying it
   * verbatim is that a credit which drifts is a credit nobody can check.
   */
  credit?: string;
  /** A further notice the terms require alongside the credit. */
  notice?: string;
}

export const DEPTH_SOURCE_TERMS: Readonly<Record<DepthSource, DepthSourceTerms | null>> = {
  // Ours / a person's own reading — nothing to credit outward.
  operator: null,
  // Each agency's wording lives in `CONTOUR_SOURCE_TERMS`, keyed by agency rather than by rung:
  // `state_agency` spans five publishers with five different required strings.
  state_agency: null,
  /**
   * **No published license either, and checked the same way** (2026-08-09).
   *
   * The hosting ArcGIS item (`e3332be9630a4bd9978f0bdc8a67a3cd`, owned by `…@dec.ny.gov_nysdec`)
   * has an **empty `licenseInfo` and an empty `accessInformation`**, and the service itself carries
   * no `copyrightText`. Sharing is `public`. So this takes the same conservative reading as
   * `alsc_1987`: silence is not permission to go uncredited.
   *
   * The credit names the **two** organizations the program is run by, because CSLAP is a
   * partnership and crediting only the state would misdescribe who takes the readings — which is the
   * very distinction this rung exists to preserve.
   */
  cslap: {
    license: 'No published terms (checked 2026-08-09)',
    licenseUrl:
      'https://www.dec.ny.gov/environmental-protection/water/water-quality/lakes/citizens-statewide-lake-assessment-program',
    requiresAttribution: true,
    credit:
      'Citizens Statewide Lake Assessment Program (CSLAP), a cooperative program of the New York ' +
      'State Department of Environmental Conservation and the New York State Federation of Lake ' +
      'Associations.',
  },
  lagos_us: {
    license: 'CC BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    requiresAttribution: true,
    // Verbatim from the EDI package's own recommended citation, read 2026-08-02. The "Accessed"
    // date is ours and is the date the archive under `scripts/lake-depth/.raw/lagos-us-depth/` was
    // pulled — if that archive is ever refreshed, this moves with it. That is the citation form the
    // repository asks for precisely because the package can be revised.
    credit:
      'Stachelek, J., L.K. Rodriguez, J. Díaz Vázquez, A. Hawkins, E. Phillips, A. Shoffner, I.M. McCullough, K.B. King, J. Namovich, L.A. Egedy, M. Haite, P.J. Hanly, K.E. Webster, K.S. Cheruvelil, and P.A. Soranno. 2021. LAGOS-US DEPTH v1.0: Data module of observed maximum and mean lake depths for a subset of lakes in the conterminous U.S. ver 1. Environmental Data Initiative. https://doi.org/10.6073/pasta/64ddc4d04661d9aef4bd702dc5d8984f (Accessed 2026-08-02).',
  },
  /**
   * **No published license — and that is a finding, not a gap.**
   *
   * Every page of adirondacklakessurvey.org was checked on 2026-08-08: no terms-of-use, no data-use
   * statement, no rights page. The only assertion anywhere is a footer `copyright ©` whose year is
   * generated by JavaScript from the current date, i.e. template furniture rather than a claim about
   * a 1984–87 dataset.
   *
   * So `requiresAttribution` is **true** and the license reads as unstated. That is deliberate and it
   * is the conservative direction: where a license is silent we credit rather than assume permission,
   * and the ALSC's own mission — *"for the benefit of regulatory agencies and the general public …
   * through an exchange of objective information"* — is the basis on which the data was taken
   * (founder call, 2026-08-08). Crediting the people who did the work is the least this owes them.
   *
   * ⚠ Do **not** rewrite `license` to something tidier. "No published terms" is the measurement;
   * anything shorter would be an invention, and {@link attributionGaps} depends on the distinction
   * between a license that asks for nothing and one nobody has read.
   */
  alsc_1987: {
    license: 'No published terms (checked 2026-08-08)',
    licenseUrl: 'https://www.adirondacklakessurvey.org/als.shtml',
    requiresAttribution: true,
    credit:
      'Adirondack Lakes Survey Corporation, Adirondack Lakes Survey 1984–1987 — a cooperative ' +
      'effort of the New York State Department of Environmental Conservation and the Empire State ' +
      'Electric Energy Research Corporation.',
  },
  hydrolakes_reported: HYDROLAKES_TERMS(),
  hydrolakes_modeled: HYDROLAKES_TERMS(),
  globathy: {
    // CC0 asks for nothing. Recorded anyway, because "no obligation" and "nobody checked" look
    // identical in an absent entry, and only one of them is safe to ship. Citing it is still good
    // manners and the caption does; it is simply not owed.
    license: 'CC0 1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    requiresAttribution: false,
  },
  osm_tag: {
    license: 'ODbL 1.0',
    licenseUrl: 'https://www.openstreetmap.org/copyright',
    requiresAttribution: true,
    credit: '© OpenStreetMap contributors',
  },
};

/** Both HydroLAKES rungs are the same dataset under the same terms, so the wording is shared. */
function HYDROLAKES_TERMS(): DepthSourceTerms {
  return {
    license: 'CC-BY 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
    requiresAttribution: true,
    // Verbatim from hydrosheds.org/products/hydrolakes, checked 2026-08-02.
    credit:
      'Messager, M.L., Lehner, B., Grill, G., Nedeva, I., Schmitt, O. (2016). Estimating the volume and age of water stored in global lakes using a geo-statistical approach. Nature Communications, 7: 13603.',
  };
}

/**
 * Sources whose license requires attribution that we have not recorded yet.
 *
 * **This is a shipping gate, not a lint.** A depth value rendered from a CC BY source with no credit
 * is a license breach, and the failure is silent by nature — nothing in the app misbehaves, the
 * number just appears. So the gap is computed rather than remembered, and the test suite asserts the
 * set matches what is knowingly outstanding.
 */
export function attributionGaps(
  registry: Readonly<Record<DepthSource, DepthSourceTerms | null>> = DEPTH_SOURCE_TERMS,
): DepthSource[] {
  return (Object.keys(registry) as DepthSource[]).filter((source) => {
    const terms = registry[source];
    return terms?.requiresAttribution && !terms.credit?.trim();
  });
}

/**
 * The credits a set of shown depth sources obliges us to render, deduped and in ladder order.
 *
 * **Separate from `describeLakeDepth`'s caption on purpose.** The caption answers *where did this
 * number come from* in four words, and stuffing a fifteen-author citation into it would make the
 * common case unreadable to serve a requirement that CC BY lets us meet "in any manner reasonable to
 * the medium". So the caption keeps the short label and this returns the wording for a sources line
 * or an expandable — the same split the contour layer makes between its agency label and its credit.
 *
 * Returns `[]` when nothing shown is owed a credit, which is most bodies: a moderator's own reading
 * and a state survey are handled elsewhere, and GLOBathy is CC0.
 */
export function requiredDepthCredits(sources: readonly DepthSource[]): string[] {
  const credits: string[] = [];
  for (const source of [...new Set(sources)].sort(
    (a, b) => DEPTH_SOURCE_RANK[a] - DEPTH_SOURCE_RANK[b],
  )) {
    const terms = DEPTH_SOURCE_TERMS[source];
    if (!terms?.requiresAttribution) continue;
    const credit = terms.credit?.trim();
    // A licensed source with no recorded credit is a bug caught by `attributionGaps` in the test
    // suite, not something to paper over at render time by omitting the obligation silently.
    if (credit && !credits.includes(credit)) credits.push(credit);
  }
  return credits;
}

/** A body's depth, ready to render: the numbers, their attribution, and whether any is an estimate. */
export interface DepthDisplay {
  /** e.g. `"mean ~13 ft · max 59 ft"` — a `~` marks a modeled value. */
  text: string;
  /** Sources named, deduped, in ladder order. */
  caption: string;
  /** Whether any shown value is modeled (so the caller can style the caption as a caveat). */
  hasEstimate: boolean;
}

export interface LakeDepthRecord extends LakeDepths {
  meanDepthSource?: DepthSource;
  maxDepthSource?: DepthSource;
  /** Evidence behind an `operator` depth — a citation, shown in place of the rung's generic label. */
  depthSourceNote?: string;
}

/**
 * Render a body's depth for a skater, **framed by where each number came from** (D68, founder call).
 *
 * The framing rule is the whole point and it is one line of logic: a measured depth reads plainly, a
 * modeled one carries a `~` and the caption says the sources. A 90 m-DEM estimate and a depth-sounder
 * transect are both useful and are not the same claim (D3), and since mean and max routinely arrive from
 * different rungs, the mark has to be **per value** rather than per lake.
 *
 * Returns `null` when there is nothing to show — which is most of the corpus, and the caller should
 * render nothing rather than "unknown". A depth we don't have is not a fact about the lake.
 *
 * A value with no source is treated as absent: provenance is what makes it displayable at all.
 */
export function describeLakeDepth(body: LakeDepthRecord, units: Units = 'us'): DepthDisplay | null {
  const parts: string[] = [];
  const sources: DepthSource[] = [];
  let hasEstimate = false;

  const add = (label: string, value?: number, source?: DepthSource) => {
    if (value === undefined || !Number.isFinite(value) || value <= 0 || source === undefined)
      return;
    const estimated = !isMeasuredDepthSource(source);
    if (estimated) hasEstimate = true;
    parts.push(`${label} ${estimated ? '~' : ''}${formatDepth(value, units)}`);
    if (!sources.includes(source)) sources.push(source);
  };
  add('mean', body.meanDepthM, body.meanDepthSource);
  add('max', body.maxDepthM, body.maxDepthSource);
  if (parts.length === 0) return null;

  sources.sort((a, b) => DEPTH_SOURCE_RANK[a] - DEPTH_SOURCE_RANK[b]);
  // A moderator's note replaces the `operator` rung's own label, which is the point of collecting it:
  // "NH Fish & Game, 1998 chart" is checkable and "entered by a moderator" is attribution in name only.
  // Absent, the generic label stands — which is honest, since we then genuinely don't know the basis.
  const note = body.depthSourceNote?.trim();
  const attribution = sources
    .map((s) => (s === 'operator' && note ? note : DEPTH_SOURCE_LABELS[s]))
    .join(', ');
  return {
    text: parts.join(' · '),
    caption: hasEstimate
      ? `Depth: ${attribution}. ~ is a modeled estimate.`
      : `Depth: ${attribution}.`,
    hasEstimate,
  };
}
