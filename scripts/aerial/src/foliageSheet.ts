/**
 * **The foliage review sheet** (B05 §2.1.4, D319, D354): what the founder's strike rule did to a
 * campaign, for him to read. The rule's strikes by flight day, each with what the cells fall back to
 * and what that costs; the turned picks the rule kept, grouped by why; the known off-season cells;
 * and the closest calls. The sheet says what the committed review file says — no decision numbers,
 * no code names.
 *
 * Writes `index.html`, `review.json` (the numbers) and copies each shown thumbnail into
 * `<sheet>/thumbs/`, so the sheet opens anywhere. Nothing here strikes anything.
 */

import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NaipState } from '@skating/core';
import { FOLIAGE_BORDERLINE_BELOW, FOLIAGE_TURNED_BELOW } from './foliage';
import type {
  FoliageReview,
  KnownOffSeasonWhy,
  ReviewCell,
  ReviewCost,
  ReviewDay,
  ReviewDecision,
  ReviewFrame,
  RuleKeptWhy,
} from './foliageReview';
import {
  FOLIAGE_REPLACEMENT_YEARS,
  FOLIAGE_RULE_APPROVED_ON,
  FOLIAGE_RULE_WORDS,
  FOLIAGE_STRIKE_FLOOR,
  flightLabel,
  olderByLabel,
  spread,
} from './foliageReview';
import { thumbnailPath } from './score';

