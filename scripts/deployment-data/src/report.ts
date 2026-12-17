/**
 * What the commands print: counts, table names and field names. B07-5's logs are public, so nothing
 * here prints a row, a name, an email or an id — except the census and the seed's stop, which name an
 * unknown profile id (the founder's call, §3.2.6), and those only.
 */

import type { RefreshReport } from './refresh';
import {
  AUDIT_DANGLING,
  danglingAdvice,
  incompleteAudit,
  incompleteAuditMessage,
  type SeedReport,
  seedFindings,
  settleQuiet,
  staffDrawingsAtStake,
  staffDrawingsMessage,
} from './seed';
import type { TableComparison } from './verify';

const pad = (text: string | number, width: number) => String(text).padStart(width);

const W = 32;

/** The chunked audit snapshots: ids re-pointed across a cut, and any missing a part. */
function chunkedLine(report: SeedReport): string {
  const { incomplete, leftOnDev, splitRepointed } = report.chunked;
  return `chunked audit snapshots: ${splitRepointed} profile id(s) re-pointed across a cut; ${incomplete} missing a part (${leftOnDev} left on dev with --leave-incomplete-audit, their actions carried)`;
}

/** The drawings left on dev, by the drawer's role there: counts only. */
function drawingsLine(report: SeedReport): string {
  const byRole = [...report.droppedByRole].sort().map(([role, n]) => `${role} ${n}`);
  return `drawings left on dev, by the drawer's role there: ${byRole.length > 0 ? byRole.join(', ') : 'none'}`;
}

/** The seed's per-table counts for every table that held rows, with a total line. */
export function formatSeed(report: SeedReport): string[] {
  const lines = [
    `${'table'.padEnd(W)} ${'ruling'.padEnd(8)} ${pad('in', 8)} ${pad('out', 8)} ${pad('rule', 7)} ${pad('cascade', 7)} ${pad('dropped', 7)} ${pad('changed', 7)} ${pad('re-point', 8)}`,
  ];
  let rowsIn = 0;
  let rowsOut = 0;
  let empty = 0;
  for (const [name, c] of report.tables) {
    rowsIn += c.rowsIn;
    rowsOut += c.rowsOut;
    if (c.rowsIn === 0) {
      empty++;
      continue;
    }
    lines.push(
      `${name.padEnd(W)} ${c.ruling.padEnd(8)} ${pad(c.rowsIn, 8)} ${pad(c.rowsOut, 8)} ${pad(c.byRule, 7)} ${pad(c.cascaded, 7)} ${pad(c.byTransform, 7)} ${pad(c.transformed, 7)} ${pad(c.repointed, 8)}`,
    );
  }
  lines.push(
    `${report.tables.size} tables listed (${empty} empty in the snapshot); ${rowsIn} rows in, ${rowsOut} out`,
  );
  lines.push(
    `drawn bodies left on dev: ${report.droppedBodies} (their bays ${report.droppedBays}); Inbox-seed profiles: ${report.seedProfiles}`,
  );
  lines.push(drawingsLine(report));
  lines.push(chunkedLine(report));
  lines.push(`library counts adjusted for the dropped bodies: ${report.libraryCountsAdjusted}`);
  lines.push(`Corpus queue counts adjusted for the dropped tasks: ${report.taskCountsAdjusted}`);
  for (const [field, n] of report.referenceDrops) {
    lines.push(`dropped for naming a dropped row: ${field}: ${n}`);
  }
  for (const [field, n] of report.referenceCleans) {
    lines.push(`cleaned of a dropped row: ${field}: ${n}`);
  }
  return lines;
}

/**
 * The census (§3.2.6): every profile reference in a crossing row, grouped by profile. The founder and
 * the staff to re-point are named by their part; any other id is printed with its role on dev, since
 * each is the founder's call.
 */
