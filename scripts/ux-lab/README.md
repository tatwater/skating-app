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
| `--geo 44.53,-73.21` | Where the device says it is, with the permission already given. Without `--geo`, the permission is denied. |
| `--geo prompt` | A device nobody has asked yet. The first step in which the app asks says so (`askedForLocation`), and the app is told no: there is nobody here to press Allow. |
| `--scheme light` or `dark` | The device's own setting. Light if you don't say. |

If `start` says nothing answers, the server isn't up. Tell whoever runs it; don't start another.

## Steps

X and Y are screenshot pixels, counted from the top left. A screenshot is exactly the screen's size.

Each step answers with one picture, and a tap goes where you aim it from the picture before. Commands
chained in one shell line all aim from the same old picture, so they go blind: look before every tap that
could post, discard or leave.

| Command (after `lab RUN`) | |
|---|---|
| `look` | A new picture, touching nothing. |
| `tap X Y` | One tap, or one click. `click` is the same. |
| `doubletap X Y [--gap 130]` | Two presses, `--gap` ms from one to the next (60 to 30000). `pressesApartMs` in the answer says what it came to, by the page's own clock. Chrome takes two taps as a double up to about 400 ms apart on the phone and 500 on the desktop. |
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
| `open '/PATH'` | Goes straight to an address. A person rarely does. Keep the quotes: without them the shell takes the `?` and `&` of an address for itself. |
| `close-tab` | Closes every tab but the app's own page. |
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
| `leftApp` | Where the app tried to go outside itself. See below. |
| `askedForLocation` | With `--geo prompt`: the app asked where the device is, in this step. |
| `tabsOpen` | More than one tab is open, and the newest is in front. |
| `error` | The command didn't run, or ran out of time. The reason follows, and the exit code is 1. After one that ran out of time, nothing else touches the page until its input has ended. |

A picture is taken once the page has been quiet for a quarter of a second, or after three seconds.

## It stays in the app

The browser belongs to the app's own address and never leaves it. A tab or popup for anywhere else is
closed, and a page sent anywhere else stays where it was, with what you entered. The step that did it says
so and exits with 1:

```json
{"error":"This step tried to leave the app, for accounts.google.com/o/oauth2/v2/auth. The lab closed the tab it opened, and the step counts as refused. look before the next step.",
 "leftApp":["accounts.google.com/o/oauth2/v2/auth"]}
```

- If it happened after a step had answered, the next one says it in `leftApp`, and isn't done if it would
  have touched the page (*Since the last step the app tried to leave…*).
- While the page in front isn't the app's, every step that touches a page is refused (*The page in front
  isn't the app's…*). `look`, `wait`, `back`, `open` and `close-tab` still work.
- A link to another program, an email say, opens nothing.
- None of these count as the person's doing in the summary. A link that leads outside is still worth a
  finding if the person would have wanted it.

What may still be reached: the app's own pages in any tab; what those pages fetch for themselves (the
backend, map files, Clerk); in a frame, only the sign-in form's bot check; and Clerk's two redirects that
sign a test account in. `src/outside.ts` is the list. The outside sign-ins the app knows (`src/hosts.ts`)
don't resolve at all.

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
signed in and no server needed: a plain map, one pin inside it and one laid over it, a place to drop files,
a button that times taps, and every way out of the app there is. It writes out the map's zoom, the page's
magnification and what was dropped. When a gesture does something odd, try it there. `open /still` there is
a page that can't scroll and is slow to answer the wheel.

After changing the lab itself, run `pnpm --filter @skating/ux-lab test:browser`: it drives that page with the
lab's own commands, on both viewports, in a few minutes. CI doesn't run it, since it has only the
smaller browser.

## What the lab can't tell you

- **No on-screen keyboard.** On a real phone it covers the lower part of the screen. `type` sends
  hardware keys.
- **Speed is a comparison, not a phone's.** Drawing is done without a graphics chip, and several runs at
  once slow each other. Compare steps with each other, and don't quote a number as a user's wait.
- **One pixel per point.** Text and hairlines look rougher than on a phone.
- **The page doesn't bounce.** Chrome on a Mac bounces a page scrolled past its end, and the lab's wheel
  could leave it stuck there, drawn up to 75 px from where clicks landed. The lab turns the bounce off, so
  what a trackpad or a phone does at the end of a page can't be judged here.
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
