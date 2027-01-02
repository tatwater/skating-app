/** Where a run keeps its things, and how the shell and the browser's process talk. */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LAB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const RUNS_DIR = join(LAB_DIR, '.runs');
export const ACCOUNTS_FILE = join(RUNS_DIR, 'accounts.json');
/** The founder's own server. Another, for a branch, is on a port of its own (`serve.sh`, UXLAB_PORT). */
const DEFAULT_PORT = 4310;
export const baseUrl = (port = DEFAULT_PORT): string => `http://localhost:${port}`;

/**
 * Which server a run is for. Four digits, with room for the map files' port after it, as `serve.sh` has
 * it: the built app's address for those is swapped for one of the same length.
 */
export function portOf(said: string | undefined): number {
  if (said === undefined || said === '') return DEFAULT_PORT;
  const port = Number(said);
  if (!/^\d{4}$/.test(said) || port < 1024 || port > 9998) {
    throw new Error('--port (or UXLAB_PORT) is 1024 to 9998: the one serve.sh was started on.');
  }
  return port;
}

export interface LabAccount {
  lab: number;
  clerkUserId: string;
  username: string;
  displayName: string;
}

export interface RunInfo {
  run: string;
  account: number;
  viewport: 'phone' | 'desktop';
  /** The server it is on; absent on the lab's own page, and in runs from before there was a choice. */
  port?: number;
  pid: number;
  startedAt: string;
}

const RUN_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/;
/** Folders in `.runs` that aren't runs. */
const RESERVED = new Set(['serve', 'gpx', 'photos', 'accounts', 'scenarios']);

/** What an open run can be told: the lab's own words, so none of them can be a run's name. */
const RUN_COMMANDS = new Set(
  (
    'look tap click doubletap doubleclick longpress hover rightclick drag swipe scroll zoom resize type key ' +
    'taptwo turn offline block crash forward ' +
    'files drop dialogs back reload open close-tab wait snapshot targets finish'
  ).split(' '),
);
/** And what the lab can be told with no run open. */
const LAB_COMMANDS = new Set(
  'help start runs summary accounts check-accounts make-gpx make-photos'.split(' '),
);

/** What the shell says of itself: whose browser its commands are for. Empty is unsaid. */
export interface Caller {
  run: string;
  account: string;
}

/**
 * Which run a command is for: the one it names first, or `LAB_RUN`'s. Naming one run in a shell that
 * belongs to another is refused, since that is a tap in someone else's browser.
 */
export function addressed(
  words: readonly string[],
  caller: Caller,
): { run: string; args: string[] } {
  const [first = '', ...rest] = words;
  if (RUN_COMMANDS.has(first)) {
    if (caller.run === '') {
      throw new Error(`Which run? Say lab RUN ${first} …, or set LAB_RUN.`);
    }
    return { run: caller.run, args: [...words] };
  }
  if (caller.run !== '' && first !== caller.run) {
    throw new Error(`This shell’s run is ${caller.run} (LAB_RUN), and the command names ${first}.`);
  }
  return { run: first, args: rest.length > 0 ? rest : ['look'] };
}

/** Refuses a shell that says it is one account and a run that is signed in as another. */
export function sameAccount(info: RunInfo, caller: Caller): void {
  // Account 0 is the lab's own page, with nobody signed in: anyone's to use.
  if (info.account === 0) return;
  if (caller.account !== '' && Number(caller.account) !== info.account) {
    throw new Error(
      `The run ${info.run} is account ${info.account}’s, and this shell is account ${caller.account}’s (LAB_ACCOUNT).`,
    );
  }
}

export function runDir(run: string, home = RUNS_DIR): string {
  if (!RUN_ID.test(run) || RESERVED.has(run) || RUN_COMMANDS.has(run) || LAB_COMMANDS.has(run)) {
    throw new Error(
      'A run id is 1 to 48 letters, digits, - or _, and not one of the lab’s own words.',
    );
  }
  return join(home, run);
}

