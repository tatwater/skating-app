/** `lab <command>`: every command prints one line of JSON, and an error is a line too. */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeAccounts } from './accounts';
import { signInTicket } from './clerk';
import type { StartOrder } from './daemon';
import type { Shot } from './exif';
import { gpxOf, insideOutline, instantIn, metersOf, planSkate } from './gpx';
import { findLake } from './lake';
import { makePhotos, PHOTO_COUNT } from './photos';
import { redact } from './redact';
import {
  ACCOUNTS_FILE,
  addressed,
  ask,
  baseUrl,
  type Caller,
  claim,
  isLive,
  type LabAccount,
  liveRuns,
  portOf,
  RUNS_DIR,
  type RunInfo,
  readJson,
  runDir,
  sameAccount,
} from './runs';
import { type StepRecord, userInputsOf } from './summary';

const HELP = `lab start --run <id> --account <1-8> --viewport phone|desktop [--geo lat,lng|prompt] [--scheme light|dark] [--port 4310]
With LAB_RUN set, <run> can be left out: LAB_RUN=<id> lab look.
lab <run> look                          a picture, touching nothing
lab <run> tap X Y                       (click is the same)
lab <run> doubletap X Y [--gap 130]     ms from one press to the next (doubleclick is the same)
lab <run> taptwo X1 Y1 X2 Y2 MS         two presses in two places, MS from one to the next
lab <run> longpress X Y [--ms 900]
lab <run> hover X Y | rightclick X Y    desktop only
lab <run> drag X1 Y1 X2 Y2 [--hold MS] [--ms 500]
lab <run> swipe X1 Y1 X2 Y2 [--ms 160]  a quick flick, let go while moving
lab <run> scroll X Y DOWN [RIGHT]       in pixels; negative is up or left
lab <run> zoom X Y FACTOR               2 is closer, 0.5 is farther
lab <run> resize W H                    the window, 320-2560 by 480-1600; desktop only
lab <run> turn                          the phone on its side, or back upright; phone only
lab <run> offline on|off                on loses the signal, off brings it back
lab <run> block signin|data on|off      one service out of reach, the rest working: sign-in, or the data server
lab <run> crash [page]                  makes the app crash, for its crash screen; page: only the page inside it
lab <run> type TEXT                     into whatever has the focus
lab <run> key KEY                       Enter, Escape, Tab, Backspace, Meta+K …
lab <run> files PATH [PATH…]            for the open file picker, or the next one
lab <run> drop X Y PATH [PATH…]         files dragged in from the computer; desktop only
lab <run> dialogs accept|dismiss        how the browser's own yes-or-no boxes are answered
lab <run> back | forward | reload | open '/PATH' | wait MS    quotes: a shell reads ? and & itself
lab <run> close-tab                     closes every tab but the app's own page
lab <run> snapshot                      the accessibility tree, to a file
lab <run> targets                       press areas in view under 44 by 44
lab <run> finish                        closes the browser, writes summary.json
lab runs                                what is still open
lab summary <run> [<run>…]              how much the person did, counted the same for every run
lab start --run <id> --control --viewport phone|desktop    the lab's own page, to check a gesture on
lab make-gpx --lake NAME [--state VT] | --lake-id ID   --date 2026-12-27 --start 13:05 --km 8
             [--pace 5:00 per km] [--near lat,lng] [--pause MIN] [--auto-pause] [--name TEXT] [--seed N] [--out FILE]
lab make-photos --out DIR [--gpx FILE | --at "2026-12-27 13:05" [--geo lat,lng]] [--no-gps] [--no-time]
lab accounts | check-accounts           make the eight accounts, or sign in to each`;

const here = dirname(fileURLToPath(import.meta.url));
/**
 * What the wrapper passes first: where the caller stood (it has moved to the lab's own folder), and the
 * run and account the shell says it belongs to, empty when it says neither.
 */
