# UX lab

A headless browser you drive from the shell, one user-level step at a time. Each step prints one line
of JSON and saves a screenshot. This page is about the lab only. It says nothing about the app: finding
your way around it is the test.

The commands below are written from the repo's root.

## Rules

- Everything here runs against dev. What you write there is real to other people using dev, and stays.
- One account, one run at a time. Use the account number you were given.
- Work from the screenshots. Don't read the app's code or its database to find out what to do.
- Never display an env file or a variable's value. The lab loads what it needs by itself.

## A run

```sh
scripts/ux-lab/lab start --run s01-phone --account 1 --viewport phone
scripts/ux-lab/lab s01-phone tap 195 420
scripts/ux-lab/lab s01-phone look
scripts/ux-lab/lab s01-phone finish
```

Open the screenshot named by `shot` after each step and decide the next one from it. The browser stays
open between commands, from any shell, until `finish` (or for two and a half hours).

**Say whose shell it is.** With `LAB_RUN` set, the run can be left out of a command, so nobody needs a
wrapper script. With `LAB_ACCOUNT` set too, a command that would reach another account's browser is
refused. If your shell forgets variables between commands, put them in front of each one:

```sh
LAB_RUN=s01-phone LAB_ACCOUNT=1 scripts/ux-lab/lab tap 195 420
```

Every answer starts with `run`. If it isn't yours, stop: the step went to someone else's browser.

**Keep helper files in the run's own folder**, `scripts/ux-lab/.runs/RUN/files/`, which `start` makes
and names in its answer. That goes for scripts, tracks and photos. Never use a shared scratch folder:
two testers' files with one name overwrite each other.

`start`, `make-gpx` and `make-photos` need the shell's sandbox off, for the network and the browser. The
commands on an open run work inside it.

Options of `start`:

| Option | |
|---|---|
| `--run ID` | Letters, digits and dashes, and not one of the lab's own words. An id can't be used twice. `LAB_RUN` serves too. |
| `--account 1`–`8` | Who is signed in. Refused while another run has the account. |
| `--viewport phone` | 390×844, touch, Android Chrome, processor slowed four times. |
| `--viewport desktop` | 1440×900, mouse and keyboard. |
| `--geo 44.53,-73.21` | Where the device says it is. Without it, the location permission is denied. |
| `--scheme light` or `dark` | The device's own setting. Light if you don't say. |

If `start` says nothing answers, the server isn't up. Tell whoever runs it; don't start another.

## Steps

X and Y are screenshot pixels, counted from the top left. A screenshot is exactly the screen's size.

| Command (after `lab RUN`) | |
|---|---|
| `look` | A new picture, touching nothing. |
| `tap X Y` | One tap, or one click. `click` is the same. |
| `doubletap X Y` | |
| `longpress X Y [--ms 900]` | No `--ms` or `--hold` may be over 30000. |
| `hover X Y`, `rightclick X Y` | Desktop only. |
| `drag X1 Y1 X2 Y2 [--hold MS] [--ms 500]` | `--hold` presses and waits before it moves. |
| `swipe X1 Y1 X2 Y2 [--ms 160]` | A flick, let go while moving. |
| `scroll X Y DOWN [RIGHT]` | Pixels, from that point. Negative is up or left. On a phone one stroke goes only as far as a finger can; `fingerReached` in the answer says how far it got, so scroll again for more. Too near the edge to move at all, it is refused. |
| `zoom X Y FACTOR` | A two-finger pinch around the point, or the mouse wheel with the pointer there. 2 is closer, 0.5 is farther; roughly. |
| `type TEXT` | Into whatever has the focus. Tap a field first. |
| `key KEY` | `Enter`, `Escape`, `Tab`, `Backspace`, `ArrowDown`, `Meta+K` … |
| `files PATH [PATH…]` | Answers the open file picker, or the next one to open. |
| `drop X Y PATH [PATH…]` | Drags files in from the computer and lets go at the point. Desktop only. |
| `dialogs accept` or `dismiss` | How the browser's own yes-or-no boxes are answered from now on. |
| `back`, `reload` | |
| `open /PATH` | Goes straight to an address. A person rarely does. |
| `wait MS` | |
| `snapshot` | Saves the accessibility tree: what a screen reader is told. |
| `targets` | Lists the press areas in view smaller than 44 by 44. |
| `finish` | Closes the browser and writes the summary. |

`lab runs` lists the open runs, `lab summary RUN [RUN…]` counts what the person did in any run, and `lab help` prints all of this in short.

## Reading a step

```json
{"run":"s01-phone","step":3,"shot":"…/shots/003.jpg","path":"/…","consoleErrors":[],"failedRequests":[],
 "timing":{"inputToPaintMs":36.1,"inputToScreenMs":168,"longTasks":1,"longestTaskMs":86}}
```