export function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Written whole or not at all: the reader polls, and must never see half a file. */
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, path);
}

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // A sandboxed shell may not signal it, which still means it is there.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** A run nobody finished ends itself: two hours of testing, and some room. */
export const LIFETIME_MS = 2.5 * 3_600_000;

/**
 * Whether a run's browser is still up. Its process id alone can't say: after a restart of the machine
 * another program may have it, so a run past its lifetime is over whoever has the number.
 */
export function isLive(info: RunInfo): boolean {
  return Date.now() - Date.parse(info.startedAt) < LIFETIME_MS + 10 * 60_000 && alive(info.pid);
}

/** Every run whose browser is still up. */
export function liveRuns(home = RUNS_DIR): RunInfo[] {
  if (!existsSync(home)) return [];
  return readdirSync(home)
    .map((name) => ({ name, info: readJson<RunInfo>(join(home, name, 'run.json')) }))
    .filter(({ name, info }) => {
      if (info === null || existsSync(join(home, name, 'summary.json'))) return false;
      return isLive(info);
    })
    .map(({ info }) => info as RunInfo);
}

/**
 * Takes a run's id, and its account, for the process asking. Making the folder is the claim on the id:
 * only one caller can. The account's is written before the others' are read, so of two starts at one
 * moment at least one sees the other; both may, and then neither has it. A claim refused leaves nothing.
 */
export function claim(info: RunInfo, shared: boolean, home = RUNS_DIR): string {
  const dir = runDir(info.run, home);
  mkdirSync(home, { recursive: true });
  try {
    mkdirSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    throw new Error(`There is a run called ${info.run} already. Pick another id.`);
  }
  writeJson(join(dir, 'run.json'), info);
  // Account 0 is the lab's own page, with nobody signed in: any number of runs may have it.
  const busy =
    shared || info.account === 0
      ? undefined
      : liveRuns(home).find((r) => r.account === info.account && r.run !== info.run);
  if (busy) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(
      `Account ${info.account} is in use by the run ${busy.run}. Finish it, or take another.`,
    );
  }
  return dir;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A mailbox of files rather than a socket or a port, so that a tester's sandboxed shell, which may
 * reach no network, can still act: only `start` needs to launch a browser.
 */
export interface Letter {
  id: string;
  args: string[];
  cwd: string;
}

/** Longer than any one step may take, the longest typing included (`daemon.ts`). */
const ANSWER_MS = 20 * 60_000;

let sent = 0;
export async function ask(
  dir: string,
  args: string[],
  cwd: string,
  pid: number,
  patience = ANSWER_MS,
): Promise<unknown> {
  const from = Date.now();
  sent += 1;
  const id = `${Date.now()}-${process.pid}-${sent}`;
  writeJson(join(dir, 'mail', `${id}.in.json`), { id, args, cwd } satisfies Letter);
  const out = join(dir, 'mail', `${id}.out.json`);
  for (let i = 0; ; i++) {
    const answer = readJson<unknown>(out);
    if (answer !== null) {
      rmSync(out, { force: true });
      return answer;
    }
    if (Date.now() - from > patience || (i % 50 === 49 && !alive(pid))) {
      throw new Error('This run’s browser is gone. Start another run.');
    }
    await sleep(20);
  }
}

/** The next letters waiting, oldest first; each is taken away as it is read. */
export function collect(dir: string): Letter[] {
  const box = join(dir, 'mail');
  if (!existsSync(box)) return [];
  return readdirSync(box)
    .filter((f) => f.endsWith('.in.json'))
    .sort()
    .flatMap((f) => {
      const letter = readJson<Letter>(join(box, f));
      rmSync(join(box, f), { force: true });
      return letter === null ? [] : [letter];
    });
}

export function answer(dir: string, letter: Letter, value: unknown): void {
  writeJson(join(dir, 'mail', `${letter.id}.out.json`), value);
}
