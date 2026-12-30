// Rebuilds the usability register from the run folders and `.runs/status.json`:
// `node scripts/ux-lab/register.mjs`. Writes `.runs/register.json`, `register.md` and `register.html`,
// in that order, and stops at the first step that fails. How to edit the status: `STATUS.md`.
//
// The first step, `.runs/register-build/register.py`, holds a session's findings as well as the code
// that merges them, so it lives with the runs, out of git (`STATUS.md`).

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MERGE = join(HERE, '.runs/register-build/register.py');

if (!existsSync(MERGE)) {
  console.error(
    `There is no ${MERGE}. It holds a session's findings, so git doesn't: STATUS.md says what it must write.`,
  );
  process.exit(1);
}

for (const [command, script] of [
  ['python3', MERGE],
  [process.execPath, join(HERE, 'register-page.mjs')],
]) {
  const run = spawnSync(command, [script], { stdio: 'inherit' });
  if (run.error) console.error(`${command} could not be started: ${run.error.message}`);
  if (run.status !== 0) {
    console.error('Stopped: what comes after this step is still the version before.');
    process.exit(1);
  }
}