const [cwd = process.cwd(), callerRun = '', callerAccount = '', ...words] = process.argv.slice(2);
const caller: Caller = { run: callerRun, account: callerAccount };
const say = (line: object) => process.stdout.write(`${JSON.stringify(line)}\n`);

function flags(args: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (!a.startsWith('--')) throw new Error(`${a} isn’t expected there. Run lab help.`);
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = 'yes';
    else {
      out[a.slice(2)] = next;
      i++;
    }
  }
  return out;
}

function place(text: string | undefined): { lat: number; lng: number } | null {
  if (text === undefined) return null;
  const [lat, lng] = text.split(',').map(Number);
  if (lat === undefined || lng === undefined || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) {
    throw new Error('A place is lat,lng, such as 44.53,-73.21.');
  }
  return { lat, lng };
}

async function serverUp(port?: number): Promise<void> {
  const up = await fetch(baseUrl(port), { redirect: 'manual' }).then(
    () => true,
    () => false,
  );
  if (!up) throw new Error(`Nothing answers at ${baseUrl(port)}. Is serve.sh running?`);
}

async function start(args: string[]): Promise<void> {
  const f = flags(args);
  const run = f.run ?? caller.run;
  if (caller.run !== '' && run !== caller.run) {
    throw new Error(`This shell’s run is ${caller.run} (LAB_RUN), and --run says ${run}.`);
  }
  // Said before anything is asked of the server; `claim` is what holds the id.
  if (existsSync(runDir(run))) {
    throw new Error(`There is a run called ${run} already. Pick another id.`);
  }
  const viewport = f.viewport;
  if (viewport !== 'phone' && viewport !== 'desktop')
    throw new Error('--viewport is phone or desktop.');
  const scheme = f.scheme ?? 'light';
  if (scheme !== 'light' && scheme !== 'dark') throw new Error('--scheme is light or dark.');
  const where = f.geo === 'prompt' ? null : place(f.geo);
  const geo =
    f.geo === 'prompt' ? 'prompt' : where && { latitude: where.lat, longitude: where.lng };
  // In this process's name; the browser's process writes its own over it.
  const taken = (account: number, port?: number): RunInfo => ({
    run,
    account,
    viewport,
    ...(port === undefined ? {} : { port }),
    pid: process.pid,
    startedAt: new Date().toISOString(),
  });
  if (f.control !== undefined) {
    const dir = claim(taken(0), true);
    return launch(dir, { dir, run, account: 0, viewport, geo, scheme }, 'nobody');
  }
  const port = portOf(f.port ?? process.env.UXLAB_PORT);
  const wanted = f.account ?? caller.account;
  if (caller.account !== '' && wanted !== caller.account) {
    throw new Error(
      `This shell is account ${caller.account}’s (LAB_ACCOUNT), and --account says ${wanted}.`,
    );
  }
  const account = (readJson<LabAccount[]>(ACCOUNTS_FILE) ?? []).find(
    (a) => a.lab === Number(wanted),
  );
  if (!account) throw new Error('--account is 1 to 8.');
  await serverUp(port);
  const dir = claim(taken(account.lab, port), f['allow-shared'] !== undefined);
  const ticket = await signInTicket(account.clerkUserId).catch((err: Error) => {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  });

  const order: StartOrder = {
    dir,
    run,
    account: account.lab,
    clerkUserId: account.clerkUserId,
    viewport,
    geo,
    scheme,
    ticket,
    port,
  };
  return launch(dir, order, account.displayName);
}