const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const STATE_NAMES: Record<NaipState, string> = {
  CT: 'Connecticut',
  MA: 'Massachusetts',
  ME: 'Maine',
  NH: 'New Hampshire',
  NY: 'New York',
  RI: 'Rhode Island',
  VT: 'Vermont',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2023-09-27` → `27 Sep 2023`. */
export const longDay = (day: string) =>
  `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

const score = (f: ReviewFrame) =>
  f.verdict === 'notJudged'
    ? 'not judged (flown before 1 Sep)'
    : f.green === null
      ? 'green: too little vegetation to say'
      : `green <span class="s">${f.green.toFixed(2)}</span>`;
const years = (y: number) => `${y.toFixed(1)} yr`;
const share = (f: ReviewFrame) => (f.green === null ? '—' : f.green.toFixed(2));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function figure(f: ReviewFrame, role?: string): string {
  return [
    `<figure class="${esc(f.verdict)}"><img src="thumbs/${esc(f.itemId)}.jpg" alt="${esc(f.itemId)}" loading="lazy">`,
    `<figcaption>${role ? `<b>${esc(role)}</b> ` : ''}${esc(f.key)} · ${esc(flightLabel(f))}<br>${score(f)}</figcaption></figure>`,
  ].join('');
}

const costLine = (c: ReviewCost) =>
  c.cells === 0
    ? 'changes no pick'
    : `changes ${plural(c.cells, 'cell')} · 0.3 m → 0.6 m: ${c.sharpToCoarse} · on average ${years(c.yearsOlder)} older`;

function struckLine(d: ReviewDay): string {
  if (d.struck.whole) return 'Struck whole, by your ruling for the day.';
  return `Struck: ${plural(d.struck.frames.length, 'frame')} of it; the rest of the day stays.`;
}

const pair = (from: ReviewFrame, to: ReviewFrame, a: string, b: string) =>
  `<div class="pair">${figure(from, a)}${figure(to, b)}</div>`;
const cellPair = (c: ReviewCell) => pair(c.from, c.to, 'Unstruck', 'Struck');
const keptPair = (d: ReviewDecision) => pair(d.frame, d.replacement, 'Kept', 'Instead of');

function daySection(d: ReviewDay): string {
  const n = d.counts;
  const total = n.turned + n.borderline + n.green + n.noVerdict;
  return [
    `<section><h3>${STATE_NAMES[d.state]} · ${longDay(d.acquired)} · ${Math.round(d.gsd * 10) / 10} m</h3>`,
    `<p>${total} frames scored: <b>${n.turned} turned</b>, ${n.borderline} borderline, ${n.green} green, ${n.noVerdict} without enough vegetation to say.</p>`,
    `<p class="lead">${esc(struckLine(d))} It ${costLine(d.cost)}.`,
    d.keptOffSeason.length > 0
      ? ` ${plural(d.keptOffSeason.length, "cell keeps this day's frame", "cells keep this day's frame")} anyway: no green frame at 0.6 m or better is left there.`
      : '',
    '</p>',
    d.fallsTo.length > 0
      ? `<p class="muted">Falls back to: ${d.fallsTo.map((f) => `${esc(f.flight)} ×${f.cells}`).join(', ')}</p>`
      : '',
    `<div class="row">${d.samples.map((f) => figure(f)).join('')}</div>`,
    d.changed.length > 0
      ? `<div class="pairs">${spread(d.changed, 3).map(cellPair).join('')}</div>`
      : '',
    '</section>',
  ].join('');
}

const KEPT_WHY: Record<RuleKeptWhy, string> = {
  coarser: 'The replacement is coarser, though less than two years older',
  older: 'The replacement is two or more years older, though no coarser',
  coarserAndOlder: 'The replacement is both coarser and two or more years older',
};
const KEPT_ORDER: readonly RuleKeptWhy[] = ['older', 'coarserAndOlder', 'coarser'];

const decisionRow = (d: ReviewDecision) =>
  `<tr><td>${esc(d.key)}</td><td>${esc(flightLabel(d.frame))}</td><td>${share(d.frame)}</td><td>${d.struck ? 'struck' : 'kept'}</td><td>${esc(flightLabel(d.replacement))}</td><td>${olderByLabel(d.frame.acquired, d.replacement.acquired)}</td></tr>`;
const decisionTable = (ds: readonly ReviewDecision[]) =>
  `<table><tr><th>Cell</th><th>Pick</th><th>Score</th><th></th><th>Replacement</th><th>Older by</th></tr>\n${ds.map(decisionRow).join('\n')}\n</table>`;

function keptSection(review: FoliageReview): string {
  const kept = review.decisions.filter((d) => !d.struck);
  return KEPT_ORDER.map((why) => {
    const mine = kept.filter((d) => d.why === why);
    if (mine.length === 0) return '';
    return [
      `<section><h3>${KEPT_WHY[why]}: ${plural(mine.length, 'pick')}</h3>`,
      `<div class="pairs">${spread(mine, 4).map(keptPair).join('')}</div>`,
      `<details><summary>Every one</summary>${decisionTable(mine)}</details></section>`,
    ].join('');
  }).join('\n');
}

const KNOWN: Record<KnownOffSeasonWhy, string> = {
  allTurned:
    'No green frame at 0.6 m or better: the cell keeps its newest sharpest frame, in autumn color',
  noLeafOn:
    'Never flown in leaf season at 0.6 m or better: the cell keeps its newest sharpest frame',
  ruled:
    'Named by your ruling for western Maine, where no summer frame at 0.6 m or better read green under the first measure; its pick no longer reaches the off-season step',
};
const KNOWN_ORDER: readonly KnownOffSeasonWhy[] = ['allTurned', 'noLeafOn', 'ruled'];

/** Every frame the sheet draws, so their thumbnails can be copied. */
export function shownFrames(review: FoliageReview): ReviewFrame[] {
  const out: ReviewFrame[] = [];
  for (const d of [...review.days, ...review.quietDays]) {
    out.push(...d.samples);
    for (const c of spread(d.changed, 3)) out.push(c.from, c.to);
  }
  const kept = review.decisions.filter((d) => !d.struck);
  for (const why of KEPT_ORDER) {
    for (const d of spread(
      kept.filter((k) => k.why === why),
      4,
    ))
      out.push(d.frame, d.replacement);
  }
  for (const why of KNOWN_ORDER) out.push(...knownShown(review, why));
  for (const d of [...spread(review.closest.floor, 6), ...spread(review.closest.years, 6)]) {
    out.push(d.frame);
  }
  for (const b of review.borderline) out.push(...spread(b.picks, 4));
  return out;
}

const knownShown = (review: FoliageReview, why: KnownOffSeasonWhy) =>
  spread(
    review.knownOffSeason.filter((c) => c.why === why).map((c) => c.pick),
    why === 'noLeafOn' ? 6 : 8,
  );

export function writeFoliageSheet(
  sheetDir: string,
  thumbsDir: string,
  review: FoliageReview,
): string {
  mkdirSync(join(sheetDir, 'thumbs'), { recursive: true });
  for (const f of shownFrames(review)) {
    const from = thumbnailPath(thumbsDir, f.itemId);
    if (existsSync(from)) copyFileSync(from, join(sheetDir, 'thumbs', `${f.itemId}.jpg`));
  }

  const stateRows = review.states
    .map(
      (s) =>
        `<tr><td>${s.state}</td><td>${s.cells}</td><td>${s.changed}</td><td>${s.sharpToCoarse}</td><td>${years(s.yearsOlder)}</td><td>${years(s.yearsOlderAll)}</td><td>${s.mix.map((m) => `${esc(m.flight)}: ${m.cells}`).join(' · ')}</td></tr>`,
    )
    .join('\n');
  const v = review.verdicts;
  const struckFrames = review.strikes.length;
  const kept = review.decisions.filter((d) => !d.struck);
  const changedCells = review.days.flatMap((d) => d.changed);
  const others = review.stillTurned.filter((t) => t.why === 'cloudKept' || t.why === 'notStruck');
  const committedLine = review.committed.matches
    ? 'The committed list matches this review exactly.'
    : `<b>The committed list differs from this review</b>: ${review.committed.missing.length} entries to add, ${review.committed.extra.length} to remove${review.committed.sameWalk ? '' : ', and it was made from another catalog walk or cloud review'}. Commit this review's file before a build.`;
  const approved = review.threshold === FOLIAGE_TURNED_BELOW;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Summer aerial foliage review</title>
<style>
:root { --bg: #fff; --fg: #1d1d1f; --muted: #6b6b70; --line: #e3e3e6; --turned: #b45309; --green: #15803d; --plate: #f6f6f7; }
@media (prefers-color-scheme: dark) { :root { --bg: #161618; --fg: #ececef; --muted: #9a9aa2; --line: #2c2c30; --turned: #f59e0b; --green: #4ade80; --plate: #1f1f22; } }
body { margin: 0 auto; max-width: 1080px; padding: 16px; background: var(--bg); color: var(--fg); font: 14px/1.45 system-ui, sans-serif; }
h2 { margin-top: 36px; border-bottom: 1px solid var(--line); padding-bottom: 4px; }
section { border-bottom: 1px solid var(--line); padding: 14px 0; }
h3 { margin: 0 0 4px; font-size: 16px; }
p { margin: 4px 0; } .lead { font-weight: 600; } .muted { color: var(--muted); }
.row, .pairs, .pair { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; }
.pair { gap: 4px; padding: 6px; background: var(--plate); border-radius: 6px; }
figure { margin: 0; width: 150px; }
figure img { width: 150px; height: 150px; object-fit: cover; display: block; border: 1px solid var(--line); }
figcaption { color: var(--muted); font-size: 11px; margin-top: 3px; word-break: break-word; }
figure.turned .s { color: var(--turned); font-weight: 700; } figure.green .s { color: var(--green); }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 13px; } td, th { padding: 3px 10px 3px 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line); }
details { margin-top: 8px; overflow-x: auto; } summary { cursor: pointer; color: var(--muted); }
code { font-size: 11px; word-break: break-all; } .keys { font-family: ui-monospace, monospace; font-size: 12px; word-break: break-word; }
.note { background: var(--plate); padding: 8px 12px; border-radius: 6px; }
</style></head><body>
<h1>Summer aerial: foliage review</h1>
<p>Campaign <code>${esc(review.campaign)}</code>, catalog walked ${longDay(review.walkedOn)}. ${
    approved
      ? `<b>Reviewed by you on ${longDay(FOLIAGE_RULE_APPROVED_ON)}, by rule</b>: you approved the rule, not each frame, so what it strikes is the committed list.`
      : `<b>Not reviewed</b>: run at ${review.threshold}, not the ${FOLIAGE_TURNED_BELOW} you approved, so what it strikes is only a proposal.`
  }</p>
<ul>${FOLIAGE_RULE_WORDS.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>
<p class="note">${review.scored} frames scored (${review.unscored} without a thumbnail): ${v.turned} turned, ${v.borderline} borderline, ${v.green} green, ${v.noVerdict} without enough vegetation to say. <b>${plural(struckFrames, 'frame')} struck</b>; ${plural(kept.length, 'turned pick')} kept. Applied, the list ${costLine(review.total)}, of ${review.cellsTotal} cells, every one still covered. ${committedLine}</p>

<h2>By state</h2>
<div class="scroll"><table><tr><th>State</th><th>Cells</th><th>Change</th><th>0.3 m → 0.6 m</th><th>Older, changed cells</th><th>Older, all cells</th><th>Picks with the strikes, by flight year</th></tr>
${stateRows}
</table></div>
<p class="muted">States by the labeled state of the unstruck pick; the mix by the pick with the strikes.</p>

<h2>Struck: flight days that change a pick (${review.days.length})</h2>
<p>Most cells first. Each shows a few of the day's frames from most turned to greenest, then up to three cells unstruck and struck.</p>
${review.days.map(daySection).join('\n')}
<details><summary>Every changed cell (${changedCells.length})</summary><table><tr><th>Cell</th><th>Unstruck</th><th>Score</th><th>Struck</th><th>Score</th></tr>
${changedCells.map((c) => `<tr><td>${esc(c.key)}</td><td>${esc(flightLabel(c.from))}</td><td>${share(c.from)}</td><td>${esc(flightLabel(c.to))}</td><td>${share(c.to)}</td></tr>`).join('\n')}
</table></details>

<h2>Kept though turned (${kept.length})</h2>
<p>Turned picks scoring ${FOLIAGE_STRIKE_FLOOR} or more whose replacement would have cost sharpness or ${FOLIAGE_REPLACEMENT_YEARS}+ years. Each shows the kept frame beside the one it would have fallen to.</p>
${keptSection(review)}

<h2>Known off-season cells (${review.knownOffSeason.length})</h2>
<p>Named here for the July check to revisit.</p>
${KNOWN_ORDER.map((why) => {
  const mine = review.knownOffSeason.filter((c) => c.why === why);
  return `<section><h3>${KNOWN[why]}: ${plural(mine.length, 'cell')}</h3><p class="keys">${mine.map((c) => esc(c.key)).join(' ')}</p><div class="row">${knownShown(
    review,
    why,
  )
    .map((f) => figure(f))
    .join('')}</div></section>`;
}).join('\n')}
<p>Picks that still read turned with the strikes: ${review.stillTurned.length} — ${review.stillTurned.filter((t) => t.why === 'keptByRule').length} kept by the rule, ${review.stillTurned.filter((t) => t.why === 'allTurned').length} with no green frame, ${review.stillTurned.filter((t) => t.why === 'noLeafOn').length} never flown in leaf season${others.length > 0 ? `, and ${others.length} otherwise: ${others.map((t) => `${esc(t.key)} (${t.why === 'cloudKept' ? 'kept by the cloud review' : 'not struck'})`).join(', ')}` : ''}.</p>

<h2>The closest calls</h2>
<section><h3>Within 0.05 of the ${FOLIAGE_STRIKE_FLOOR} floor: ${review.closest.floor.length}</h3><div class="row">${spread(
    review.closest.floor,
    6,
  )
    .map((d) => figure(d.frame, d.struck ? 'Struck' : 'Kept'))
    .join(
      '',
    )}</div><details><summary>Every one</summary>${decisionTable(review.closest.floor)}</details></section>
<section><h3>Replacement within three months of ${FOLIAGE_REPLACEMENT_YEARS} years older: ${review.closest.years.length}</h3><div class="row">${spread(
    review.closest.years,
    6,
  )
    .map((d) => figure(d.frame, d.struck ? 'Struck' : 'Kept'))
    .join(
      '',
    )}</div><details><summary>Every one</summary>${decisionTable(review.closest.years)}</details></section>
<h3>Borderline picks, ${review.threshold}–${FOLIAGE_BORDERLINE_BELOW} (${review.borderline.reduce((n, b) => n + b.picks.length, 0)})</h3>
<p>Not turned, so never struck. Some are visibly yellowing; striking a day's borderline picks too would do what each line says.</p>
${review.borderline
  .map(
    (b) =>
      `<section><h3>${STATE_NAMES[b.day.state]} · ${longDay(b.day.acquired)}: ${plural(b.picks.length, 'pick')}</h3><p>Striking them too ${costLine(b.ifStruck)}.</p><div class="row">${spread(
        b.picks,
        4,
      )
        .map((f) => figure(f))
        .join('')}</div></section>`,
  )
  .join('\n')}

<h2>Struck, changing no pick (${review.quietDays.length})</h2>
<p>Turned frames that only sit in fallback stacks. Struck, they move below every green frame: a cell shows one only where nothing green has pixels (a partial pick's gap), never as its pick while a green frame is left.</p>
<div class="scroll"><table><tr><th>Flight day</th><th>Turned</th><th>Struck</th></tr>
${review.quietDays.map((d) => `<tr><td>${esc(d.state)} ${longDay(d.acquired)}</td><td>${d.counts.turned} of ${d.counts.turned + d.counts.borderline + d.counts.green + d.counts.noVerdict}</td><td>${esc(struckLine(d))}</td></tr>`).join('\n')}
</table></div>

<h2>What the score misses</h2>
<ul>
<li><b>Cities read as not green.</b> Pavement and roofs with a few street trees score low, so a September city frame can read turned when it isn't; the frames your cloud review kept on Long Island and in New York City are never struck.</li>
<li><b>Speckled color can pass.</b> Red maples scattered through an olive canopy read as autumn to the eye before they reach a large share of the frame.</li>
<li><b>Yellow-gold autumn and warm olive summer share a hue.</b> They are told apart only by how saturated the color is, so the brightest olive can still read turned and a dull early yellow can pass.</li>
<li><b>Tan fields count as turned.</b> Senesced hay and bare ground share autumn's hue, so farmland frames score lower.</li>
<li><b>Dull July frames aren't judged at all.</b> Only frames flown from 1 September are scored.</li>
<li><b>One date per frame.</b> The USDA stitches some quarter-quads from more than one flight under one date (about 130 picks probably hold such a strip). The score reads the whole thumbnail, and the map's date for that strip is the frame's stated date, which can be wrong for the strip.</li>
</ul>
</body></html>
`;
  const htmlPath = join(sheetDir, 'index.html');
  writeFileSync(htmlPath, html);
  const { before: _b, after: _a, ...numbers } = review;
  writeFileSync(join(sheetDir, 'review.json'), `${JSON.stringify(numbers, null, 2)}\n`);
  return htmlPath;
}
