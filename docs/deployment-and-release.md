# Deployment and release

How a change gets from a merged PR onto a phone, a browser and the backend; how dev is refreshed from
production; and the cutover that stands production up. Three deployables (Convex, web, mobile), each
with its own release mechanics, plus the hand-run data pipelines that feed them.

> **Who this is for.** Whoever is about to ship something and wants to know which command, from
> which directory, against which environment, and what will silently *not* have shipped afterwards.
> Account-level setup (services, keys, DNS) lives in
> [`plans/05-accounts-and-credentials.md`](../plans/05-accounts-and-credentials.md); the GitHub and
> Vercel settings that switch the deploys on are a checklist of their own,
> [`docs/deploy-settings.md`](./deploy-settings.md). This doc is the process, and the cutover's
> runbook at its end.

---

## What deploys what

| Deployable | Dev | Production |
|---|---|---|
| **Convex** backend | `deploy-dev.yml` on each merge to main, once `DEPLOY_DEV` is `on`; until then by hand (`pnpm convex-dev --once`) | `deploy-production.yml`, started by hand and approved (D466); never `convex deploy` by hand |
| **Web** (`apps/web`) | Vercel builds main by itself; once `DEPLOY_DEV_WEBSITE` is `on`, the `dev` branch the workflow moves after the backend | the `production` branch, which only the production workflow moves, after its backend |
| **Mobile** (`apps/mobile`) | `eas build` / `eas update`, **by hand** | not launched (early 2027) |
| Tiles and corpus data | `scripts/basemap`, `scripts/etl`, `scripts/imagery`, **by hand** | production writes the shared data after the cutover (D464); dev takes it by refresh |
| Dev's copy of production | the console's **Refresh** page on dev starts `refresh-dev.yml`, once `REFRESH_DEV` is `on` | never |

Every workflow is **inert until its switch is on** (the repository variables in
[`deploy-settings.md`](./deploy-settings.md)): an off run ends green and its summary says so. To
learn whether merges deploy dev today, read the newest **Deploy dev** run's summary
(`gh run list --workflow deploy-dev.yml`, then `gh run view <id>`): *Off*, *Held*, or *Deploying*.

**The rules the workflows keep** (D469):

- **Production deploys only a commit that passed CI** on main: the `CI` check's own run, green, for
  that exact commit. A commit main has moved past may still go, if it passed.
- **Forward only.** Neither workflow deploys a commit older than what its branch already serves, so
  re-running an old run never rolls the backend back (it has no rollback). The `production` and
  `dev` branches move forward or not at all.
- **The logs are filtered.** The repository is public, and so are its run logs. A deploy's output
  passes a filter that masks the key and withholds a schema error's document; a refresh prints
  counts and table names only, and keeps every other command's output in a file on the runner that
  is never printed or uploaded.
- **Which deployment answered is checked before any write.** A deploy key's prefix names its
  deployment, and the workflow refuses any other; `CONVEX_DEPLOYMENT`, `CONVEX_DEPLOYMENT_TOKEN`,
  the self-hosted pair, or a `.env` or `.env.local` in the checkout stops it, since each would let
  the CLI choose another. Then the deploy asks the deployment for its own address before pushing
  (`convex deploy --cmd`), and every refresh step asks dev (`devRefresh:answering`).
- **One at a time on dev.** A dev deploy and a refresh share one lock, so they never overlap. GitHub
  keeps one waiting run per lock: a third run that queues behind a running one replaces the one
  already waiting, which is then cancelled. If a dev deploy shows *cancelled* that way, start
  **Deploy dev** again by hand; a refresh shows *GitHub didn't start it* on its page, and is pressed
  again.