/** The run's own process, started and heard from once its first screen is up. */
async function launch(dir: string, order: StartOrder, as: string): Promise<void> {
  const { run, account, viewport, port } = order;
  // A tester's own scripts and files live here, where no other run's can take their name.
  const files = join(dir, 'files');
  mkdirSync(files, { recursive: true });
  const log = openSync(join(dir, 'browser.log'), 'a');
  // The browser's process gets the ticket by hand and none of this shell's keys.
  const { PATH, HOME, TMPDIR, PLAYWRIGHT_BROWSERS_PATH } = process.env;
  const env = { PATH, HOME, TMPDIR, PLAYWRIGHT_BROWSERS_PATH };
  const child = spawn(process.execPath, ['--import', 'tsx', join(here, 'daemon.ts')], {
    cwd: dirname(here),
    detached: true,
    stdio: ['pipe', log, log],
    env: Object.fromEntries(
      Object.entries(env).filter(([, v]) => v !== undefined),
    ) as NodeJS.ProcessEnv,
  });
  child.stdin?.end(JSON.stringify(order));
  child.unref();
  let gone = false;
  child.on('exit', () => {
    gone = true;
  });
  const ready = join(dir, 'ready.json');
  // Longer than signing in and the first picture may take by their own limits (`daemon.ts`).
  for (let i = 0; i < 2400 && !gone; i++) {
    const first = readJson<{ error?: string }>(ready);
    if (first) {
      say({ run, account, as, viewport, port, files, ...first });
      if (first.error) process.exitCode = 1;
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!gone && child.pid !== undefined) process.kill(-child.pid);
  throw new Error(`The browser didn’t start. See ${join(dir, 'browser.log')}`);
}

async function makeGpx(args: string[]): Promise<void> {
  const f = flags(args);
  if (!f.lake && !f['lake-id']) throw new Error('make-gpx needs --lake or --lake-id.');
  if (!f.date || !f.start) throw new Error('make-gpx needs --date and --start.');
  const km = Number(f.km ?? 8);
  const [m, s] = (f.pace ?? '5:00').split(':').map(Number);
  const secondsPerKm = (m ?? 0) * 60 + (s ?? 0);
  if (!(km > 0 && km <= 100) || !(secondsPerKm >= 60 && secondsPerKm <= 1800)) {
    throw new Error('--km is up to 100, and --pace is minutes and seconds a km, such as 5:00.');
  }
  const lake = await findLake({ name: f.lake, id: f['lake-id'], state: f.state });
  const near = place(f.near);
  const points = planSkate({
    outline: lake.outline,
    ...(near ? { near: [near.lng, near.lat] as [number, number] } : {}),
    startMs: instantIn(f.date, f.start, f.zone ?? 'America/New_York'),
    meters: km * 1000,
    secondsPerKm,
    ...(f.pause ? { pauseSeconds: Number(f.pause) * 60 } : {}),
    autoPause: f['auto-pause'] !== undefined,
    seed: Number(f.seed ?? 1),
  });
  const dry = points.filter((p) => !insideOutline([p.lng, p.lat], lake.outline)).length;
  if (dry > 0) throw new Error(`${dry} points fell ashore. Try another --seed.`);
  const file = f.out
    ? resolve(cwd, f.out)
    : join(RUNS_DIR, 'gpx', `activity_${f.date.replace(/-/g, '')}_${f.start.replace(':', '')}.gpx`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, gpxOf(points, f.name ?? 'Ice Skating'));
  const [first, last] = [points[0], points.at(-1)];
  say({
    gpx: file,
    lake: { id: lake.id, name: lake.name, states: lake.states },
    points: points.length,
    pointsOnLand: dry,
    km: Math.round(metersOf(points) / 10) / 100,
    started: new Date(first?.t ?? 0).toISOString(),
    ended: new Date(last?.t ?? 0).toISOString(),
    putIn: [first?.lat.toFixed(5), first?.lng.toFixed(5)].join(','),
  });
}

/** `2026-12-27 13:05:00` and `-05:00`: an instant as a camera in New York would stamp it. */
function cameraClock(ms: number): { clock: string; offset: string } {
  const zone = 'America/New_York';
  const clock = new Date(ms).toLocaleString('sv-SE', { timeZone: zone });
  const behind = Math.round((Date.parse(`${clock.replace(' ', 'T')}Z`) - ms) / 60_000);
  const hours = String(Math.floor(Math.abs(behind) / 60)).padStart(2, '0');
  return {
    clock,
    offset: `${behind < 0 ? '-' : '+'}${hours}:${String(Math.abs(behind) % 60).padStart(2, '0')}`,
  };
}

async function photos(args: string[]): Promise<void> {
  const f = flags(args);
  if (!f.out) throw new Error('make-photos needs --out, a folder.');
  let shots: { t: number; lat?: number; lng?: number }[] = [];
  if (f.gpx) {
    const text = readFileSync(resolve(cwd, f.gpx), 'utf8');
    const track = [
      ...text.matchAll(/<trkpt lat="([^"]+)" lon="([^"]+)">[\s\S]*?<time>([^<]+)<\/time>/g),
    ].map((m) => ({ lat: Number(m[1]), lng: Number(m[2]), t: Date.parse(m[3] ?? '') }));
    if (track.length < PHOTO_COUNT) throw new Error('That file has no track the lab can read.');
    shots = Array.from(
      { length: PHOTO_COUNT },
      (_, i) =>
        track[Math.floor(((i + 0.5) / PHOTO_COUNT) * track.length)] as (typeof track)[number],
    );
  } else if (f.at) {
    const [date = '', time = ''] = f.at.split(/[ T]/);
    const at = instantIn(date, time, 'America/New_York');
    const geo = place(f.geo);
    shots = Array.from({ length: PHOTO_COUNT }, (_, i) => ({
      t: at + i * 4 * 60_000,
      ...(geo ?? {}),
    }));
  }
  const facts = shots.map(
    ({ t, lat, lng }): Shot => ({
      ...(f['no-time'] === undefined ? { taken: cameraClock(t) } : {}),
      ...(f['no-gps'] === undefined && lat !== undefined && lng !== undefined
        ? { place: { lat, lng } }
        : {}),
    }),
  );
  say({ photos: await makePhotos(resolve(cwd, f.out), facts), facts });
}

/** The effort of any run, the first ones included, counted one way from its own record. */
function effort(runs: string[]): void {
  if (runs.length === 0) throw new Error('summary needs one run or more.');
  for (const run of runs) {
    const file = join(runDir(run), 'actions.jsonl');
    if (!existsSync(file)) throw new Error(`There is no record of a run called ${run}.`);
    const steps = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as StepRecord);
    say({ run, steps: steps.length, userInputs: userInputsOf(steps) });
  }
}

