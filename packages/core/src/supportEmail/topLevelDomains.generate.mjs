/**
 * Rebuilds `topLevelDomains.ts` from IANA's root-zone list. Run by hand, never in CI:
 *
 *   mkdir -p <an empty scratch directory>
 *   curl -sS -o <dir>/tlds.txt https://data.iana.org/TLD/tlds-alpha-by-domain.txt
 *   pnpm --filter @skating/core run tlds:generate <dir>/tlds.txt
 *
 * The fetched file is untrusted data: every line but the version line must be `[A-Z0-9-]+`, the
 * version line must read as IANA writes it, and the count must be sane, or nothing is written.
 * Prints one summary line, nothing else.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { domainToUnicode, fileURLToPath } from 'node:url';

const source = process.argv[2];
if (!source) {
  console.error(
    'Usage: pnpm --filter @skating/core run tlds:generate <path to tlds-alpha-by-domain.txt>',
  );
  process.exit(1);
}

const lines = readFileSync(source, 'utf8')
  .split('\n')
  .filter((line) => line !== '');
const head = /^# Version (\d{10}), Last Updated (.{1,60})$/.exec(lines[0] ?? '');
if (!head) throw new Error('The first line is not IANA’s version line.');
const [, version, updated] = head;
if (!/^[A-Za-z0-9 :]+$/.test(updated)) throw new Error('The version line’s date is not plain.');

const ascii = lines.slice(1).map((line) => {
  if (!/^[A-Z0-9-]{1,63}$/.test(line))
    throw new Error(`Not a label: ${JSON.stringify(line.slice(0, 80))}`);
  return line.toLowerCase();
});
if (ascii.length < 1200 || ascii.length > 2000)
  throw new Error(`${ascii.length} labels is not a sane count.`);

// Each internationalized label twice: as the list writes it, and as a person types it — the
// excerpt checks a word in its NFKC, lowercase form.
const unicode = [];
for (const label of ascii.filter((l) => l.startsWith('xn--'))) {
  const typed = domainToUnicode(label).normalize('NFKC').toLowerCase();
  if (typed === '' || typed === label || /[\s.]/u.test(typed))
    throw new Error(`Cannot decode ${label}`);
  unicode.push(typed);
}

const all = [...new Set([...ascii, ...unicode])];
// Rows of words under 100 characters, so the module stays readable and diffable.
const rows = [];
let row = '';
for (const label of all) {
  if (row !== '' && `${row} ${label}`.length > 96) {
    rows.push(row);
    row = label;
  } else row = row === '' ? label : `${row} ${label}`;
}
if (row !== '') rows.push(row);

const fetched = new Date().toISOString().slice(0, 10);
const out = join(dirname(fileURLToPath(import.meta.url)), 'topLevelDomains.ts');
const header = readFileSync(out, 'utf8').split('// ── Generated below')[0];
writeFileSync(
  out,
  `${header}// ── Generated below by topLevelDomains.generate.mjs; do not edit by hand. ──────────────────────

/** The list's own version line: its number. */
export const TLD_LIST_VERSION = '${version}';

/** The list's own version line: when IANA last updated it. */
export const TLD_LIST_UPDATED = '${updated}';

/** When the list was fetched for this module. */
export const TLD_LIST_FETCHED = '${fetched}';

/** How many labels the list holds, and how many of them are internationalized (\`xn--\`). */
export const TLD_LIST_COUNTS = { ascii: ${ascii.length}, internationalized: ${unicode.length} } as const;

const LABELS = \`
${rows.join('\n')}
\`;

/**
 * **Every top-level domain on the list, lowercase**: each ASCII label, and each internationalized
 * one both as the list writes it (\`xn--p1ai\`) and as a person types it (\`рф\`). Read-only.
 */
export const TOP_LEVEL_DOMAINS: ReadonlySet<string> = Object.freeze(
  new Set(LABELS.trim().split(/\\s+/u)),
);
`,
);
console.log(
  `topLevelDomains.ts: version ${version}, ${ascii.length} labels (${unicode.length} internationalized), ${all.length} entries.`,
);