export function formatCensus(
  report: SeedReport,
  founder: string,
  repoint: readonly string[],
): string[] {
  const lines: string[] = [];
  const label = (id: string) => {
    if (id === founder) return 'the founder';
    const k = repoint.indexOf(id);
    if (k >= 0) return `re-point ${k + 1} (as given)`;
    return `${id}, ${report.unknownRoles.get(id) ?? 'absent'} on dev: the founder's call`;
  };
  const order = [...report.byProfile.keys()].sort((a, b) => rank(a) - rank(b));
  function rank(id: string): number {
    if (id === founder) return 0;
    return repoint.includes(id) ? 1 : 2;
  }
  for (const id of order) {
    const fields = report.byProfile.get(id) as Map<string, number>;
    const total = [...fields.values()].reduce((a, b) => a + b, 0);
    lines.push(`${label(id)}: ${total} reference(s)`);
    for (const [field, n] of [...fields].sort()) lines.push(`  ${field.padEnd(48)} ${pad(n, 7)}`);
  }
  if (order.length === 0) lines.push('no profile reference in a crossing row');
  for (const [k, n] of report.dangling) {
    lines.push(`dangling after the filter: ${k}: ${n}: ${danglingAdvice(k)}`);
  }
  lines.push(drawingsLine(report));
  if (staffDrawingsAtStake(report)) lines.push(staffDrawingsMessage(report));
  else if (report.staffDrawings.drawings > 0) {
    lines.push(
      `accepted as lost (--leave-staff-drawings): ${report.staffDrawings.drawings} drawing(s) by uncarried staff`,
    );
  }
  if ([...report.dangling.keys()].some((k) => k.endsWith('→ moderationActions'))) {
    lines.push(AUDIT_DANGLING);
  }
  lines.push(chunkedLine(report));
  if (incompleteAudit(report) > 0) lines.push(incompleteAuditMessage(report));
  for (const [what, n] of report.notQuiet)
    lines.push(`not quiet (§3.2): ${what}: ${n}; ${settleQuiet(what)}`);
  lines.push(
    seedFindings(report) === 0 && report.notQuiet.size === 0
      ? 'census clean: the seed would run with these ids'
      : `census: ${report.unknownProfiles.size} unknown profile id(s), ${report.dangling.size} dangling field(s), ${report.notQuiet.size} condition(s) not quiet, ${staffDrawingsAtStake(report) ? report.staffDrawings.people : 0} uncarried staff drawer(s)`,
  );
  return lines;
}

export function formatRefresh(report: RefreshReport): string[] {
  const lines = [
    `${'table'.padEnd(W)} ${pad('rows', 9)} ${pad('pages', 6)} ${pad('number', 7)} from`,
  ];
  let rows = 0;
  for (const [name, c] of report.tables) {
    rows += c.rows;
    const said = [
      c.byRule ? `${c.byRule} by rule` : '',
      c.cascaded ? `${c.cascaded} with a dropped row` : '',
      c.dropped ? `${c.dropped} dropped` : '',
      c.transformed ? `${c.transformed} changed` : '',
    ].filter(Boolean);
    lines.push(
      `${name.padEnd(W)} ${pad(c.rows, 9)} ${pad(c.pages, 6)} ${pad(c.number, 7)} ${[c.numberFrom, ...said].join(', ')}`,
    );
  }
  if (report.readForContext.length > 0) {
    lines.push(`read for what they drop, not written: ${report.readForContext.join(', ')}`);
  }
  lines.push(
    `people's drawings left off dev: ${report.droppedBodies} (their bays ${report.droppedBays}); staff named: ${report.staff}`,
  );
  lines.push(`library counts adjusted for the dropped drawings: ${report.libraryCountsAdjusted}`);
  lines.push(`Corpus queue counts adjusted for the dropped tasks: ${report.taskCountsAdjusted}`);
  for (const [field, n] of report.referenceDrops) {
    lines.push(`dropped for naming a dropped row: ${field}: ${n}`);
  }
  for (const [field, n] of report.referenceCleans) {
    lines.push(`cleaned of a dropped row: ${field}: ${n}`);
  }
  lines.push(`${report.tables.size} tables, ${rows} rows`);
  return lines;
}

export function formatVerify(rows: readonly (TableComparison & { table: string })[]): {
  lines: string[];
  ok: boolean;
} {
  const lines: string[] = [];
  let ok = true;
  for (const c of rows) {
    if (c.equal) continue;
    ok = false;
    const parts = [
      c.rowsA !== c.rowsB ? `rows ${c.rowsA} vs ${c.rowsB}` : '',
      c.onlyA ? `${c.onlyA} only in the first` : '',
      c.onlyB ? `${c.onlyB} only in the second` : '',
      c.creationDiffers ? `${c.creationDiffers} creation time(s) differ` : '',
      c.contentDiffers ? `${c.contentDiffers} row(s) differ` : '',
      c.numberA !== c.numberB ? `number ${c.numberA ?? 'none'} vs ${c.numberB ?? 'none'}` : '',
    ].filter(Boolean);
    lines.push(`${c.table}: ${parts.join('; ')}`);
  }
  const total = rows.reduce((n, c) => n + c.rowsA, 0);
  lines.push(
    ok
      ? `${rows.length} tables equal (${total} rows)`
      : `${lines.length} of ${rows.length} tables differ`,
  );
  return { lines, ok };
}