async function main(): Promise<void> {
  const [command = 'help', ...args] = words;
  switch (command) {
    case 'help':
    case '--help':
      process.stdout.write(`${HELP}\n`);
      return;
    case 'start':
      return start(args);
    case 'runs':
      say({ open: liveRuns() });
      return;
    case 'summary':
      return effort(args);
    case 'accounts':
      await serverUp();
      return makeAccounts(say, true);
    case 'check-accounts':
      await serverUp();
      return makeAccounts(say, false);
    case 'make-gpx':
      return makeGpx(args);
    case 'make-photos':
      return photos(args);
  }
  const { run, args: told } = addressed(words, caller);
  const dir = runDir(run);
  const info = readJson<RunInfo>(join(dir, 'run.json'));
  if (!info) throw new Error(`There is no run or command called ${run}. Run lab help.`);
  sameAccount(info, caller);
  if (existsSync(join(dir, 'summary.json')) || !isLive(info)) {
    throw new Error(`The run ${run} is over. Start another.`);
  }
  const answer = (await ask(dir, told, cwd, info.pid)) as {
    error?: string;
  };
  say(answer);
  if (answer.error) process.exitCode = 1;
}

main().catch((err: Error) => {
  // A browser's error can carry the address it was opening, and with it a sign-in ticket.
  say({ error: redact(err.message.split('\n')[0] ?? '') });
  process.exitCode = 1;
});
