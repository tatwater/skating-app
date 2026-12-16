/**
 * **The real-file check: every phone and camera file in `realFiles.md`, cleaned in a bounded child
 * and compared with what the table expects** (B06-6's fourth and seventh reviews). Not run in CI:
 * the files are downloaded, not committed (the table gives each one's public source and SHA-256).
 * By hand, from the repo root, with the files downloaded into directories of their own:
 *
 *     node packages/core/src/imageClean/testing/realFiles.mjs <dir>... [--timeout=SECONDS]
 *
 * Every file under each `<dir>` is matched to its row by its SHA-256, not its name (a file there
 * twice, or under two names, answers its one row each time), and cleaned by
 * `cleanImage` in `node --max-heap-size=24` (the attack corpus's heap: what a 64 MiB action leaves
 * beside the 40 MiB of typed arrays), killed after the timeout (60 s by default). A downloaded file
 * is untrusted: the path is passed as an argument, and nothing runs from inside `<dir>`. It prints a
 * row a file: the table's name, what the table expects, what the cleaner answered, and whether they
 * agree — a kept file's type, size, orientation and the first 16 hex digits of the cleaned bytes'
 * SHA-256, or a refusal's answer and `detail`. The files the table leaves out are passed over and
 * counted: an archive (`.zip`, `.gz`), a raw or JPEG XL file (`.nef`, `.jxl`), and anything under a
 * `__MACOSX` folder, the resource forks a Mac's zip carries. It exits 1 if any file disagrees, if
 * any other file is in no row, or if a row has no file. Nothing it prints holds a byte of a file.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

registerHooks({
  resolve(specifier, context, next) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
      try {
        return next(`${specifier}.ts`, context);
      } catch {
        // Not a TypeScript file: resolved as written.
      }
    }
    return next(specifier, context);
  },
});

/** The child's whole V8 heap, as the attack corpus's (`attackCorpus.mjs`). */
const HEAP_MIB = 24;

/** A file's bytes, read straight into one buffer (a `Buffer` would be a second copy). */
function readAll(file) {
  const fd = openSync(file, 'r');
  try {
    const bytes = new Uint8Array(fstatSync(fd).size);
    readSync(fd, bytes, 0, bytes.length, 0);
    return bytes;
  } finally {
    closeSync(fd);
  }
}

/** What the cleaner answered, in the table's words. */
function said(r) {
  return r.ok
    ? `kept ${r.type} ${r.width}x${r.height} o${r.orientation} \`${r.sha}\``
    : `refused ${r.why} \`${r.detail}\``;
}

async function child(file) {
  const { cleanImage } = await import('../index.ts');
  const r = cleanImage(readAll(file));
  const row = r.ok
    ? {
        ok: true,
        type: r.type,
        width: r.width,
        height: r.height,
        orientation: r.orientation,
        sha: createHash('sha256').update(r.bytes).digest('hex').slice(0, 16),
      }
    : { ok: false, why: r.why, detail: r.detail };
  process.stdout.write(`${JSON.stringify(row)}\n`);
}

/** The table's rows: name, SHA-256 and expected answer, by SHA-256. */
function rows() {
  const md = readFileSync(fileURLToPath(new URL('./realFiles.md', import.meta.url)), 'utf8');
  const out = new Map();
  for (const line of md.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    // | `name` | source | device | `sha` | contents | expected |
    const name = /^`([^`]+)`$/.exec(cells[1] ?? '')?.[1];
    const sha = /^`([0-9a-f]{64})`$/.exec(cells[4] ?? '')?.[1];
    if (name === undefined || sha === undefined) continue;
    out.set(sha, { name, expected: cells[6] ?? '' });
  }
  return out;
}

/** A file the table leaves out: an archive, a raw or JPEG XL file, a Mac zip's resource fork. */
const passedOver = (path) =>
  /\.(zip|gz|nef|jxl)$/i.test(path) || path.split(/[\\/]/).includes('__MACOSX');

/** Every file under `dir`, at any depth. */
function walk(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out.sort();
}

function parent(argv) {
  const dirs = argv.filter((a) => !a.startsWith('--'));
  if (dirs.length === 0) {
    process.stderr.write('usage: realFiles.mjs <dir>... [--timeout=SECONDS]\n');
    process.exit(2);
  }
  const timeout = Number(argv.find((a) => a.startsWith('--timeout='))?.slice(10) ?? 60) * 1000;
  const self = fileURLToPath(import.meta.url);
  const table = rows();
  const seen = new Set();
  let bad = 0;
  let skipped = 0;
  process.stdout.write('| file | expected | answered | |\n|---|---|---|---|\n');
  for (const file of dirs.flatMap(walk)) {
    if (passedOver(file)) {
      skipped++;
      continue;
    }
    const sha = createHash('sha256').update(readAll(file)).digest('hex');
    const row = table.get(sha);
    if (row === undefined) {
      bad++;
      process.stdout.write(`| (a file in no row) | | | ✗ |\n`);
      continue;
    }
    seen.add(sha);
    const run = spawnSync(
      process.execPath,
      [`--max-heap-size=${HEAP_MIB}`, self, '--child', file],
      { timeout, killSignal: 'SIGKILL', encoding: 'utf8' },
    );
    let answered;
    if (run.error?.code === 'ETIMEDOUT' || run.signal === 'SIGKILL') {
      answered = `killed at ${timeout / 1000} s`;
    } else if (run.status !== 0) {
      answered = /heap out of memory|Allocation failed/.test(run.stderr)
        ? 'out of memory'
        : `exit ${run.status}`;
    } else {
      answered = said(JSON.parse(run.stdout.trim().split('\n').at(-1) ?? ''));
    }
    const same = answered === row.expected;
    if (!same) bad++;
    process.stdout.write(`| ${row.name} | ${row.expected} | ${answered} | ${same ? '✓' : '✗'} |\n`);
  }
  for (const [sha, row] of table) {
    if (seen.has(sha)) continue;
    bad++;
    process.stdout.write(`| ${row.name} | ${row.expected} | (no file) | ✗ |\n`);
  }
  process.stdout.write(`\n${table.size} rows, ${bad} disagreeing, ${skipped} passed over\n`);
  process.exit(bad === 0 ? 0 : 1);
}

const argv = process.argv.slice(2);
if (argv[0] === '--child') await child(argv[1]);
else parent(argv);