- **A campaign holds dev.** While `DEV_DEPLOY_HOLD` is set, dev's deploys and its refresh end green
  without touching dev (its summary shows the hold's text, so keep the text plain).

CI (`.github/workflows/ci.yml`) lints, type-checks, tests, and pushes the Convex functions to a
*throwaway local backend* to prove they compile and that `convex/_generated` is current. That is a
check, not a deploy.

---

## Environments

Until the cutover (below), **only the dev tier has ever been brought up.**

| Layer | Dev | Prod |
|---|---|---|
| Convex | `agile-bee-397` (`teagan-atwater:skating-app:dev`) | `diligent-guanaco-965`, **uninitialized** until the seed |
| Clerk | dev instance `polite-lemming-64` (`pk_test_…`, email-code sign-in only) | production instance on `skate.report`, made at the cutover |
| Vercel | `skating-app-eight.vercel.app` (main, or the `dev` branch) and a preview per PR | `skate.report`, from the `production` branch |
| EAS environments | `development`, `preview`, both on dev Convex and dev Clerk | `production`, **empty** until the phone app launches |
| Tiles (R2) | `dev/…pmtiles` keys | `tiles.gliapp.co`, at the cutover |
| Email (Resend) | dev's keys and senders on dev Convex | production's own keys, at the cutover |

---

## Convex

**Where the functions live:** `packages/convex/convex/`. **Which deployment:**
`packages/convex/.env.local` → `CONVEX_DEPLOYMENT` (gitignored, per checkout).

### Pushing to dev by hand

From the repo root of the branch you're testing:

```sh
pnpm convex-dev --once
```

- **`convex-test` is not a deploy.** The test suite runs against an in-memory backend. After
  changing anything in `convex/`, push before opening the app or nothing you changed is running.
- **One dev deployment, many branches.** Every worktree pushes to the same `agile-bee-397`. A push
  from branch A deletes indexes and tables only branch B's schema has, so push from the branch you're
  about to test, and expect another session's push, or the next merge's deploy, to undo yours.
- `--once` pushes and exits. Bare `convex dev` stays running and re-pushes on save: useful when
  iterating, wrong when another session shares the deployment.
- Env vars are per deployment, set in the dashboard (**Settings** → **Environment Variables**), where
  a value never lands in a shell's history. `.env.local` values are read by the **CLI**, never by
  running functions.

### Schema changes

Convex validates every existing document against the schema on push, so narrowing a field before
the data is migrated fails the push. The order is always **widen (old ∪ new) → deploy → paged
backfill → narrow**. Indexes on optional fields are not sparse: `undefined` sorts first, so a bare
`lte()` range matches every row lacking the field.

### Production

Only through **Deploy production** (GitHub → **Actions**), approved in the `production`
environment. The run's summary says what it did, and the table at the end of
[`deploy-settings.md`](./deploy-settings.md) says what to do when a step fails.

### The Convex MCP server

`.mcp.json` runs it. Use `runOneoffQuery` / `logs` / `envList` to inspect a deployment instead of
deploying a throwaway query.

---

## Web (`apps/web`)

Vercel builds from GitHub; every PR gets a preview. Which branch serves which address is in the
table at the top.

- Env vars are set **on Vercel** (Settings → Environment Variables), per environment. Only
  `VITE_*`-prefixed vars reach the client; build-time ones (`SENTRY_*`, `FONTAWESOME_NPM_AUTH_TOKEN`
  for the private FontAwesome registry via `vercel.json`'s `installCommand`) are not prefixed.
- The Vite build must not resolve the hoisted root `@clerk/shared` v3: `apps/web` pins v4 locally.
- Before debugging a failed deploy from the CLI, check which account it's on: the CLI on this
  machine has also been logged in to an account whose scope has zero projects. Use
  `pnpm dlx vercel` (never `npx`) with `--scope teagan-atwaters-projects`.
- **The notice's hash window.** The privacy notice's hash is pinned in the server and bundled in the
  web app. Between a backend deploy and its website's, someone who must accept the terms on the old
  bundle is refused (`client_outdated`) and stops on *Time for an update* until a reload; a skater
  who already accepted is never asked. Backend first is still right; keep the window short by not
  pausing between the two.

---

## Mobile (`apps/mobile`)

Distribution is **EAS internal**: no Play Store or App Store listing. EAS project
`@tatwater/skating-app`, id `bc7e5bb9-9b85-4343-b93c-cdd14cbeeb64`. Run every `eas` command from
`apps/mobile` **of the branch you want to ship** (worktrees included: a build from `main` does not
contain an unmerged branch's code, however plausible the build log looks).

### The three build profiles (`eas.json`)

| Profile | What it produces | Needs the laptop? | Use it for |
|---|---|---|---|
| `development` | **expo-dev-client** shell: native code baked in, JS loaded from a Metro server | **Yes**: opens to Expo's "Development servers" launcher until `pnpm start` is running | iterating on JS with hot reload at your desk; the emulator |
| `preview` | **standalone APK**, JS bundled in, internal distribution | No | real-world testing on your own phone; anything you want to test away from the desk |
| `production` | store-ready binary, `autoIncrement` versioning | No | store submission; never yet run, and its EAS environment is empty |

If you install a build and see an Expo UI with Home / Updates / Settings tabs instead of the app,
it's a `development` build with no Metro server, not a broken build. Rebuild with `preview`.
`preview:android` checks the local Firebase file before queuing; `build:view` checks a build's
status (it rejects `--non-interactive`).

```sh
cd apps/mobile
pnpm run preview:android
eas build:view <id> --json
```

Free-tier queue time is ~20 min before a ~20 min compile. The finished build's page has an
**Install** button and QR code; the `applicationArchiveUrl` in `build:view --json` is a direct APK
link that opens on the phone. Same package name (`com.teaganatwater.gli`) across profiles, so a
preview install replaces a dev-client install. Downloaded build logs are **brotli**-encoded: decode
with node's `zlib.brotliDecompressSync`, not gunzip.

### Rebuild vs OTA update

`runtimeVersion: {policy: 'fingerprint'}` hashes the **native layer** (deps, config plugins,
permission strings, `google-services.json`, SDK). That hash is the interlock:

- **JS/asset-only change** → the fingerprint holds → publish an **EAS Update** and every install on
  that channel picks it up on next launch, no rebuild:
  ```sh
  pnpm exec eas update --channel preview --environment preview --message "…"
  ```
  (`--environment` is required with `--non-interactive`.) Channel `preview` → branch `preview`; the
  mapping is in `eas.json`.
- **Any native change** (new module, plugin, permission, SDK bump, adding or removing
  `google-services.json`) → the fingerprint changes → EAS won't offer the update to old builds. A
  fresh `eas build` and reinstall is the only path.

### The fingerprint must agree on both sides

EAS computes the fingerprint locally *and* on the builder and hard-fails at
`CONFIGURE_EXPO_UPDATES`, before compiling anything, if they differ. Two known ways to trip it:

1. **`google-services.json` present on one side only.** It's gitignored; locally it sits at
   `apps/mobile/google-services.json`, on EAS it arrives as the *file* env var `GOOGLE_SERVICES_JSON`.
   For Android preview, use the same file contents in both places. Put the file in the current
   worktree or set `GOOGLE_SERVICES_JSON` in your shell or `apps/mobile/.env.local` to point at an
   existing copy. EAS doesn't download the file secret to the submitting machine.
   `pnpm run preview:android` checks that a local file exists before upload, but only EAS can confirm
   that the contents match. Keep the file out of Git and keep fingerprint validation enabled.
2. **A dependency that hashes differently on the builder** despite matching byte-for-byte
   (`@react-native-masked-view/masked-view`, 2026-08-26). Waived in `apps/mobile/.fingerprintignore`,
   which documents the cost.

Start with the `Configure expo-updates` log. An added `expoConfigExternalFile` from EAS file storage
points to a missing local file; a generated `android` entry with `hash: null` doesn't affect the
fingerprint. If both fingerprints are available, use
`eas fingerprint:compare --build-id <id> --json`. `--clear-cache` won't fix a missing local file.

### Environment variables live in three places, and nothing reconciles them

Cloud builds upload the repo via git, so anything gitignored is absent on the builder, which is why
`.env.local` never reaches a build and **`packages/convex/convex/_generated/` must stay committed**
(the failure looks like `Unable to resolve module @skating/convex/api`, not like a gitignore
problem). When you add a client env var, add it to:

1. `apps/mobile/.env.local` (local Metro / emulator),
2. the `development` EAS environment,
3. the `preview` EAS environment (and `production`, once it exists).

`eas config --profile preview --platform android` shows what a build will actually see;
`PLACEHOLDER_ORG` in the Sentry plugin output means the environment didn't load. Build profiles need
an explicit `environment` field in `eas.json` or EAS loads no variables at all.

### Credentials on Expo's servers (state as of 2026-09-14)

| Credential | Status | Notes |
|---|---|---|
| Android keystore | ✅ on EAS (`Build Credentials Q16AvUyj_E`) | no local copy: losing EAS access means a new signing identity. **Owed:** `eas credentials` → Android → download a backup, and record where it lives |
| FCM V1 service-account key (Android push) | ✅ uploaded 2026-09-14 | Firebase project → Service accounts → key; org policy `iam.managed.disableServiceAccountKeyCreation` had to be overridden at the project level to create it. **Owed:** confirm the policy was re-enforced at the project after the key was made |
| `google-services.json` | ✅ local + `development` + `preview` | see the both-sides rule above |
| APNs push key (iOS push) | ✅ uploaded 2026-09-14 | created manually at developer.apple.com and pasted into `eas credentials`. One key per Apple team, covers every app |
| iOS distribution cert / provisioning | ⬜ | no iOS build exists yet; needs `eas device:create` for ad-hoc installs |
| `EXPO_ACCESS_TOKEN` (Convex env) | ✅ dev deployment | lets `expoPush.ts` authenticate to Expo's push API; label on expo.dev is `convex-dev-push` |
| `CLERK_WEBHOOK_SIGNING_SECRET` (Convex env) | ✅ dev 2026-09-15 | verifies `POST /clerk-webhook`. Per Clerk instance; § 3c of the credentials doc |

`eas credentials` stores an Apple password in the macOS Keychain as an **internet** password, server
`deliver.<apple-id>`; clear a bad one with `security delete-internet-password -s
"deliver.<apple-id>"`, or skip storage with `EXPO_NO_KEYCHAIN=1`.

### Push notifications end to end

Convex `notificationDelivery.deliverBatch` → Expo push API (bearer `EXPO_ACCESS_TOKEN`) → FCM
(Android) / APNs (iOS) → device. The server never talks to Firebase or Apple directly; both
credentials live on EAS. `pushRegistration` on the device only mints a token after the user turns a
push toggle on (never on launch). Until the FCM key was in place, deliveries logged
`InvalidCredentials`: that message is the credential smoke test.

---

## Data and tiles (hand-run)

None of these ship with the apps; each is a directory with its own README and is run on demand. All
of them are **config swaps** at the app layer: both apps read every tile URL from env vars, so
publishing a new archive is "upload, then change the URL in the three env places above".

| Pipeline | Output | Where it lands |
|---|---|---|
| `scripts/basemap` | world z0–6 + regional Protomaps archives + mask | R2 (`upload.sh`) |
| `scripts/etl` | the water-body corpus, sub-areas, depth, access points, enrichment | Convex tables via `importCanonical`; provenance to `merge-manifest.json` |
| bathymetry | contour tiles | R2 `…/bathymetry-<date>.pmtiles` |
| `scripts/imagery` | seasonal satellite/aerial granules | R2 (Fly machines do the render; read the README's "Four ways to get this wrong" first) |

After the cutover these run against production, which alone writes the shared data (D464); dev
gets their output by refresh. A campaign is announced first, and `DEV_DEPLOY_HOLD` is set while it
runs. Corpus loads can cost real Convex I/O: the A06d access-points load did 105 GB and disabled the
deployment. Always pass `marginMeters` to `listedBodiesNearCoord`, and run big loads `--batch=1`
where the README says so.

---

## Refreshing dev from production

After the cutover, production alone writes the shared data, and dev takes production's copy when a
staff member presses **Refresh** in dev's console (D465). The page exists only on dev: the rail
draws it only where the backend says it is dev, the page sends anyone elsewhere to the Overview, and
every refresh function refuses off dev.

**What a press does.** The server records a run, then asks GitHub (with `REFRESH_DISPATCH_TOKEN`,
fine-grained, Actions write only) to start `refresh-dev.yml` on main with the run's id. The
workflow's steps, each in `.github/scripts/refresh.mjs`:

| Step | Key | What it does |
|---|---|---|
| gate | none | off unless `REFRESH_DEV` is `on`; held by `DEV_DEPLOY_HOLD`; main only |
| begin | dev's | picks up the run, only if it is the newest press and still waiting |
| count | dev's | dev's table numbers (`tables`), and each refreshed table's count before (`counts`) |
| read | production's read key, alone | `refresh` reads production's refresh set into a ZIP in the runner's temporary folder |
| clear | dev's | clears the Inbox seed (`seed-inbox seed --clear --apply`), retried up to three times |
| import | dev's | `convex import --replace -y` (never `--replace-all`), then each table's count after, held to the rows the ZIP wrote |
| seed | dev's | files the Inbox seed again, as the person who pressed if they are an active admin on dev |
| rebuild | dev's | `backfill-cells`, `bodyLibrary:backfillAll`, `bodyLibrary:repairDrift`, `waterBodies:sweepAllBodySummaries`, `corpusTaskJobs:repair` |
| finish | dev's | closes the run (succeeded, failed or cancelled) and deletes the ZIP and every file of the run |

The page shows the last run: when, who started it, its result, and each table's count before and
after. The counts are dev's own: a refresh leaves out bodies people drew on production and
production's pass tasks, so those tables can end up with fewer rows than production holds, and
that is expected.

**When it stops half way.** A rerun is always a new press: re-running the GitHub run finds its row
no longer waiting and does nothing.

| Stopped at | Dev is left | The page says | Pressing again |
|---|---|---|---|
| never started (off, held, a dev deploy ahead of it, GitHub down) | unchanged | *GitHub didn't start it* after 15 minutes, with a link to the workflow's runs | starts a new run; the old one is closed |
| begin or count | unchanged | *Stopped while counting dev's tables. Nothing on dev changed.* | a whole refresh |
| read | unchanged; the partial ZIP is deleted | *Stopped while reading production…* | a whole refresh |
| clear | its data unchanged; some or all of the Inbox seed gone | *…some or all of the Inbox's sample work is gone. Another refresh puts it back.* | clears what's left, then the whole refresh |
| import | an import lands whole or not at all; tables with no count after still hold dev's copy; the seed is cleared | *…The Inbox's sample work was cleared first and isn't back…* | a whole refresh |
| seed (the step fails) | production's copy in; the seed partly filed; the rebuilds still run | *Done* in amber: *the Inbox's sample work didn't file whole* | clears and files it again with the rest |
| seed (a moderator pressed) | production's copy in, no seed | *Done*: *wasn't filed again: that needs an admin's refresh* | an admin's press files it |
| rebuild | production's copy in, the seed filed; the map cells or the library may lag | *…some rebuilds didn't finish…* | runs them all again; or run the one that failed by hand (below) |
| the job dies without its last step | as at the step it reached | *It stopped answering while …* after two hours of silence | a whole refresh |

**Reading a step's output.** The public log shows only counts; the rest of a step's output stays on
the runner and is deleted with it. To see what a command says, run it by hand against dev from a
checkout (its `packages/convex/.env.local` names dev):

```sh
pnpm --filter @skating/seed-inbox seed --clear
CONVEX_RUN_AS=<your Clerk user id> pnpm --filter @skating/seed-inbox seed --apply
pnpm --filter @skating/etl backfill-cells
pnpm --filter @skating/convex exec convex run bodyLibrary:backfillAll '{}'
pnpm --filter @skating/convex exec convex run bodyLibrary:repairDrift '{}'
pnpm --filter @skating/convex exec convex run waterBodies:sweepAllBodySummaries '{}'
pnpm --filter @skating/convex exec convex run corpusTaskJobs:repair '{}'
```

The first shows what the clear would remove without removing it; the second files the seed as you
(an admin on dev).

The read and the import are never run by hand against dev as a fix: press **Refresh** instead. The
switches, the read key and the token are set by [`deploy-settings.md`](./deploy-settings.md)
Part 5.

---

## Pre-PR checklist

One PR per phase, sub-workstreams as separate commits (reviews are metered). Before opening:

```sh
/code-review xhigh --fix <base>..<head>
pnpm test && pnpm check-types && pnpm lint
```

Spell out the review's range. Then exercise the change on dev (by hand while `DEPLOY_DEV` is off, or after the merge's deploy) —
CI proves it compiles, not that it works. Check for a pre-created PR before `gh pr create`.

### What CI runs, and in how many pieces

`ci.yml`'s own comments are the reference; this is the map. Every job runs side by side on its own
runner except `coverage · Convex`, which starts when the last Convex shard ends, and `CI` is the one
check that says the run passed (the one a ruleset requires, and the one production's gate reads).

| Job | Runners | What it runs |
|---|---|---|
| `lint · Convex codegen · typecheck` | 1 | `pnpm lint`, the throwaway-backend push, `pnpm check-types` |
| `test · Convex i/4` | 4 | a quarter of `@skating/convex`'s files each, with coverage, as a blob report |
| `coverage · Convex` | 1 | merges the four blobs, checks every file ran once, checks the coverage thresholds |
| `test · web units i/2` | 2 | half of the web `unit` and `unit-node` files each, with coverage |
| `test · web stories i/2` | 2 | half of the story files each, in headless Chromium |
| `test · everything else` | 1 | every other package's tests, `packages/guards` among them |
| `web units in <zone> · i/2` | 6 | the web unit files again in three time zones, half each |

The shards are Vitest's own (`--shard=i/N`): each file lands in exactly one shard, by a hash of its
path, so a new test file needs no list. To change a suite's N, change its matrix and its `/N`
together (and the blob count in `coverage · Convex`); `packages/guards`' `ciWorkflow.test.ts` fails
if they disagree. The Convex coverage thresholds hold over the whole package, never one shard: a
`--shard` run skips them, the merge checks them. The shards' blob reports are kept for 7 days, so
re-running only the failed jobs of a run older than that has no reports to merge: use "Re-run all
jobs" instead.

The Convex suite's floor is one test: the review's density in `geoNearDenseBox.test.ts` takes 6–7
minutes on the runner with coverage, whichever shard draws it, so the run's longest path is that
shard and then `coverage · Convex`. Its partner, a track's 24 lookups, is `geoNearDenseTrack.test.ts`:
they were one file, split so two shards can run them side by side.
`packages/convex/test/slowestFirst.json` starts the slowest files first; refresh it from a CI log's
per-file times when the slowest files change (a stale list costs time, never a file).

---

## The cutover

Production is seeded once from a filtered snapshot of dev, then deployed, then opened (D464,
the B07 plan's §3, which this runbook follows step for step). The founder walks it with a thread.
Every step says **who** does it (*Founder*, *Thread*, or *Both*: the founder acts, the thread
checks), **what** to run or click, **how to check** it, and **if it fails**. No step starts until
the one before it checks out. The GitHub and Vercel screens are in
[`deploy-settings.md`](./deploy-settings.md), linked where they come up; secrets and variables are
named here, never their values.

Commands run from the repository root of an up-to-date main, in a checkout whose
`packages/convex/.env.local` names dev. The snapshots hold people's data, so they live in one folder
outside the repository, on the founder's machine and in no shared or synced folder; the commands
refuse an output inside the repository, and `*.zip` is ignored repo-wide besides. Make it first and
name it by its full path (a relative path would resolve from wherever a command runs):

```sh
mkdir -m 700 ~/gli-cutover
export CUTOVER=~/gli-cutover
```

Step 3.4 deletes the folder and confirms it is gone.

**The ordering rules, in one place** (each is a step below):

1. The cutter image is rebuilt from main and pushed to both Fly apps **before** dev is pointed at
   its own app (steps 1.3 and 4.1).
2. Dev's switch is unset **in the same step** that sets dev's own `R2_BUCKET` and `FLY_APP`
   (step 4.1).
3. Dev's two imagery leases clear **before** production's first deploy (step 4.2).
4. Production's `CONVEX_CLOUD_URL` is its own host, never a custom domain (step 1.5).
5. Production's PostHog project id, its persons key, and the website's token all come from
   **production's own** PostHog project (steps 1.4 and 4.3).
6. The snapshot is taken **before** the census, which reads it (steps 2.5 and 2.6), and the seed is
   imported **before** the first deploy (step 3.2); the snapshots are deleted once verified
   (step 3.4).
7. Dev's address is moved to Preview **before** Vercel's production branch changes, and both before
   Vercel's Production variables become production's (step 4.3).
8. The notice's hash window: the website follows its backend in the same run, without a pause
   (step 4.4).

### Step 1 — Before the day

**1.1 The founder's accounts.** *Founder.*
- **Do:** `gliapp.co` on Cloudflare and the tiles' custom domain, the bucket's allowed origins
  including `skate.report` and dev's address; the production Clerk instance on `skate.report` (email
  code only; no required password, username or name; the legal checkbox off; the `convex` JWT
  template; a multi-month session; its own OAuth credentials; the new sign-up protection); a Google
  Cloud project holding only `skate.report` addresses with its own Photos client; production's own
  read-only Cloudflare analytics token; the favicon and share image.
- **Check:** the thread reads the Clerk instance's settings with him, line by line against this list.
- **If it fails:** nothing downstream starts; each is a setting, changed in place.

**1.2 The GitHub and Vercel settings that don't switch anything on.** *Founder.*
- **Do:** [`deploy-settings.md`](./deploy-settings.md) Part 1 (the repository), and step 4.1 (the
  `production` environment with its key). Leave `DEPLOY_PRODUCTION` off.
- **Check:** each step's own check there.
- **If it fails:** the checklist's step says how.

**1.3 Dev's own bucket and Fly app, and the cutter image first.** *Founder, the thread beside him.*
- **Do:** make dev's R2 bucket and Fly app, **not yet set on dev's deployment** (dev keeps writing
  production's until step 4.1). Then rebuild the cutter image from main (it carries the bucket
  check, `scripts/imagery/cut-log.sh`) and push it to each app's registry, production's
  `skating-imagery` and dev's own, pinning each deployment's `FLY_IMAGE` to its own app's image.
  Stage dev's app: `fly secrets import --app <dev's app> --stage` with `R2_ACCESS_KEY_ID` and
  `R2_SECRET_ACCESS_KEY` from an R2 token scoped to dev's bucket alone, `R2_ENDPOINT`, and
  `R2_BUCKET=<dev's bucket>`. Make `FLY_API_TOKEN` for dev as a deploy token scoped to dev's app
  alone; keep it for step 4.1.
- **Check:** `fly secrets list --app <each app>` lists `R2_BUCKET` (names only). The image tag each
  app runs is the one just built.
- **If it fails:** an older image defaults `R2_BUCKET` and ignores `CUT_EXPECTED_BUCKET`, so nothing
  moves on to step 4.1 until both apps hold the new image. If the first cut on the new image
  refuses, its log names the variable; values can't be read back from Fly, so set it again.

**1.4 Every variable on production, by name.** *Founder; the thread runs the preflight.*
- **Do:** every name in `05` § 2a on production, `DEPLOYMENT_TIER=production` among them, never
  `DEV_WRITES_SHARED_DATA`, never `REFRESH_DISPATCH_TOKEN`. PostHog: `POSTHOG_PROJECT_ID` and
  `POSTHOG_PERSONS_KEY` from production's own project.
- **Check:**
  ```sh
  pnpm --filter @skating/deployment-data preflight -- --tier production --deployment diligent-guanaco-965
  ```
  It prints which deployment answered, then every list; *required* has nothing unset. Values are
  never read.
- **If it fails:** it names each missing or forbidden variable; set or unset it and run it again.

**1.5 Production's own host.** *Thread.*
- **Do:** confirm production has no custom domain set as its canonical address.
- **Check:** the Convex dashboard's production **Settings** → **URL & Deploy Key** shows
  `https://diligent-guanaco-965.convex.cloud`.
- **If it fails:** remove the custom domain as canonical before step 4: the names guard allows
  production's bucket and app only on production's or dev's own host, so production would refuse
  its own.

### Step 2 — On dev, before the snapshot (announced: a deploy and writes on dev)

**2.1 Quiesce.** *Both.*
- **Do:** no campaign (set `DEV_DEPLOY_HOLD`, [`deploy-settings.md`](./deploy-settings.md) 2.4, so
  no merge deploys dev from here to step 4); imagery paused.
- **Check**, on dev's dashboard or by the thread's read-only queries: no running `importRuns` row; no
  open `imageryAttempts`; `imageryIngestSeasons.emailQueue` empty; `bodyLibraryQueue` and
  `bodyGeoMarkQueue` drained; no `waterBodies.unmergeActionId`; no `corpusTaskJobRuns` row
  mid-phase; no live geo-mark lease; no `groupMail` row `pending`; `auditLinks:backfillActors` has
  run (if unsure, run it: `pnpm --filter @skating/convex exec convex run auditLinks:backfillActors
  '{}'`; it pages itself).
- **If it fails:** wait for what's running to finish, or stop it from Machinery, and check again.

**2.2 The clean-up.** *Founder.*
- **Do:** delete dev's orphan tables `bodyGeoIndexState` and `follows`, and the dead components
  `geospatial` and `adminAreasGeo`. Not `cronDayCounts` or `geometryWalks`: both are live.
- **Check:** the dashboard lists neither table nor either component.
- **If it fails:** the snapshot step refuses `_components/` anyway; nothing goes on until they're
  gone.

**2.3 Clear the Inbox seed.** *Thread.*
- **Do:** `pnpm --filter @skating/seed-inbox seed --clear`, read what it would remove, then
  `pnpm --filter @skating/seed-inbox seed --clear --apply`.
- **Check:** no seed profile is left, and no corpus-target audit row is `via: seed-inbox`.
- **If it fails:** run the clear again; it removes what's left.

**2.4 Experiments out.** *Founder, the thread listing.*
- **Do:** delete test invoices and rates, test `seasonFieldDates`, imagery resets and pass overrides,
  and names that say "Test"; leave the newest `seasonWatchSettings` version as the one that governs.
- **Check:** the thread's list comes back empty.
- **If it fails:** a stray row carries to production; delete it there after step 3, by hand.

**2.5 The snapshot.** *Founder.*
- **Do:** `pnpm --filter @skating/convex exec convex export --path "$CUTOVER/dev.zip"` (read-only;
  **without** `--include-file-storage`).
- **Check:** `ls -l "$CUTOVER"` shows `dev.zip`, not empty.
- **If it fails:** take it again; the filter stops on `_storage/` and `_components/`, so a snapshot
  holding either is refused at step 2.6, never seeded.

**2.6 The census, over the snapshot.** *Thread, the founder deciding.*
- **Do:**
  ```sh
  pnpm --filter @skating/deployment-data census -- --snapshot "$CUTOVER/dev.zip" --founder <id> --repoint <id,id>
  ```
- **Check:** exit 0. Every profile reference is the founder's or one he re-points.
- **If it fails** (exit 2): it lists every unknown id and every field naming a row that won't
  cross, in one message. The founder decides each; a fix on dev means steps 2.5 and 2.6 again, with
  the old `dev.zip` deleted first (`rm "$CUTOVER/dev.zip"`; nothing overwrites a file).

**2.7 The Inbox seed back on dev.** *Thread.*
- **Do:** `CONVEX_RUN_AS=<an admin's Clerk user id> pnpm --filter @skating/seed-inbox seed --apply`.
- **Check:** its last line reads `failed 0`.
- **If it fails:** run it again; it files only what's missing.

### Step 3 — The seed (before the first deploy)

**3.1 Build the seed.** *Thread.*
- **Do:**
  ```sh
  pnpm --filter @skating/deployment-data seed -- --snapshot "$CUTOVER/dev.zip" \
    --out "$CUTOVER/seed.zip" --founder <id> --repoint <id,id> --target-empty
  ```
  with `--founder-clerk <subject>` once production's Clerk subject is known.
- **Check:** exit 0; it prints counts only.
- **If it fails:** it stops on what the census reports, every finding in one message; back to 2.6.

**3.2 Import it into the empty production.** *Founder.*
- **Do:** `pnpm --filter @skating/convex exec convex import --prod "$CUTOVER/seed.zip"`.
- **Check:** it reports the documents added; production has no functions yet, so no cron runs.
- **If it fails:** production is empty or holds the whole import, never part (an import lands whole
  or not at all). The fallback, if the edited ZIP is ever refused, is the plan's §3.3 step 4.

**3.3 Verify, before the first deploy.** *Thread.*
- **Do:**
  ```sh
  pnpm --filter @skating/convex exec convex export --prod --path "$CUTOVER/prod.zip"
  pnpm --filter @skating/deployment-data verify -- --expected "$CUTOVER/seed.zip" --actual "$CUTOVER/prod.zip"
  ```
- **Check:** exit 0: every table's rows, ids, creation times, content and number match, so every
  table the seed left empty is empty.
- **If it fails** (exit 1): it names each difference. Nothing has deployed: clear production's
  tables and import again, or stop and decide with the thread.

**3.4 Delete the snapshots.** *Founder, the thread checking.*
- **Do:** `rm -rf "$CUTOVER"`. Not to the Trash: the files go for good.
- **Check:** `ls "$CUTOVER"` answers *No such file or directory*, and
  `find ~ -name dev.zip -o -name seed.zip -o -name prod.zip` finds nothing (a copy made by hand
  would show here).
- **If it fails:** delete each path `find` lists, and check again. A backup tool that copied the
  folder (Time Machine, a synced folder) holds them too: delete them there.

### Step 4 — The first deploy, and the one-offs after it

**4.1 Dev hands over the shared data, in one step.** *Founder.*
- **Do:** on dev's deployment, together: set `R2_BUCKET` and `FLY_APP` to dev's own and
  `FLY_API_TOKEN` to dev's app's token (step 1.3), and **unset `DEV_WRITES_SHARED_DATA`**. No deploy
  is needed.
- **Check:** `pnpm --filter @skating/deployment-data preflight -- --tier dev --deployment agile-bee-397`
  passes and now requires both names. On dev's Health, the production-only crons read *not run
  here* from their next tick.
- **If it fails:** set or unset what it names. Until the switch is gone, dev still writes
  production's data; until both names are set, dev's imagery is off by name, never production's.

**4.2 Wait for dev's imagery leases.** *Thread.*
- **Do:** wait. A pump run or index build already going keeps the settings it started with, for as
  long as an action lives (30 minutes measured).
- **Check:** on dev's dashboard, table `imageryPump`: both rows, `pump` and `index`, show
  `runningUntil` in the past; Machinery › Imagery shows no pump or index run going.
- **If it fails:** wait longer and check again. Never step 4.3 before this checks out.

**4.3 Vercel: the branches, then production's variables.** *Founder.*
- **Do:** [`deploy-settings.md`](./deploy-settings.md) step 4.3: dev's address to Preview on its
  branch **before** the production branch becomes `production` (the branch doesn't exist yet, so
  nothing builds). Then **Settings** → **Environment Variables**, the **Production** environment:
  production's Convex and Clerk values, its tile URLs, and `VITE_POSTHOG_KEY` from **production's
  own** PostHog project, the project whose id is production's `POSTHOG_PROJECT_ID`.
- **Check:** dev's address still loads dev, from a Preview build that holds dev's values; no
  production deployment has built yet.
- **If it fails:** move dev's address back first. A Production variable left at dev's value would
  point `skate.report` at dev; a PostHog token from another project would keep a deleted account's
  analytics where the deletion never asks.

**4.4 The first production deploy.** *Founder approves.*
- **Do:** [`deploy-settings.md`](./deploy-settings.md) steps 4.2 and 4.4: switch production on,
  start **Deploy production**, approve it. The website follows its backend in the same run, which
  keeps the notice's hash window short.
- **Check:** the summary reads *Backend deployed*, then *Created the `production` branch*; Vercel
  builds it; `skate.report` loads, and the thread reads its network tab: Convex is
  `diligent-guanaco-965`, Clerk is the production instance, PostHog's token is production's.
- **If it fails:** the checklist's table, *When something goes wrong*.

**4.5 The rebuilds.** *Thread, with the founder's word for each.*
- **Do**, against production, in this order: `pnpm --filter @skating/etl backfill-cells --prod`
  (about 10 minutes); then each with `pnpm --filter @skating/convex exec convex run --prod <name>
  '{}'`: `bodyLibrary:backfillAll` (about 27 minutes) and
  `bodyLibrary:repairDrift`; `waterBodies:sweepAllBodySummaries`; `corpusTaskJobs:repair`; the
  People backfills (`peopleJobs:backfillRows`, `backfillFlagSubjects`, `backfillUndoChains`,
  `backfillVerdicts`, `backfillWithdrawals`); `profiles:backfillContributionCounts` and
  `reputation:backfillReputation` for the founder's row. Not `bodyGeo:backfillMapRows`.
- **Check:** each returns; People stops reading *pending*; the Bodies library's count settles.
- **If it fails:** each is safe to run again.

**4.6 The one-offs.** *Thread.*
- **Do:** `erasureHolds:backfill` until its run row reads `done`; `ledger:seedRates` only if no rates
  carried; `inboxItems:backfill` only if a carried body is pending review. Confirm the ledger grant
  carried on the founder's row. **Never** `ledgerMeters:backfillFly`.
- **Check:** Privacy's *Held back* stops reading *Not counted yet*.
- **If it fails:** run it again.

### Step 5 — People and services, and last

**5.1 People.** *Both.*
- **Do:** the founder signs in on production; his row is re-pointed before he accepts the terms; he
  reaches the console. Matt signs up and is made admin.
- **Check:** the console's People lists both, the founder holding his carried history.
- **If it fails:** the thread re-points the row by hand (the plan's §2.4) before any acceptance.

**5.2 Sign-in codes on production.** *Both.* B08 §15 on the production instance: the settings; the
`email.created` subscription with Clerk's delivery still on; each code email arriving twice, ours a
`sentEmails` row `accepted`; then Clerk's delivery off one template at a time.
- **If it fails:** Clerk's delivery stays on; nobody is locked out.

**5.3 Resend.** *Founder.* Production's keys and senders; the Clerk and Resend webhooks pointed at
production; `SUPPORT_INBOUND_EMAIL` and the inbound webhook for `skate.report`; then
`GROUP_MEMBER_EMAIL` and the `post.skate.report` webhook moved from dev, and unset on dev.
- **Check:** a test mail to support becomes a ticket on production, not dev.
- **If it fails:** point the webhook back; nothing is lost while it's on dev.

**5.4 Tiles, Sentry, PostHog, Google.** *Founder.* Tiles on `tiles.gliapp.co`; Sentry and PostHog
tagged by environment and release; Google's verification submitted
(`docs/google-oauth-verification.md`).

**5.5 The last check before the doors open.** *Thread.*
- **Do:** `pnpm --filter @skating/deployment-data preflight -- --tier production --deployment
  diligent-guanaco-965 --launch`.
- **Check:** exit 0.
- **If it fails:** it names what's still owed by launch.

**5.6 Dev's refresh, and the hold lifted.** *Founder.*
- **Do:** delete `DEV_DEPLOY_HOLD` and run **Deploy dev** by hand
  ([`deploy-settings.md`](./deploy-settings.md) 2.4); then Part 5 there (the read key, the token,
  `REFRESH_DEV`), and press **Refresh** on dev.
- **Check:** the page shows the run done, each table counted before and after.
- **If it fails:** the table in *Refreshing dev from production* above.

After the cutover, one small PR removes `DEV_WRITES_SHARED_DATA` from the code (the plan's §14).