| Field | |
|---|---|
| `path` | The address now. |
| `consoleErrors`, `failedRequests` | New since the step before. |
| `inputToPaintMs` | From the input to the end of the first frame after it. The *first* reaction, which may only be a pressed look. |
| `inputToScreenMs` | Chrome's own figure for the slowest tap or key in the step, drawing included, to 8 ms. Not given for a long press, a move or a wheel. |
| `longTasks`, `longestTaskMs` | Times the page was too busy to answer for 50 ms or more. |
| `frames`, `gestureMs`, `worstFrameGapMs` | For a step that moves: frames drawn while it moved, how long it took, and the longest freeze. |
| `settled: false` | The screen was still changing when the picture was taken. `look` again. |
| `filePicker` | The app opened a file picker and is waiting for `files`. |
| `filesChosen`, `filesRefused` | What came of `files`. |
| `filesDropped`, `dropRefused` | What came of `drop`. Refused means nothing at that point takes a file; a real browser would have opened the file instead of the page. |
| `pageMagnified` | The whole page is magnified this many times, as by a pinch on something that isn't a map or a picture. It stays so until a pinch undoes it. |
| `fingers` | A pinch had no room: one finger was off the thing at that point. Pinch nearer its middle. |
| `dialog` | The browser's own box appeared: its words, and how it was answered. |
| `error` | The command didn't run, or ran out of time. The reason follows, and the exit code is 1. After one that ran out of time, nothing else touches the page until its input has ended. |

A picture is taken once the page has been quiet for a quarter of a second, or after three seconds.

## Files a tester may need

```sh
scripts/ux-lab/lab make-gpx --lake "Lake Morey" --state VT --date 2026-12-27 --start 13:05 --km 8 --out skate.gpx
scripts/ux-lab/lab make-photos --gpx skate.gpx --out photos
```

`make-gpx` draws a believable skate that stays on that lake. If the name fits several lakes it lists
them, and `--lake-id` picks one. Also: `--pace 5:00` (a km), `--near lat,lng` for the part of a big lake,
`--pause MIN`, `--auto-pause`, `--name`, `--seed` for another route, and `--zone` for the start time
(New York if you don't say). Without `--out` it goes to `.runs/gpx/`.

`make-photos` makes six phone-sized JPEGs with the time and place a camera would write. Take those from
a track with `--gpx`, or give `--at "2026-12-27 13:05" --geo lat,lng`. `--no-gps` and `--no-time` leave
them out. The pictures are drawn, not photographed.

Keep what you make under `scripts/ux-lab/.runs/`, which git ignores.

## What a run leaves

`scripts/ux-lab/.runs/RUN/`: `shots/NNN.jpg`, `actions.jsonl` (every step in full), `snapshots/NNN.yml`,
`browser.log`, `files/`, and `summary.json` after `finish`: errors, the timing as median, 75th
percentile and worst, and these counts:

| Field | |
|---|---|
| `userInputs` | What the person did, in all and by kind. **Compare runs by this.** Looks, waits and refused commands aren't in it. |
| `watching` | `look`, `wait`, `snapshot` and `targets`: the tester's own. |
| `commandsRefused` | Commands that didn't run. |
| `steps`, `inputs` | Every step, looks and waits included. The first runs' summaries have only these; `lab summary RUN` counts them the new way from their record. |

## Is it the lab or the app?

`lab start --run ID --control --viewport phone` (or `desktop`) opens a page of the lab's own, with nobody
signed in and no server needed: a plain map, one pin inside it and one laid over it, and a place to drop
files. It writes out the map's zoom, the page's magnification and what was dropped. When a gesture does
something odd, try it there.

## What the lab can't tell you

- **No on-screen keyboard.** On a real phone it covers the lower part of the screen. `type` sends
  hardware keys.
- **Speed is a comparison, not a phone's.** Drawing is done without a graphics chip, and several runs at
  once slow each other. Compare steps with each other, and don't quote a number as a user's wait.
- **One pixel per point.** Text and hairlines look rougher than on a phone.
- **Your own thinking time** is in `wallSeconds`. It isn't the app's.
- Error reporting, analytics and Clerk's telemetry are blocked, so a run never shows up in them.

## Running the server

One person does this, once. On a new machine, get the browser first: installing the packages doesn't
bring it, and the web app's own tests use a smaller one that can't stand in for it. On Linux, add
`--with-deps` before `chromium`.

```sh
pnpm --filter @skating/ux-lab exec playwright install chromium
```

Then:

```sh
scripts/ux-lab/serve.sh
```

It builds the web app if the code changed (`--rebuild` forces it), then serves the production build at
`http://localhost:4310` against dev, with the map's files passed through port 4311. It stays in the
foreground; Ctrl+C stops both. It is ready when this prints 200:

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:4310/
```

It needs the web app's env file for dev, which git never holds. The first time, say where it is:

```sh
UXLAB_WEB_ENV=/path/to/apps/web/.env.local scripts/ux-lab/serve.sh
```

It remembers that path (in `.runs/serve/web-env`, the path alone) for itself and for `lab`, so nobody has
to say it again. With no path given or remembered, it uses this checkout's own `apps/web/.env.local`. It
refuses anything but dev's keys.

`lab accounts` makes any of the eight accounts that is missing, and `lab check-accounts` signs in to each
and says whether it worked. Both need `UXLAB_ACCOUNT_EMAIL`, the accounts' address with `{n}` where the
number goes. Use a mail provider's test inbox, never an address somebody reads.

## The other files here

| File | |
|---|---|
| `TESTER.md` | The brief a tester reads. |
| `PROCESS.md` | How to run a whole session: roles, order, briefs, and what went wrong before. |
| `STATUS.md` | How to keep the register's status up to date. |
| `register.mjs`, `register-page.mjs` | Build the register of issues from the run folders. |

Everything a session produces stays in `.runs/` and out of git, because this repository is public: runs
and their screenshots, the accounts' ids, the scenario cards, the findings, and the register with the
scripts that hold its findings (`STATUS.md` says more). A fresh clone has the tools and none of that.
