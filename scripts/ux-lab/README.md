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
| `--port 4320` | A branch's server instead of the usual one on 4310 (*A branch, before it merges*). The whole run belongs to it: signing in, `open`, and what counts as leaving the app. `UXLAB_PORT` serves too. The answer names the port. |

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
| `taptwo X1 Y1 X2 Y2 MS` | Two presses in two places, `MS` from one to the next (60 to 30000), for a second press made before the first has been answered. `pressesApartMs` says what it came to. |
| `longpress X Y [--ms 900]` | No `--ms` or `--hold` may be over 30000. |
| `hover X Y`, `rightclick X Y` | Desktop only. |
| `drag X1 Y1 X2 Y2 [--hold MS] [--ms 500]` | `--hold` presses and waits before it moves. |
| `swipe X1 Y1 X2 Y2 [--ms 160]` | A flick, let go while moving. |
| `scroll X Y DOWN [RIGHT]` | Pixels, from that point. Negative is up or left. On a phone one stroke goes only as far as a finger can; `fingerReached` in the answer says how far it got, so scroll again for more. Too near the edge to move at all, it is refused. |
| `zoom X Y FACTOR` | A two-finger pinch around the point, or the mouse wheel with the pointer there. 2 is closer, 0.5 is farther; roughly. |
| `resize W H` | Drags the window's corner to a new size, through the sizes between: 320 to 2560 wide, 480 to 1600 high. Every picture from then on is that size, and so are the points you aim at; `window` in the answer says it. Desktop only. |
| `turn` | The phone turned on its side, and back the next time. The page stays, and so does the focus; `phone` and `window` in the answer say which way up it is now. Phone only. |
| `offline on` or `off` | `on` loses the signal, sockets included, and `off` brings it back. Every answer says `"network":"off"` until then. `finish` brings it back too, but closes at once: say `offline off` first to see what goes through. |
| `block signin on` or `off` | The sign-in service (Clerk) out of reach while everything else works and the device thinks it's online: for a sign-out or a sign-in that can't be answered. See *One service gone*. |
| `block data on` or `off` | The same for the data server (Convex), its open sockets included: `socketsClosed` says how many. The app opens one again by itself after `off`, within a few seconds. |
| `crash` | Makes the whole app crash while it's drawing, so that its crash screen comes up. `crashedByTheLab` is what the screen says, and `crashButtons` its buttons. See *A crash on purpose*. |
| `crash page` | The same for only the page inside the app: its bars stay, and the page's own crash note comes up. |
| `type TEXT` | Into whatever has the focus. Tap a field first. |
| `key KEY` | `Enter`, `Escape`, `Tab`, `Backspace`, `ArrowDown`, `Meta+K` … |
| `files PATH [PATH…]` | Answers the open file picker, or the next one to open. |
| `drop X Y PATH [PATH…]` | Drags files in from the computer and lets go at the point. Desktop only. |
| `dialogs accept` or `dismiss` | How the browser's own yes-or-no boxes are answered from now on. |
| `back`, `forward`, `reload` | The browser's own. `forward` is refused when there is nothing to go forward to. |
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
| `pageLoadedAgain` | The page was loaded in this step. After `open` or `reload` that's you; after anything else the app did it, and whatever its page was holding is gone. |
| `pageLoadedFor` | With `start` and each load: who the server drew the page for. See *Signed in on the page*. |
| `network`, `blocked` | What the lab has cut off at the moment, on every step until it's back. |
| `crashedByTheLab` | The crash is the lab's (`crash`), never a fault of the app's. `no crash screen` means none came up. |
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
  isn't the app's…*). `look`, `wait`, `back`, `forward`, `open` and `close-tab` still work.
- A link to another program, an email say, opens nothing.
- None of these count as the person's doing in the summary. A link that leads outside is still worth a
  finding if the person would have wanted it.

What may still be reached: the app's own pages in any tab; what those pages fetch for themselves (the
backend, map files, Clerk); in a frame, only the sign-in form's bot check; and Clerk's two redirects that
sign a test account in. `src/outside.ts` is the list. The outside sign-ins the app knows (`src/hosts.ts`)
don't resolve at all.

## Breaking it on purpose

Each of these is the lab's doing, so none of them counts as the person's in the summary.

### A crash on purpose

`crash` makes one of the app's own components throw as it draws, and leaves the rest to the app. The page
isn't loaded again, and the address, the connections and anything waiting to be sent are left alone. Only
what the crash screen takes down is lost, as in any crash. It works with the signal off too. Nothing has to
be put back: *Try again* draws the app as it is.

- **The crash isn't a finding.** What the app does about it may be: the screen's words, what *Try again*
  brings back, what was lost. The summary lists the lab's crashes under `crashesByTheLab`, and leaves its
  error out of `consoleErrors`. Any other error there is the app's own.
- If no crash screen comes up the step says so and exits with 1.
- `crash` is caught at the top, and every provider goes with it. `crash page` is caught by the page's own
  note where it has one (Latest, and a report, a hazard or a bounty opened on its own), and by the big
  crash screen where not.

### No signal

What fails while `offline` is on is in `failedRequests` as `signal cut by the lab, …`, and the browser's own
error about it is left out of `consoleErrors`. The summary's `signalOffByTheLab` gives the first and last step
of each time.

### One service gone

- What was already on its way when you blocked it still arrives. What fails afterwards is in
  `failedRequests` as `blocked by the lab, …`.
- Only the browser is kept from it: the web server still reaches both, so a page that's loaded
  meanwhile can come up drawn for the person signed in.
- With `signin` blocked, a reload may not load at all. Dev's sign-in service wants to see the page itself
  from time to time. `block signin off`, then `open /`.
- It is refused until the app has asked that service for something in this run.
- A tab the app opens while something is blocked may get its first requests through.

### Signed in on the page

`start` hands the app's own sign-in page a ticket where a person would type a code. From there on the two
are the same: the page the server drew for nobody stays, with somebody signed in on it. `start` says so
with `"pageLoadedFor":"nobody"`. It lasts until the page is loaded again, so get around by pressing links:
`open` and `reload` load a page drawn for the person signed in, and say so.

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
magnification and what was dropped. When a gesture does something odd, try it there. It has more pages:

- `open /still` can't scroll, and is slow to answer the wheel.
- `open /device` says what it knows of its signal, its socket, which way up it is and when it was pressed.
- `open /services` shows what it gets from two stand-ins for the app's services.
- `open /crash` has both kinds of crash screen.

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

### A branch, before it merges

A second server, on a port of its own, serves another checkout beside the first:

```sh
UXLAB_PORT=4320 UXLAB_APP=/path/to/the/branch/checkout scripts/ux-lab/serve.sh
scripts/ux-lab/lab start --run v01-desk --account 5 --viewport desktop --port 4320
```

- **Only for a fix in the web app.** The branch's pages talk to dev's backend as it is, so a change to
  `packages/convex` isn't there.
- `UXLAB_PORT` is 1024 to 9998, and the map's files take the next port up. `UXLAB_APP` is the checkout's
  root, with `pnpm install` done; unsaid, it is the one this lab is in.
- A rebuild needs `lsof` and `ps`, to see that no server is running on the last build. A sandboxed shell may
  not have them, and it is refused there.
- The build goes to that checkout's own `apps/web/.output`, so one checkout serves one port at a time. A
  build is refused while a server is running on the last one. Its log is `.runs/serve/build-PORT.log`.
- The accounts are the same eight: one run each, whichever server it is on.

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
