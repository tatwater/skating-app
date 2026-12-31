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
- **Forward only, against what the backend runs.** Each deploy records its commit in the code it
  pushes, and `deployment.current` answers it. The gate, and the backend step again just before it
  pushes, refuse a commit behind that one or off its line; when the backend answers without one
  (pushed by hand, or an error of its own), they measure against the website's branch instead and
  say so. A backend that can't be reached at all (no answer in time, a network error, a 5xx) is
  refused while that branch exists, since the branch can lag behind the backend: try again with a
  new run. With no branch yet, the first deploy goes through. The backend has no rollback. The
  `production` and `dev` branches move forward or not at all.
- **No stale gate deploys.** The gate's answer goes with the attempt it was given in. **Re-run all
  jobs** runs the gate again, so its backend may deploy; **Re-run failed jobs** on a failed backend
  keeps an earlier attempt's gate, and the backend refuses it. (**Re-run failed jobs** after a
  failed branch move is fine: the backend job isn't repeated.)
- **An emergency goes forward too.** Revert the bad change on main by a pull request, wait for its
  CI, and deploy that new commit. A revert of a schema change can fail in its turn: rows written
  under the new schema may not fit the old one, and Convex refuses a push whose schema its data
  doesn't match, so revert to a schema that still accepts them. The website alone can be rolled
  back in Vercel (Deployments → Instant Rollback) without touching the backend; Vercel then holds
  new production builds back from the domain until one is promoted, which it says on the page. A
  `convex deploy` by hand is never the answer: it skips CI, the approval and the commit record.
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
  already waiting, which is then canceled. If a dev deploy shows as canceled that way, start
  **Deploy dev** again by hand; a refresh shows *GitHub didn't start it* on its page, and is pressed
  again.
- **A campaign holds its deployment.** While `DEV_DEPLOY_HOLD` is set (a campaign on dev, or the
  cutover), dev's deploys and its refresh end green without touching dev; while
  `PRODUCTION_DEPLOY_HOLD` is set (a campaign against production, after the cutover), so does
  **Deploy production**. A run already waiting or under way when a hold is set is stopped by hand:
  one waiting for approval is rejected, a queued one canceled, and one whose backend step has
  started is let finish (`docs/deploy-settings.md` 2.4). The backend step also reads the hold again
  just before it pushes and, when it sees it, refuses (red, the website unmoved); GitHub doesn't
  document whether a hold set while a run waited reaches that step, so it's the second line. The summary names the
  variable, not its text, but GitHub prints the text in the step's log, which is public: keep it
  plain.

CI (`.github/workflows/ci.yml`) lints, type-checks, tests, and pushes the Convex functions to a
*throwaway local backend* to prove they compile and that `convex/_generated` is current. That is a
check, not a deploy.

---

## Environments

Until the cutover (below), **only the dev tier has ever been brought up.**

| Layer | Dev | Prod |
|---|---|---|
| Convex | `agile-bee-397` (`teagan-atwater:skating-app:dev`) | `diligent-guanaco-965`, **uninitialized** until the seed |
| Clerk | dev instance `polite-lemming-64` (`pk_test_…`; an emailed code, Google, Apple, a phone code, and passkeys once on: D475; no password) | production instance on `skate.report`, made at the cutover |
| Vercel | `skating-app-eight.vercel.app` (main, or the `dev` branch) and a preview per PR | `skate.report`, from the `production` branch |
| EAS environments | `development`, `preview`, both on dev Convex and dev Clerk | `production`, **empty** until the phone app launches |
| Tiles and imagery (R2) | each bucket's `r2.dev` address (`dev/…` keys) | `tiles.gliapp.co` (`skating-basemap`) and `imagery.gliapp.co` (`skating-imagery`), answering since 2026-12-19, built into the website at the cutover |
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

**Owed after a merge: the name's two parts** (D476). Once the merge that adds
`profileNameBackfill` has reached dev (the newest *Deploy dev* run says *Deploying*; while it says
*Off*, after pushing that main by hand), run its backfill once, from the repository's folder. One
call pages itself to the end and logs one line of totals, numbers only; a second writes nothing:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function profileNameBackfill:backfill
```

Then the check, once the log line is in: it reads every page of profiles, each its own bounded
query, and counts the living ones still without a given name. The run is finished when it answers
`unfinished: 0`; `tooLarge` and `nameless` count apart the rows no backfill can finish (a row too
close to the document limit, a row with no name to cut one from), and either above 0 goes to the
founder:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function profileNameBackfill:countUnfinished
```

On production both are part of the cutover's step 4.5. If production was already past step 4.5
when the merge landed, run them there once a *Deploy production* run has carried them, with the
same commands and `--tier production --deployment diligent-guanaco-965`.

### Hazards drawn without what was folded into them

Until B03 §8.22 a hazard that had others folded into it could be folded into an earlier one, and the others dropped out
of its outline (D566). **Owed once on dev and once on production** after the merge that fixes it. One call works through
them all, one folded mark at a time, and logs one line, `hazards.redrawFolded: finished, N drawn again, M too
big to`. The second number should be 0: a hazard counted there keeps the outline it had (D567), so look at it in the
console's merges. A second run changes nothing:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function hazards:redrawFolded
```

On production, the same with `--tier production --deployment diligent-guanaco-965`, once a *Deploy production* run has
carried the merge.

### Drive-time zones that are missing

A person's 30 and 60 minute zones come from OpenRouteService (D514). One that fails is tried again on its
own: twice within about an hour, then daily, up to 200 people a day. Run this after an outage there, or
after a fix to how we ask, to work out everyone's at once rather than wait. **Owed once on dev and once on production** after the merge
that moved us to the service's new address: everyone who set a home between 2026-11-24 and that merge has no
zones, and nothing recorded it.

First, how many. It asks the service nothing, and answers `scanned` and `missing`:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function isochrones:countMissing
```

Then the run. One call pages itself to the end, one person every 6 seconds, and logs one line of totals,
numbers only:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function isochrones:recomputeMissing
```

Once that line is in the logs, the count again: `missing: 0`, or those the line says failed or were left. On
production, the same commands with `--tier production --deployment diligent-guanaco-965`, once a *Deploy
production* run has carried the merge.

- **Never two at once**, and dev and production on different days: they share one key and one daily quota,
  and each counts only its own requests.
- **It can stop early**, and the line says why. Everyone it didn't get to is left to the daily retry, so
  running it again is only quicker. `dayLine`: today's requests on that deployment, by anyone,
  reached what a run may use (300, or up to 350 once the daily retry has had its 50); the rest of the 450 is
  for people changing their home. Tomorrow has room again. `quotaSpent`: the service answered 403 within the
  last three hours. Run it again later. `failing`: ten in a row failed, so look at the *Health* page and the
  logs first. The numbers are `ISOCHRONES`, in `packages/core/src/rateLimits.ts`.
- **Running it again is safe.** It starts from the top and asks only for those still missing.

### Changing a person's name (on their request)

A name is never changed in the app (D476). A person writes to support@skate.report (a marriage, a
transition, a mistake at onboarding), and whoever holds the deployment (the founder, today) changes
it with `profileNameChange:changeName`, from the repository's folder. A moderator can't run it
until the console has an action for it. It takes the person's username, the two parts as the
person gave them, and the username of the staffer who took the request, who is the audit row's
actor. That staffer must hold `people.name` and be active: the check catches a mistyped or wrong
username, and isn't a permission, since only the deployment's holder can run this at all. A
staffer's own name may be changed this way.

The name is held to onboarding's rule; the People row and the search follow in the same
transaction; the audit row (*Changed a name*) names neither name. Then Clerk's first and last name
are set to the two parts, so a deletion canceled later doesn't bring the old name back at
onboarding. It refuses an account that is leaving or gone, and a staffer who can't.

Fill in the four lines between the double quotes first (a `"`, `\`, `$` or backtick in a name
goes in with a `\` before it; an apostrophe needs nothing). Left empty, it stops before it runs.

```sh
THEIR_USERNAME=""
GIVEN_NAME=""
FAMILY_NAME=""
STAFF_USERNAME=""
: "${THEIR_USERNAME:?set THEIR_USERNAME first}" "${GIVEN_NAME:?set GIVEN_NAME first}" "${FAMILY_NAME:?set FAMILY_NAME first}" "${STAFF_USERNAME:?set STAFF_USERNAME first}" && pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function profileNameChange:changeName --args "$(node -e 'const [username, givenName, familyName, staff] = process.argv.slice(1); console.log(JSON.stringify({ username, givenName, familyName, staff }))' "$THEIR_USERNAME" "$GIVEN_NAME" "$FAMILY_NAME" "$STAFF_USERNAME")"
```

Before the cutover, and on dev, the same with `--tier dev --deployment agile-bee-397`. It answers
`changed: true`, or `changed: false` when the name already was that, and what Clerk did:

- `clerk: "updated"`: done. Reply to the person.
- `clerk: "failed"` with Clerk's status: the profile changed and Clerk didn't. Run the block again
  (it writes nothing to the profile a second time and asks Clerk again), or set the first and last
  name on the person's user in Clerk's dashboard by hand.
- `clerk: "skipped"`: `why: "seed"` is one of the dev seed's fake people, who has no Clerk user;
  `why: "no_key"` is a deployment without `CLERK_SECRET_KEY`, so set the name in Clerk's dashboard
  by hand.

Their consent records keep the name they accepted under, as every record keeps what was attested;
an export bundle already built keeps the old name until it expires.

### Production

Only through **Deploy production** (GitHub → **Actions**), approved in the `convex-production`
environment. The run's summary says what it did, and the table at the end of
[`deploy-settings.md`](./deploy-settings.md) says what to do when a step fails.

### The Convex MCP server

`.mcp.json` runs it. Use `runOneoffQuery` / `logs` / `envList` to inspect a deployment instead of
deploying a throwaway query.

### Reading the group emails

The emails Gli receives from the skating groups are archived in Convex (`groupMail`), and one command
reads them, from production or dev. It only reads, and prints counts only:

```sh
pnpm --filter @skating/deployment-data read-group-mail -- --tier production --deployment diligent-guanaco-965 --since 2026-07-01 --out ~/Desktop/group-mail.jsonl
```

The file holds people's private mail: it can't be written inside the repository; delete it when you're
done. What each line holds is in
[`scripts/deployment-data/README.md`](../scripts/deployment-data/README.md). Never read the mail
through Resend instead: the key that can has full account access and stays on Convex.

**Owed once, after the deploy that carries them** (2026-12-22). First, how Resend shapes a group
message's headers, asked about the newest one stored. It prints each header's name and the type of
its value, never a value, and writes nothing. `readsListId` should be `true`; if it isn't, the list
shows where `List-Id` went (or that it never came):

```sh
pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function groupMail:headerShapes
```

To ask about another message, add `--args '{"emailId": "<its Resend id>"}'` (from the `groupMail`
table on the dashboard).

Then the messages stored before `Sender` was read, filed under the group their headers name. The
first command is a dry run, which is what it does unless told otherwise: `matched` is how many had no
group, `moved` how many were under another group (a post to two groups, filed twice under one):

```sh
pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function groupMail:refile
```

If the counts look right, do it. It answers the same counts; run once more, both are 0:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function groupMail:refile --args '{"dryRun": false}'
```

On dev, the same commands with `--tier dev --deployment agile-bee-397`.

---

## Web (`apps/web`)

Vercel builds from GitHub; every PR gets a preview. Which branch serves which address is in the
table at the top.

- Env vars are set **on Vercel** (Settings → Environment Variables), per environment. Only
  `VITE_*`-prefixed vars reach the client; build-time ones (`SENTRY_*`, `FONTAWESOME_NPM_AUTH_TOKEN`
  for the private FontAwesome registry via `vercel.json`'s `installCommand`) are not prefixed.
- The install holds one `@clerk/shared`, v4 (4.54.0 since B07-7), which the web app and the phone
  app's Clerk share; `apps/web` declares it itself. The Vite build must never resolve a second
  copy of another major beside it (`pnpm why @clerk/shared` lists every copy).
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
gets their output by refresh. A campaign is announced first, and the hold of the deployment it
loads is set while it runs: `PRODUCTION_DEPLOY_HOLD` after the cutover, `DEV_DEPLOY_HOLD` before. Corpus loads can cost real Convex I/O: the A06d access-points load did 105 GB and disabled the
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
| count | dev's | first asks dev whether a snapshot import is running there (`imports`, the list `convex import` itself checks) and stops, starting nothing, unless dev answers none; then dev's table numbers (`tables`), and each refreshed table's count before (`counts`) |
| read | production's read key, alone | `refresh` reads production's refresh set (never a full export) into a ZIP in the runner's temporary folder, with `--staff` from the `convex-dev` environment's secret `REFRESH_STAFF_IDS` (`none` when unset), each id masked in the log and blanked from every line shown before the read starts (GitHub masks a secret only as stored, and pnpm repeats the arguments); the run's summary carries the report's closing counts (people's drawings left on production, library and Corpus queue counts adjusted, and each field whose rows were dropped or cleaned for naming a dropped row), names and numbers only |
| clear | dev's | clears the Inbox seed (`seed-inbox seed --clear --apply`), retried up to three times |
| import | dev's | asks again that no import is running, then `convex import --replace -y` (never `--replace-all`; every refreshed table is in the ZIP, and one with no rows is emptied; `-y` would start a second import beside a running one, hence the asking); a failed import is read by the seed tools' own rule (below); then what the ZIP wrote and each table's count after, both recorded and read by dev: a move in a table dev's own jobs write (`lib/devJobTables`, by the cron marks) is theirs; any other difference, or rows left in a table the copy emptied, is named and the run goes on, to close as finished but needing a look; it stops only when a table the copy filled is empty and no job of dev's writes it |
| seed | dev's | files the Inbox seed again, as the person who pressed if they are an active admin on dev (it says *failed* before it starts, so an early stop never reads as filed) |
| rebuild | dev's | `backfill-cells`, `bodyLibrary:backfillAll`, `bodyLibrary:repairDrift`, `waterBodies:sweepAllBodySummaries`, `corpusTaskJobs:repair` |
| finish | dev's | on every ending once begin ran: closes the run if it is running (succeeded only on begin's word; failed; or canceled, GitHub's word for a cancel and perhaps a timeout), and deletes the ZIP and every file of the run |

The page shows the last run: when, who started it, its result, and each table's count before, what
production's copy wrote (*Copied*), and after. The counts are dev's own: a refresh leaves out bodies
people drew on production (but those of staff named in `REFRESH_STAFF_IDS`) and production's pass
tasks, so those tables can end up with fewer rows than production holds, and that is expected. A
table whose *After* differs from *Copied* is marked one of two ways. In a table dev's own jobs write
(a queue draining, a cache expiring), it is theirs, said under the table, and the run still reads
*Done*. Anywhere else, or where rows are left in a table the copy emptied, nothing explains it: the
run reads *Finished, but it needs a look*, in amber, naming the tables. Dev holds production's copy
either way; look at what wrote to each named table before trusting its counts.

**Checking a refresh by hand** compares the refresh ZIP with a fresh dev export, never a full
export of production. *Waiting on B07-1b:* its package command for this lands there; this section
takes it when it does. **Look, at the first real run:** whether a job stopped by its 90-minute limit
reports `job.status` as `cancelled` or `failure`; the page's words (*Canceled or out of time*,
*Stopped*) are true either way, and the run's own page on GitHub says which.

**When it stops half way.** A rerun is always a new press: re-running the GitHub run finds its row
no longer waiting and does nothing.

| Stopped at | Dev is left | The page says | Pressing again |
|---|---|---|---|
| never started (off, held, a dev deploy ahead of it, GitHub down) | unchanged | *GitHub didn't start it* after 15 minutes, with a link to the workflow's runs | starts a new run; the old one is closed |
| begin or count | unchanged (a press older than 15 minutes is refused at begin, so this stays true); a count stops here, too, while an import is still running on dev or it can't tell | *Stopped while counting dev's tables. Nothing on dev changed. A refresh stops here while an import is still running on dev…* | a whole refresh, once dev's dashboard shows no import in progress |
| read | unchanged; the partial ZIP is deleted | *Stopped while reading production…* | a whole refresh |
| clear | its data unchanged; some or all of the Inbox seed gone | *…some or all of the Inbox's sample work is gone. Another refresh puts it back.* | clears what's left, then the whole refresh |
| import | an import that ended landed whole or not at all, but one that failed any other way, or was canceled or out of time, may still be running and change dev's tables when it ends (below); the seed is cleared and the rebuilds didn't run (a stop here is a failed import, an import already running, a failed count, or a filled table left empty) | *…one stopped here may still be running on dev…The Inbox's sample work was cleared first and isn't back, and the rebuilds didn't run…* | a whole refresh, once dev's dashboard shows no import in progress; a press sooner stops at count and changes nothing |
| seed (the step fails) | production's copy in; the seed partly filed; the rebuilds still run | *Done* in amber: *the Inbox's sample work didn't file whole* | clears and files it again with the rest |
| seed (a moderator pressed) | production's copy in, no seed | *Done*: *wasn't filed again: that needs an admin's refresh* | an admin's press files it |
| finished, needing a look | production's copy in, the seed and rebuilds run; a table changed after the import in a way dev's jobs don't explain | *Finished, but it needs a look:* and the tables | not by itself: find what wrote to them first (a person on dev, a script, a job missing from `lib/devJobTables`) |
| rebuild | production's copy in, the seed filed; the map cells or the library may lag | *…some rebuilds didn't finish…* | runs them all again; or run the one that failed by hand (below) |
| canceled, or out of time | as at the step it reached (while importing, the import may still be running) | *Canceled or out of time while …* | a whole refresh |
| the job dies without its last step | as at the step it reached | *It stopped answering while …* after two hours of silence | a whole refresh |

**An import that may still be running.** `convex import` can stop waiting while the import goes on
on Convex: it says so, or it fails in words that don't say, or the job is canceled or runs out of
time mid-import. The import step reads a failed import by the rule the seed tools use
(`scripts/deployment-data/src/importOutcome.ts`): only an import known to have ended is said to have
left dev's refreshed tables as they were. Any other ending says the import may still be running, to
wait for it on dev's dashboard (**Data** lists snapshot imports and their state), and not to press
**Refresh** until it has finished. The page can't tell which ending it was, so its words for a stop
while importing say the import may still be running. A press made sooner is harmless: the count
step asks dev for a running import before anything else (`imports`, reading the list `convex import`
itself checks, with dev's key) and stops there, nothing started, while one is listed or the list
can't be read; the import step asks again right before it imports. What it can't see: an import
started by hand on dev in the seconds between that last check and the import (the CLI's `-y` would
then start a second one), and any import Convex itself leaves out of that list.

**Reading a step's output.** The public log shows only counts; the rest of a step's output stays on
the runner and is deleted with it. To see what a command says, run it by hand against dev from a
checkout (its `packages/convex/.env.local` names dev). Set `CLERK_USER_ID` on the block's first
line to your Clerk user id first; left empty, the second command stops before it runs:

```sh
CLERK_USER_ID=
pnpm --filter @skating/seed-inbox seed --clear
CONVEX_RUN_AS="${CLERK_USER_ID:?set CLERK_USER_ID first}" pnpm --filter @skating/seed-inbox seed --apply
pnpm --filter @skating/etl backfill-cells
pnpm --silent --filter @skating/run-log call bodyLibrary:backfillAll '{}'
pnpm --silent --filter @skating/run-log call bodyLibrary:repairDrift '{}'
pnpm --silent --filter @skating/run-log call waterBodies:sweepAllBodySummaries '{}'
pnpm --silent --filter @skating/run-log call corpusTaskJobs:repair '{}'
```

The first shows what the clear would remove without removing it; the second files the seed as you
(an admin on dev). Each command asks the deployment it reaches what it is before anything else and
refuses one that doesn't answer dev (`run-log`'s README, *The target*), so a stray key or a
production `.env.local` stops it before a call.

The read and the import are never run by hand against dev as a fix: press **Refresh** instead. The
switches, the read key and the token are set by [`deploy-settings.md`](./deploy-settings.md)
Part 5.

---

## Switching Garmin on

The Garmin connection ships dark: with its three variables unset, Garmin reads as not available
everywhere. Switching it on is the founder's, on **production only**. Dev never gets the variables:
Gli has one app at Garmin and its sign-in returns to `skate.report`, so dev tests with
`deliveries:deliverFromGpx` instead, and the preflight fails if dev has any of the three.

1. **Release** a commit that has `packages/convex/convex/garmin/` to production, through the
   approved *Deploy production* run.
2. **Make the webhook secret**: `openssl rand -hex 32`, kept in the password manager.
3. **Set the three variables** on production's Convex dashboard: `GARMIN_CLIENT_ID`,
   `GARMIN_CLIENT_SECRET`, `GARMIN_WEBHOOK_SECRET`. They take effect at once, with no deploy.
4. **At Garmin**, on Gli's app: the return address is `https://skate.report/garmin/callback`, exactly;
   the one permission asked for is activities; and one address,
   `https://<production's deployment>.convex.site/garmin/notify/?key=<the secret>`, takes activity
   details, deregistrations and permission changes. The secret has to be the `key`: in the path, where
   Convex's log would show it, it is refused.
5. **Invite yourself** from your People page, connect in Settings, and sync a skate from the watch.
   The Convex log has one line for each activity, `deliveries: garmin` and what became of it, and one
   for the call it came in, `watch notify: garmin read 1, took 1, 0 let go`; never whose it was or where.
6. **Invite the testers.** Posting from a Garmin skate stays closed until its own switch is opened: the
   feature flag `garmin-posts-invited` for people on the invitation list, `garmin-posts` for everyone.

**If nothing arrives**, look for a `watch notify: garmin` line. None at all means the address Garmin
has is not the one above, or a variable is missing (either is answered as a page that isn't there).
`named another app` means the client ID set here isn't the app's. `read 1, took 0` means a call came
whose contents Gli doesn't take: most likely another kind of data was switched on at Garmin.
`unreadable` is a call Gli couldn't parse; `failed` is one of ours, and the call comes again.
**Never paste a line of a webhook route's log anywhere** (`/garmin/notify/`, `/strava/webhook/`): Convex
prints the whole path that was called, and a wrongly made address can have its secret there. Say the
words after it instead.

**If the address keeps failing, Garmin may stop calling it**, and Gli has no alert for that. Look in two
places after the first skates, and whenever someone says theirs never came: Convex's log for errors on
`POST /garmin/notify/`, and the address's state on Gli's app at Garmin. One failure has no
`watch notify` line because it happens before Gli's code runs: *ran out of memory*, a call of more than
about 32 MB. A three-hour skate is about 4 MB, so it takes a full day's recording or nine such skates in
one call. It fails the same way each time it is sent again, and the skates in it don't arrive; the
person can still add the route from a file. A call refused before it reaches Convex's code would show
only at Garmin.

**To change the webhook secret**, set the new one and give Garmin the new address straight after:
between the two, calls are refused and sent again later.

**To switch it off**, take each person's connection down first (Settings › *Disconnect*, theirs to
press), since Gli can only tell Garmin while it has the variables. Wait ten minutes, which is how long it goes
on trying when Garmin is busy, then unset the three. Held skates
still go at their 14 days.

**To take the code out**, delete `packages/convex/convex/garmin/` and its registration in
`lib/watchAdapters.ts` (the import and the entry), and run the codegen: the app then compiles and says
Garmin isn't available. What only describes it goes with it: the three names in
`scripts/deployment-data/src/variables.ts` and its two tests, their rows in
`plans/05-accounts-and-credentials.md`, this section, and in `packages/guards`,
`garminAdapter.test.ts` and the Garmin rows of `webhookAddresses.test.ts`.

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

`ci.yml`'s own comments are the reference; this is the map. Two small jobs decide first: on a
pull request `docs only?`, on a push to main `already tested?`. The jobs in the table's first seven
rows then run side by side, each on its own runner, except `coverage · Convex`, which starts when
the last Convex shard ends. `CI` runs last, every time, and is the one check that says the run
passed (the one a ruleset requires, and the one production's gate reads).

| Job | Runners | What it runs |
|---|---|---|
| `lint · Convex codegen · typecheck` | 1 | `pnpm lint`, the throwaway-backend push, `pnpm check-types` |
| `test · Convex i/5` | 5 | a fifth of `@skating/convex`'s files each, with coverage, as a blob report |
| `coverage · Convex` | 1 | merges the five blobs, checks every file ran once, checks the coverage thresholds |
| `web units in <zone> · i/3` | 9 | the web `unit` and `unit-node` files in three time zones, a third each; off a pull request in UTC too (12), with coverage |
| `test · web stories i/2` | 2 | half of the story files each, in headless Chromium; with coverage off a pull request |
| `test · core and guards` | 1 | `@skating/core`, with coverage, and `packages/guards` |
| `test · everything else` | 1 | every other package's tests, with coverage |
| `docs only?` | 1 | on a pull request: whether it targets main and every file it changes is Markdown; a `docs` label on one that doesn't fails here |
| `test · guards (docs only)` | 1 | `packages/guards` alone, in place of every job above, for a docs-only pull request |

A pull request into main that changes only Markdown (`plans/README.md`, *The docs lane*) runs the
last two and `CI` alone; every other run skips the guards-only job. Its merge gets a full run on
main: a push skips only on a green full run of the same tree, never a docs-only one.

**A pull request's run is 19 jobs side by side, and can't pass 20** (D619): GitHub's free plan runs
20 of an account's jobs at once, so past that a job waits for a runner, and two pull requests pushed
together already share the 20. A suite gets another shard only where another job gives one up;
`ciWorkflow.test.ts` counts them.

**Coverage that can fail a pull request is collected on it.** Convex and core collect it with
Istanbul: V8's counts every line the process runs, `convex-test`'s table scans and the geometry's loops
among them, and took two to three times as long for the same numbers. The other packages stay on V8,
where the swap gained nothing. The web package has no thresholds, so its coverage can't fail anything;
the nightly, a manual run and a push to main that wasn't already tested collect it.

The shards are Vitest's `--shard=i/N`: each file lands in exactly one shard, by a hash of its path, or
for the web dealt out in turn (`apps/web/src/test/dealtShards.ts`), so a new test file needs no list.
To change a suite's N, change its matrix and its `/N` together (and the blob count in
`coverage · Convex`); `packages/guards`' `ciWorkflow.test.ts` fails if they disagree. The Convex coverage thresholds hold over the whole package, never one shard: a
`--shard` run skips them, the merge checks them. The shards' blob reports are kept for 7 days, so
re-running only the failed jobs of a run older than that has no reports to merge: use "Re-run all
jobs" instead.

Every job has a time limit (`timeout-minutes`, 5 to 20), and one that reaches it is canceled, which
`CI` counts as a failure. Vitest's own `testTimeout` can't stop a test that never awaits: its timer
is in the thread the test holds. So a log that just stops is read this way (2026-12-31, when six runs
of `test · everything else`, where core ran then, went 20–76 minutes and looked hung):

- `@skating/core` names every file still running each two minutes (*Still running after …*,
  `packages/core/test/stillRunning.ts`), and the last test it heard of, which may be the one before the
  one it's stuck on. In `test · everything else` it's the file missing from its package's log.
- The Convex and web story jobs have no log to read: on GitHub, Turbo prints a package's only once its
  tests end. `test · core and guards` and `test · everything else` stream theirs (`TURBO_LOG_ORDER`), and
  the same line on the job in question shows it on the next run. The web unit jobs run Vitest without
  Turbo, so theirs is there as it goes.
- It may not be stuck at all. fast-check says nothing about a failed property until it's done looking
  for a smaller input, which at ten seconds a try was over an hour. Core, Convex and the web stop
  looking 30 seconds after the failure (`packages/core/test/shrinkLimit.ts`) and print the seed and
  path to go on from.
- To read a job's log, `gh api --allow-escape-sequences repos/<owner>/<repo>/actions/jobs/<id>/logs`:
  without the flag it prints one line saying why it won't.

A run's longest path is the slowest Convex shard and then `coverage · Convex`. GitHub's runners differ
by half again or more on the same work, so which shard that is changes from run to run: compare a shard
with itself over a few runs before calling the split uneven. `packages/convex/test/slowestFirst.json`
starts the slowest files first; refresh it from a CI log's per-file times when they change (a stale list
costs time, never a file).

---

## The cutover

Production is seeded once from a filtered snapshot of dev, then deployed, then opened (D464,
the B07 plan's §3, which this runbook follows step for step). The founder walks it with a thread.
Every step says **who** does it (*Founder*, *Thread*, or *Both*: the founder acts, the thread
checks), **what** to run or click, **how to check** it, and **if it fails**. No step starts until
the one before it checks out. The GitHub and Vercel screens are in
[`deploy-settings.md`](./deploy-settings.md), linked where they come up; secrets and variables are
named here, never their values.

**Run on 2026-12-20 and 2026-12-21.** The steps below are kept for a rerun, with what each found on
the day written into it; the B07 plan's §3.8 is the record. Since then B07's last pull request
deleted dev's temporary switch, the variable that let dev write the shared data until production
took over: dev no longer writes it in any case, so step 4.1 sets dev's own names without it, and
the abandonment table's undo of step 4.1 is gone with it. Lines below that have dev writing the
shared data, or naming production's app, until step 4.1 describe the day. On a rerun nothing writes
it from the snapshot until step 4.3, so the first deploy follows the import in the same sitting.

**Every Convex command that day is one of `@skating/deployment-data`'s** (the plan's §3;
[`scripts/deployment-data/README.md`](../scripts/deployment-data/README.md)): `preflight`,
`export-data`, `census`, `seed`, `import-data`, `verify`, `run-function`, `set-variables` and, only
for an abandoned seed, `empty-production`. Never the Convex CLI by hand: CLI 1.50 needs a
`package.json` naming convex in the folder it runs in. Each command names its deployment by its own
name (production is `diligent-guanaco-965`, dev `agile-bee-397`), runs the CLI from an empty folder
with no deploy key and no env file, and proves the deployment that answers is the one named before
it reads or writes, so neither the shell nor `packages/convex/.env.local` can steer it. Each says
what it is about to do first. `set-variables` asks for each value at a hidden prompt on a terminal;
off a terminal it reads one line per name from standard input, in the order the names are given
(`scripts/deployment-data/src/byHand.ts`), so the thread can run it that way with the founder's
word, the value never on the command line. Two steps run something else, each saying why: the
Inbox seed (step 3.4) and the corpus's cells (step 4.5).

The snapshots hold people's data, so they live in one folder outside the repository, on the
founder's machine and in no shared or synced folder; the commands refuse an output inside the
repository, and `*.zip` is ignored repo-wide besides. In one terminal, from the repository root of
an up-to-date main, make the folder, name both by their full paths, and work from the folder:

```sh
mkdir -m 700 ~/gli-cutover
export CUTOVER=~/gli-cutover
export GLI_REPO="$PWD"
cd "$CUTOVER"
```

A new terminal needs the last three lines again (from the repository root). Every
`deployment-data` command below runs as `pnpm --dir "$GLI_REPO" --filter @skating/deployment-data
<command> -- …`: pnpm can't find the workspace from outside it without `--dir`. Step 5.6 deletes the
folder and confirms it is gone.

**Before the day:** [`deploy-settings.md`](./deploy-settings.md) Part 2 is done and `DEPLOY_DEV` is
on (dev deploys itself from main). The cutover's holds and checks assume it. Part 1 comes at step
1.2.

**Before step 4.5's `backfill-cells --prod`**, the one command that day that finds its deployment by
`--prod`, check that no deploy key can steer it. A `CONVEX_DEPLOY_KEY` outranks both `--prod` and
`.env.local`, so a stray one sends it somewhere else; the command asks the deployment it reaches
for its tier and name before its first write and refuses anything but production, so a stray key
stops it rather than writing elsewhere, but the check costs a minute and the refusal a restart. By
name only, never the value:

```sh
grep -o '^[A-Z_][A-Z0-9_]*=' "$GLI_REPO/packages/convex/.env.local"
if [ -n "${CONVEX_DEPLOY_KEY+set}" ]; then echo "CONVEX_DEPLOY_KEY is set in this shell"; else echo "CONVEX_DEPLOY_KEY not set"; fi
```

The first lists `CONVEX_DEPLOYMENT` and no `CONVEX_DEPLOY_KEY`; the second says *not set*. If
either shows the key, take it out for that step (`unset CONVEX_DEPLOY_KEY` in the shell; in the
file, move the line to a note outside the repository and put it back only after the command has
finished) and check again. Only after it has finished: the command's own calls stay on the
deployment it chose when it started, but running it again after an interruption, the way it
resumes, reads the file afresh, and a key back in it by then steers that run.

**A failed or interrupted import is never retried blind.** Whenever `import-data` doesn't end with
`imported into … deployment …`, or was killed, or printed nothing, look first on that deployment's
dashboard: **Data** lists snapshot imports and their state. No import may be in progress before
anything else is done there, a retry or `empty-production` included: an import still running can
write tables a moment later.

**The freeze.** From the snapshot (step 2.5) until production takes over (step 4.3), dev's data is
the seed's, so anything written there is lost: imagery stays paused, no campaign runs, and nobody
curates on dev (no edits in the console, no review, no loads). `DEV_DEPLOY_HOLD`, set at step 2.1,
holds dev's deploys longer, to step 5.7. The handover (step 4.1) follows the seed's import (step
3.2) in the same sitting, and the first production deploy right after: never leave production
seeded and dev still writing the shared data overnight. If the cutover is abandoned partway:

| Stopped | What's true | To go back |
|---|---|---|
| before step 3.2 | production is empty; dev is as it was, without the Inbox seed if step 2.3 ran | delete the ZIPs (step 5.6's commands); put the Inbox seed back (step 3.4) if it isn't; delete `DEV_DEPLOY_HOLD` and run **Deploy dev**; resume imagery. A later try starts again at step 2.1 |
| after step 3.2, before step 4.1 | production holds the seed and no functions; dev still writes the shared data | as above, and production emptied so a later try imports into an empty production (its tables must go, not only their rows: the seed's import refuses a table that exists even when it's empty). First, on production's dashboard, no import in progress (above). Then `pnpm --dir "$GLI_REPO" --filter @skating/deployment-data empty-production -- --tier production --deployment diligent-guanaco-965`. **It deletes every table on production, and everything in them.** It refuses once anything has been deployed there, and ends by saying production lists no tables. Its snapshot is out of date by then: start again at step 2.1 |
| after step 4.1, before step 4.3 | nothing writes the shared data: dev has handed over, production has no functions. Vercel is unchanged (step 4.4 comes after the first deploy) | go forward to step 4.3. On the day, dev could take the shared data back by setting its switch again; that switch is deleted since (*Run on 2026-12-20 and 2026-12-21*, above), so there is no going back from here |
| after step 4.3 | production writes the shared data; Vercel still serves dev's build until step 4.4 | go on with step 4.4 at once; steps 4.5 onward are each safe to run later |

**The ordering rules, in one place** (each is a step below):

1. Production's Fly app holds `R2_BUCKET` **before** the rebuilt cutter image is pinned anywhere;
   the image is rebuilt from main and pushed to both apps' registries, and each deployment's
   `FLY_IMAGE` names the image in the registry of the app it cuts on: dev's names production's app's
   until step 4.1 (step 1.3).
2. Dev's own `R2_BUCKET`, `FLY_APP` and `FLY_IMAGE` are set **in one change** (on the day the
   same change unset dev's switch, deleted since), and dev's `FLY_API_TOKEN`, `R2_ACCESS_KEY_ID`
   and `R2_SECRET_ACCESS_KEY` are its own app's and bucket's **before** that change (step 4.1). The
   tokens dev used before it are revoked only after both deployments hold their own (step 5.8).
3. Dev's two imagery leases clear **before** production's first deploy (step 4.2).
4. Production's `CONVEX_CLOUD_URL` is its own host, never a custom domain (step 1.5).
5. Production's PostHog project id, its persons key, and the website's token all come from
   **production's own** PostHog project (steps 1.4 and 4.4); that token goes into Vercel's
   Production variables **no earlier than** step 4.4, since until then Production serves dev's
   address.
6. The snapshot is taken **before** the census, which reads it (steps 2.5 and 2.6); the seed is
   imported and verified **before** the first deploy (steps 3.2 and 3.3); the Inbox seed comes back
   on dev only **after** the seed file is written (steps 3.1 and 3.4); the ZIPs are deleted last
   (step 5.6).
7. The first production deploy comes **before** anything changes on Vercel: its run creates the
   `production` branch, and Vercel refused to track that branch while it didn't exist (2026-12-21;
   steps 4.3 and 4.4). Then, at step 4.4, in this order: Vercel's production branch becomes
   `production`; dev's address moves to Preview, with Vercel Authentication off first (deploy-settings
   3.5), and is built there by hand; the apex serves Production and `www` redirects to it; Vercel's
   Production variables become production's; and only then a deployment of `production` is created
   by hand. The tiles and the imagery answer at their new addresses before step 4.4 names them
   (step 1.1).
8. The notice's hash window: from the second deploy on, the website follows its backend in the same
   run, without a pause. On the first, the website moves at step 4.4, by hand, right after step 4.3.
9. Imagery is resumed on production **first** at the founder's first sign-in, before the rest of
   that checklist (step 5.1).

### Step 1 — Before the day

**1.1 The founder's accounts.** *Founder.*
- **Do:** the tiles first, since step 4.4 points the website at them. **Done on 2026-12-19**, every
  part checked from outside (*Check*, below); kept as written for a rerun.
  - **`gliapp.co` moves to Cloudflare.** An R2 custom domain needs its zone in the same Cloudflare
    account as the bucket (the plan's §10), and the zone was on Vercel's nameservers
    (`tiles.gliapp.co` answered 404 from Vercel on 2026-12-18). So this is a nameserver move, which
    takes time to propagate: list every record the zone holds on Vercel's team **Domains** →
    `gliapp.co`, add the zone in Cloudflare with each record of your own carried over, and only
    then change the nameservers, on that same Vercel page's **Nameservers** tab. Seen on
    2026-12-19:
    - The Vercel zone held only Vercel's automatic records: three `CAA` records, a wildcard `ALIAS`
      and an apex `ALIAS`. Nothing of the founder's own: no mail, no verification records.
    - Cloudflare's zone holds two records, both **DNS only**: a `CNAME` on the apex to the
      project's own Vercel target (the one Vercel's apex `ALIAS` named), and a `CNAME` on `www` to
      Vercel's shared `cname.vercel-dns-…` target. The wildcard was left behind on purpose (it would
      keep catching `tiles` and `imagery`), and so were the `CAA` records: with none, any
      authority may issue, which both Vercel and Cloudflare need. No DNSSEC.
    - The `.co` registry and three public resolvers named Cloudflare's nameservers within minutes;
      `gliapp.co` still loads dev's website and `www.gliapp.co` still redirects to it.
  - **Two buckets, two addresses.** The website reads from two buckets, and each gets a custom
    domain of its own (R2 → the bucket → **Settings** → **Custom Domains**), because Cloudflare
    rate-limits a bucket's `r2.dev` address and doesn't mean it for production traffic:
    - `skating-basemap` on **`tiles.gliapp.co`**: the basemap, the bathymetry bands and the world
      map (`VITE_PMTILES_URL`, `VITE_BATHYMETRY_PMTILES_URL`, `VITE_WORLD_PMTILES_URL`).
    - `skating-imagery` on **`imagery.gliapp.co`** (the founder's name, 2026-12-19): the summer
      aerial (`VITE_NAIP_PMTILES_URL`) and the winter imagery, whose index sits at the bucket's root
      (`VITE_IMAGERY_ARCHIVE_URL`, and production's Convex `IMAGERY_ARCHIVE_URL`, the same base).

    Both buckets' `r2.dev` addresses stay switched on: dev's website reads them, before the
    cutover and after it (step 4.4 keeps Preview's values, which dev's address serves from).
  - **Each bucket's CORS policy, the same on both:** allowed origins `http://localhost:3000`,
    `https://skating-app-eight.vercel.app` (dev's address), `https://skate.report` and
    `https://www.skate.report`; methods `GET` and `HEAD`; allowed header `Range`. The site's address
    is the apex, `skate.report`, and `www` only redirects to it (step 4.4, *the founder's ruling,
    2026-12-18*); `www` stays on the list as cheap insurance while that redirect is in place.

  Then the production Clerk instance, its application domain `skate.report`, the apex, never
  `www`, with its home URL the apex too. The ways in are D475's; its settings:
  - **Sign-up mode Restricted**, lifted only at step 5.5 (*the founder's ruling, 2026-12-18*).
  - **Email address** required, sign-in by emailed code; no password, no username.
  - **Google and Apple**, each with **its own credentials** (below). Without them a production
    instance still starts the trip and sends the provider an empty client id: seen on 2026-12-19
    for Google, when the dashboard's *Used for sign-in* meant only that it was switched on, and
    fixed the same day once the founder saved Google's credentials (the check below).
  - **Microsoft off.**
  - **Passkeys on**, their RP ID *Primary domain* (`skate.report`).
  - **Phone number** optional, a way to sign in, with only the US and Canada on the SMS allowlist.
  - **First and last name** on and not required (the name is asked in onboarding).
  - **Challenge suspicious sign-ups** on, under **Protect** → **Protections** → **Basic** (the old
    *Attack protection* path is gone). **Settled on 2026-12-20:** the founder saw it on for both
    instances in the dashboard; production started on it, and dev moved to it from the legacy bot
    protection that day. The legacy flag in the public settings,
    `user_settings.sign_up.captcha_enabled`, now reads `false` on both (with
    `display_config.captcha_provider: null`), and must stay so: the sign-up card no longer carries
    the `clerk-captcha` element it needs. Both list Protect's script under
    `protect_config.loaders`. No public setting says whether the challenge itself is on, so step
    5.5 reads those two from outside and the founder confirms the rest in the dashboard.
  - The legal checkbox off.
  - **Sessions:** a maximum lifetime of 100 days on production and 7 on dev (*the founder's
    setting, 2026-12-19*: "dev at 7 for security"), the inactivity timeout off on both. Clerk's
    public settings don't show these, so the check is the dashboard's **Configure** → **Sessions**
    page.
  - **The `convex` JWT template,** the Convex preset, confirmed identical to dev's on 2026-12-19. It
    carries `aud` (`convex`), `email`, `picture` and `updated_at`, the four the backend reads
    (`packages/convex/convex/auth.config.ts`, and `syncFromClerk` in `profiles.ts`), and also
    `given_name`, `family_name`, `name`, `nickname`, `phone_number`, `email_verified` and
    `phone_number_verified`. A template can't be read from outside: the check is the founder pasting
    its claims.
  - **Application name Gli** (it was *Skating App*; Clerk puts it in texted codes and its own
    emails) and **support email `support@skate.report`**, both read back from production's
    `/v1/environment` (`display_config.application_name`, `display_config.support_email`) on
    2026-12-19. Dev's name still read *Skating App* that night.
  - **The Native API left off** on production for the web launch (`/v1/environment` reads
    `auth_config.native_settings.api_enabled: false`; dev's reads `true`): the phone app needs it
    switched on before its first production build.
  - **Enumeration protection Strict**, under **Protect** → **Sign-in security** → **Protection
    level** (*the founder's ruling, 2026-12-19*; D475). Bulk, the default and the floor, only
    rate-limits; Strict stops Clerk saying whether an address or number has an account, and the
    cards' code steps are worded to be true either way.

  Its webhook endpoint (step 1.4). Google Cloud's production project, its own project holding only
  `skate.report` addresses (Google's OAuth policy wants separate projects for production and
  testing, and verifies every domain in a project), with two clients: the **sign-in client**,
  whose redirect is the one Clerk's Google connection shows,
  `https://clerk.skate.report/v1/oauth_callback`, with the consent screen **In production** and
  `support@skate.report` as its support address, its authorized domain `skate.report` and its three
  links on the apex (`https://skate.report/`, `https://skate.report/privacy`,
  `https://skate.report/terms`); a logo on it sets off Google's brand verification, which wants
  the domain verified in Google Search Console first; and the Photos client. For the consent screen to
  offer `support@skate.report`, its own Google account must be on the project, and a new Google
  Cloud organization refuses that (*IAM policy update failed: The 'Domain Restricted Sharing'
  organization policy (constraints/iam.allowedPolicyMemberDomains) is enforced*, met 2026-12-19).
  As walked 2026-12-19, to be corrected by the founder's walk: override the policy **at the
  project** (Organization Policies → *Domain restricted sharing* → *Manage policy* → *Override
  parent's policy* → *Replace* → a rule allowing all → *Set policy*; it needs Organization Policy
  Administrator on the organization and can take a few minutes to apply), grant that account
  **Editor** (enough for the consent screen; unlike Owner, an outside account needs no emailed
  invitation), then set the policy back to inherit (`05` § 3b). **Apple:** the App ID
  `com.teaganatwater.gli` with *Sign in with Apple*, a Services ID whose return URL is the same
  `https://clerk.skate.report/v1/oauth_callback`, a key, all three in Clerk's Apple connection; and
  the Private Email Relay's sources, so mail reaches an address Apple hides. Apple passes a mail
  that clears SPF for its **envelope sender's** domain, registered exactly, or DKIM for its
  **From** domain, registered and equal to the signature's `d=`. Resend's domains carry SPF only on
  their `send.` return-path names and DKIM on the From names, so register all six: the From domains
  `skate.report`, `updates.skate.report` and `post.skate.report`, and the return-path names
  `send.skate.report`, `send.updates.skate.report` and `send.post.skate.report`; and Clerk's own
  source, the `bounces+…` address on `clkmail.skate.report` that its Apple connection names. Expect
  a passed mark on the `send.` names and on Clerk's source, and a failed SPF mark on the three From
  domains, which publish no SPF record: that is expected, and their DKIM path is what passes. No
  mark proves delivery; the only proof is one real mail reaching a hidden address (step 5.5).
  Production's own read-only Cloudflare analytics token, an account token like dev's, made by the
  click path in `05` § 2a (Cloudflare's token screens changed by 2026-12-20); the favicon and
  share image. **His own user on production's Clerk, made first** from the Clerk dashboard by his
  address, so its subject is known for the seed (step 3.1's `--founder-clerk`) and his first
  sign-in finds his own profile.
  A user made on the dashboard isn't a sign-up, so the restriction doesn't stop it. **Made on
  2026-12-19.** The repository is public, so its id is written nowhere in it: the thread holds it
  for step 3.1's `--founder-clerk`.

  **Dev's Clerk, for testing the same ways in:** passkeys on, Microsoft off, enumeration protection
  Strict; everything else as dev has it (Google on Clerk's shared development credentials, Apple, phone codes, Restricted). A dev
  instance sends no text to a number from `+1 (XXX) 555-0100` to `555-0199` (`+1 201 555 0100`,
  say), and takes the code `424242` for it. Connecting Google or Apple from Settings (B07-9) is
  walked on dev once it matches: connect Google under another address, sign out and back in with
  *Continue with Google* to the same account; the same with Apple hiding the email; disconnect one;
  and a provider account already on another Gli account refused (the plan's §8.3). *Email sync*
  stays as Clerk has it: *Never* would stop a provider sign-in linking to an account by its address.
- **Check:** the thread reads the Clerk instance's settings with him, line by line against this
  list, Restricted among them; the user's subject is noted for step 3.1. Then each provider from
  outside: set `PROVIDER` on the block's first line to `oauth_google`, paste it, then again with
  `oauth_apple` and `oauth_microsoft`. It starts a sign-in on production's Clerk the way the
  website's button does, prints only where Clerk would send the browser, whether a client id goes
  with it and where the provider would send it back, and never a key; the attempt it starts is
  left to expire. With `PROVIDER` left empty it sends nothing:
  ```sh
  PROVIDER=
  curl -s -H 'Origin: https://skate.report' --data-urlencode "strategy=${PROVIDER:?set PROVIDER first}" --data-urlencode 'redirect_url=https://skate.report/sso-callback' --data-urlencode 'action_complete_redirect_url=https://skate.report/' 'https://clerk.skate.report/v1/client/sign_ins' | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{if(!s){console.log("nothing sent");return}let j={};try{j=JSON.parse(s)}catch{console.log("Clerk did not answer as expected");return}const u=j.response?.first_factor_verification?.external_verification_redirect_url;if(!u){console.log("no provider address; Clerk said:",(j.errors??[]).map((e)=>e.code).join(", ")||"nothing");return}const x=new URL(u);console.log("sends the browser to:",x.origin+x.pathname);console.log("client id present:",(x.searchParams.get("client_id")??"")!=="");console.log("comes back to:",x.searchParams.get("redirect_uri"))})'
  ```
  Google sends the browser to `https://accounts.google.com/o/oauth2/auth` and Apple to
  `https://appleid.apple.com/auth/authorize`, each with `client id present: true` and coming back
  to `https://clerk.skate.report/v1/oauth_callback`. Microsoft answers `no provider address`. On
  2026-12-19 Apple passed, Google printed `client id present: false`, and Microsoft still sent the
  browser to Microsoft with none; Microsoft was off on both instances by that afternoon. Later
  that day, after the founder saved Google's credentials, all three passed: Google carried a
  client id, came back to the address above and asked for `profile`, `openid` and `email`, and its
  sign-in page loaded with no error, reading *to continue to skate.report* (the app's name and logo
  show only after Google's brand verification); Apple was unchanged; and Microsoft was refused
  (`form_param_value_invalid`).

  Enumeration protection, from outside: Clerk's public settings say whether Strict is on. The block
  reads production's; for dev's, set `CLERK_HOST` on its first line to dev's Frontend API host (the
  dashboard's **API keys** page shows it) and paste it again. It sends nothing but the read:
  ```sh
  CLERK_HOST=clerk.skate.report
  curl -s "https://${CLERK_HOST:?set CLERK_HOST first}/v1/environment" | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{let j={};try{j=JSON.parse(s)}catch{console.log("Clerk did not answer as expected");return}const on=j.user_settings?.attack_protection?.enumeration_protection?.enabled;console.log(on===true?"enumeration protection: Strict":on===false?"enumeration protection: Bulk (Strict is off)":"Clerk did not say")})'
  ```
  It prints `enumeration protection: Strict`; production's did on 2026-12-19. For the tiles and the
  imagery, once the nameservers have moved, a ranged request to an archive on each address answers
  for each origin with the part it asked for, the way the map reads an archive. From a terminal: set
  `TILES_KEY` on the block's first line to one archive's key on `tiles.gliapp.co` (the bands
  tile's, say) and `IMAGERY_KEY` on the second to one on `imagery.gliapp.co` (the summer aerial's,
  or an index file of the winter imagery), then paste the block. Each request fetches the first 100
  bytes, throws them away and prints the response's headers; with a key left empty, its lines stop
  before they send anything:
  ```sh
  TILES_KEY=
  IMAGERY_KEY=
  curl -s -o /dev/null -D - -H 'Origin: https://skate.report' -H 'Range: bytes=0-99' "https://tiles.gliapp.co/${TILES_KEY:?set TILES_KEY first}"
  curl -s -o /dev/null -D - -H 'Origin: https://www.skate.report' -H 'Range: bytes=0-99' "https://tiles.gliapp.co/${TILES_KEY:?set TILES_KEY first}"
  curl -s -o /dev/null -D - -H 'Origin: https://skating-app-eight.vercel.app' -H 'Range: bytes=0-99' "https://tiles.gliapp.co/${TILES_KEY:?set TILES_KEY first}"
  curl -s -o /dev/null -D - -H 'Origin: https://skate.report' -H 'Range: bytes=0-99' "https://imagery.gliapp.co/${IMAGERY_KEY:?set IMAGERY_KEY first}"
  curl -s -o /dev/null -D - -H 'Origin: https://www.skate.report' -H 'Range: bytes=0-99' "https://imagery.gliapp.co/${IMAGERY_KEY:?set IMAGERY_KEY first}"
  curl -s -o /dev/null -D - -H 'Origin: https://skating-app-eight.vercel.app' -H 'Range: bytes=0-99' "https://imagery.gliapp.co/${IMAGERY_KEY:?set IMAGERY_KEY first}"
  ```
  Each answers status `206`, with a `content-range: bytes 0-99/…` line and an
  `access-control-allow-origin` line naming the origin it was sent. Every archive step 4.4 will
  point the website at passes the same check. **Passed on 2026-12-19** for all four archives and
  the winter index, each origin answered that way; an origin not on the list got the data and no
  allow line, as it should.
- **If it fails:** nothing downstream starts; each is a setting, changed in place. A URL that
  answers 404 from Vercel means the nameservers haven't moved yet, or not everywhere: wait and ask
  again. For a minute after the switch, a machine that had just looked up a `gliapp.co` name still
  got Vercel's answer, a 404 from Vercel for the new name (seen on 2026-12-19), so give it a minute
  before looking further. A `200` with no `content-range` line means the range was ignored: the domain isn't
  serving the bucket the way the map needs, so stop and look at that bucket's custom domain in
  Cloudflare. No `access-control-allow-origin` line means the origin is missing from that bucket's
  CORS policy.

**1.2 The GitHub and Vercel settings that don't switch anything on.** *Founder.*
- **Do:** [`deploy-settings.md`](./deploy-settings.md) Part 1 (the repository), and step 4.1 (the
  `convex-production` environment with its key). Leave `DEPLOY_PRODUCTION` off. Part 2 is already
  done (the precondition above).
- **Look:** whether a skipped production job already made `convex-production`, unprotected (not
  confirmed: skipped dev jobs made no `convex-dev` on 2026-12-18, but the production workflow has
  never run); if it's listed, configure that one (deploy-settings 4.1 says how).
- **Check:** each step's own check there.
- **If it fails:** the checklist's step says how.

**1.3 Dev's own bucket and Fly app, and the cutter image first.** *Founder, the thread beside him.*
- **Do**, in this order. The rebuilt cutter (it carries the bucket check,
  `scripts/imagery/cut-log.sh`) refuses before it reads or writes anything when its app has no
  `R2_BUCKET`, and a Machine runs the image its deployment's `FLY_IMAGE` names, in the app its
  `FLY_APP` names (`packages/convex/convex/lib/fly.ts`). Dev cuts on production's app until step
  4.1, so every image a deployment names comes from the registry of the app it cuts on.
  1. **Production's app first.** `fly secrets list --app skating-imagery` (names only). If it
     doesn't list `R2_BUCKET`, stage it there before the new image is pinned anywhere:
     `fly secrets import --app skating-imagery --stage` with `R2_BUCKET=skating-imagery`, production's
     bucket, which is the one dev's deployment writes until step 4.1 and passes each cut as
     `CUT_EXPECTED_BUCKET`. Seen on 2026-12-20: `skating-imagery` lists `R2_ACCESS_KEY_ID`,
     `R2_BUCKET`, `R2_ENDPOINT` and `R2_SECRET_ACCESS_KEY`, all Staged; nothing to add.
  2. **Dev's own bucket and app**, made, **not yet set on dev's deployment** (dev keeps writing
     production's until step 4.1). Both are named `skating-imagery-dev` (*the founder's choice,
     2026-12-20*). Stage dev's app: `fly secrets import --stage --app` and dev's
     app's name, with `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` from an R2 token scoped to dev's
     bucket alone, `R2_ENDPOINT`, and `R2_BUCKET` set to dev's bucket's name. Make `FLY_API_TOKEN`
     for dev as a deploy token scoped to dev's app alone; keep it for step 4.1. Then **a second R2
     token, also scoped to dev's bucket alone** (Object Read & Write), for dev's Convex, which lists
     `frames/` and writes `index/` with its own `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`
     (`packages/convex/convex/lib/r2.ts`) and today holds a key for production's bucket. Keep both
     its values for step 4.1: Cloudflare shows a token's secret once. Made on 2026-12-20: bucket
     `skating-imagery-dev`, location hint ENAM like production's, public `r2.dev` access off and no
     custom domain; Fly app `skating-imagery-dev` in the personal organization, its four secrets
     staged by the founder and all Staged, `R2_ENDPOINT`'s digest equal to production's app's (the
     same endpoint) and the other three different, as they should be. The founder holds dev's app's
     deploy token for step 4.1, and the second R2 token, for dev's Convex and scoped to
     `skating-imagery-dev` alone, which he made later that day and holds for step 4.1 too.
  3. **The image, rebuilt from main and pushed to both registries,** never plain `fly deploy`
     (`scripts/imagery/README.md`). The cutter's `fly.toml` and `Dockerfile` are in
     `scripts/imagery`, so each build runs there, in a subshell that leaves the terminal in
     `$CUTOVER` (`$GLI_REPO` is the up-to-date main named above). Set `DEV_FLY_APP` on the block's
     first line to dev's app's name, then paste the block; with it left empty, neither build starts:
     ```sh
     DEV_FLY_APP=
     : "${DEV_FLY_APP:?set DEV_FLY_APP first}" && (cd "$GLI_REPO/scripts/imagery" && fly deploy --build-only --push --app skating-imagery)
     (cd "$GLI_REPO/scripts/imagery" && fly deploy --build-only --push --app "${DEV_FLY_APP:?set DEV_FLY_APP first}")
     ```
     Each prints its own ref; note both. Built from main at `9d70a0127` and pushed on 2026-12-20,
     the same image digest in both registries, and no Machine created on either app:
     `registry.fly.io/skating-imagery:deployment-01MAAMGT5VBCK1DNCSSR662V17` and
     `registry.fly.io/skating-imagery-dev:deployment-01MAAMJYF2MRFSSRSCH8Q0KQTP`.
  4. **Each deployment's `FLY_IMAGE`.** Note dev's current ref first: it is the rollback (the imagery
     README's *Pinning a new image*). Production's is the ref in `skating-imagery`'s registry (set
     with its other variables, step 1.4). **Dev's, from now until step 4.1, is that same ref in
     `skating-imagery`'s registry,** the app dev still cuts on; dev's own app's ref waits for step
     4.1. A write on dev, so announce it, then:
     ```sh
     pnpm --dir "$GLI_REPO" --filter @skating/deployment-data set-variables -- --tier dev --deployment agile-bee-397 --set FLY_IMAGE
     ```
     the ref at its prompt. Set on 2026-12-20 to the first ref above, the founder holding the
     earlier ref as the rollback; dev's preflight passed after it.
- **Check:** in the same terminal, both apps list `R2_BUCKET` (names only):
  ```sh
  fly secrets list --app skating-imagery
  fly secrets list --app "${DEV_FLY_APP:?set DEV_FLY_APP first}"
  ```
  `set-variables` ends by listing `FLY_IMAGE`. Dev's next cut on Machinery › Imagery runs the new
  image (its attempt shows the cutter's own log) and doesn't refuse. On 2026-12-20 no cut had run
  on the new image yet, so that check is still owed.
- **If it fails:** an older image defaults `R2_BUCKET` and ignores `CUT_EXPECTED_BUCKET`, so nothing
  moves on to step 4.1 until both apps' registries hold the new image and dev's deployment names it.
  If the first cut on the new image refuses, its log names the variable; values can't be read back
  from Fly, so stage it again. To roll back, set dev's `FLY_IMAGE` to the noted ref the same way.

**1.4 Every variable on production, by name, then the preflight on both.** *Founder; the thread runs
the preflight.*
- **Do:** every name in `05` § 2a on production, `DEPLOYMENT_TIER=production` among them, never
  `REFRESH_DISPATCH_TOKEN`. PostHog: `POSTHOG_PROJECT_ID` and `POSTHOG_PERSONS_KEY` from
  production's own project. Secrets on production's dashboard; the rest there or with
  `set-variables` (which refuses a secret).
  - **The webhook endpoints first, so their secrets exist.** The preflight requires
    `CLERK_WEBHOOK_SIGNING_SECRET` and `RESEND_WEBHOOK_SECRET` on production
    (`scripts/deployment-data/src/variables.ts`), and a signing secret exists only once its endpoint
    does. Each names a route on production's own host, `https://diligent-guanaco-965.convex.site`,
    which answers nothing of ours until production's first deploy (step 4.3):
    - **Clerk, done on 2026-12-19 and kept for a rerun:** on the **production** instance's
      dashboard, **Webhooks** → **Add endpoint**
      `https://diligent-guanaco-965.convex.site/clerk-webhook`, subscribed to `user.updated`,
      `user.created` and `user.deleted` (`05` § 3c). `packages/convex/convex/http.ts` runs a
      `user.created` through the same mirror write as `user.updated`, which finds no profile for a
      new user and changes nothing, and acknowledges `user.deleted` with a log line and nothing
      else. `email.created` is added at step 5.2 (B08 §15). Its signing secret →
      `CLERK_WEBHOOK_SIGNING_SECRET` on production's dashboard. Only the founder's own user exists
      on that instance, so few deliveries fail before step 4.3, and Clerk retries them. The founder
      reports `CLERK_WEBHOOK_SIGNING_SECRET`, `CLERK_SECRET_KEY` and `CLERK_JWT_ISSUER_DOMAIN`
      (exactly `https://clerk.skate.report`) set on production's Convex that day; this step's
      preflight confirms them by name.
    - **Resend:** **Webhooks** → **Add endpoint**
      `https://diligent-guanaco-965.convex.site/resend-inbound`, subscribed to `email.received`
      only; its signing secret → `RESEND_WEBHOOK_SECRET` on production's dashboard. Dev keeps its
      own endpoint. Dev and production share one Resend account and each endpoint receives every
      email the account receives, so this one fails every delivery until step 4.3, and Resend
      disables an endpoint that keeps failing and emails the team (B06 §1.3, from Resend's docs; how
      soon is not confirmed). So make it last in step 1, close to the day; step 5.3 checks it is
      still enabled.
  - **Already set:** `GOOGLE_PHOTOS_CLIENT_ID` and `GOOGLE_PHOTOS_CLIENT_SECRET`, by the founder on
    2026-12-19 (his word); this step confirms them by name. On 2026-12-21 they were replaced with
    production's own Photos client, in its own Google Cloud project (*Gli Production*), so dev and
    production hold different ids and secrets (`docs/google-oauth-verification.md`). A pick *From
    Google Photos* on `skate.report` worked that day.
  - **Mail.** `RESEND_INBOUND_API_KEY`, production's own key, never dev's (dashboard);
    `SUPPORT_INBOUND_EMAIL`, the bare `support@skate.report`, and `SUPPORT_FROM_EMAIL` (`05` § 2a).
    Setting the support address now files nothing twice: each deployment files only mail to its own
    support address or its reply tags (`packages/core/src/supportEmail/routing.ts`), dev's being the
    `+dev` form, so neither files the other's, and nothing moves from dev. Mail sent to the bare
    address before step 4.3 becomes a ticket on production only if Resend's retry of it reaches
    production after the deploy; dev ignores that address, as it does today.
    `GROUP_MEMBER_EMAIL` is the exception: one deployment holds it, and it moves at step 5.3.
  - **`WEB_APP_URL`** on production is exactly `https://skate.report`, the apex: email links and
    OAuth returns are built from it, and the email-image route answers only that origin
    (`packages/convex/convex/lib/emailImageRoute.ts`).
  - **Imagery's keys, each production's own.** `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` come
    from a new R2 token made for production's Convex (Cloudflare: **R2** → **Manage API Tokens** →
    **Create API token**, Object Read & Write, scoped to `skating-imagery` alone): not the token
    staged on the `skating-imagery` Fly app, and not the one dev's Convex uses until step 4.1, which
    step 5.8 revokes. `R2_ENDPOINT` is the same account address as dev's. `FLY_API_TOKEN` is a new
    deploy token for `skating-imagery`, named so step 5.8 can tell it from dev's old one:
    ```sh
    fly tokens create deploy --app skating-imagery --name production-convex --expiry 8760h
    ```
    Each on production's dashboard: they are secrets. Made on 2026-12-20, before this step asked
    for a name: production's token carries flyctl's default name, `flyctl deploy token`, and is
    told apart by its date (made 2026-12-20, expiring 2027-12-20). A rerun takes the command above.
  - **Routes and place search: dev's keys, shared** (*the founder's choice, 2026-12-20*).
    `ORS_API_KEY` and `GEOAPIFY_API_KEY` on production are the same keys as dev's, copied from dev's
    dashboard to production's: separate keys would need second accounts with each service, and
    after the cutover dev's use is small. So dev and production draw on one daily quota: ORS's
    measured ~2,000 a day per endpoint (`05` § 3a) and Geoapify's 3,000 credits (`05` § 1).
    Revisit if a limit is hit.
  - **Open-Meteo: through the Worker** (D355, D504; *added 2026-12-24, after the cutover*).
    `OPEN_METEO_PROXY_KEY` first, on production's dashboard (it is a secret), then
    `OPEN_METEO_PROXY_URL`: the key alone routes nothing, and an address set wrong fails every
    request, never quietly direct. The cutover set neither, production asked Open-Meteo directly
    from Convex's shared addresses, and its gap repair and season watch were refused on 2026-12-23
    and 12-24 (HTTP 429, the daily limit, at about a seventh of it by production's own meter). This
    step's preflight fails without them since. The preflight reads names, never values: an address
    left blank is still listed and still routes direct, so the proof is the next *repair weather
    archive gaps* run on Machinery › Weather, not the preflight's pass.
  - **Strava: the same app as dev's** (*the founder's choice, 2026-12-20*). Strava allows one API
    app per account, so `STRAVA_CLIENT_ID` (with `set-variables` or on the dashboard) and
    `STRAVA_CLIENT_SECRET` (on the dashboard) on production are dev's app's id and secret. The app
    still sends people back to dev until step 5.4 moves its callback domain, so a connect on
    production can't complete before then; nobody but the founder can sign in before step 5.1.
  - **`OPERATOR_ALERT_EMAIL`** is required on production: a monitored staff address the founder
    supplies at `set-variables`' prompt or on the dashboard. Never the public support address, and
    never written in the repository.
  - **PostHog: one project per deployment** (*the founder's ruling, 2026-12-20*). The project that
    existed before is dev's, renamed for dev; production's is a new one, made that day. Production's
    `POSTHOG_PROJECT_ID` and `POSTHOG_PERSONS_KEY` are the new project's (his word; the preflight
    confirms the names), and so is Vercel Production's `VITE_POSTHOG_KEY` at step 4.4, **never
    before**: until then Vercel's Production environment serves dev's address, so dev's events would
    land in production's project. A new project is safe at its defaults, since the website pins what
    it relies on (`apps/web/src/lib/posthogOptions.ts`): `$geoip_disable` on every event, so no
    location from the IP, and session replay, exception and performance capture, and surveys all
    off. The founder was advised that day to leave session replay off in the new project and switch
    off its GeoIP transformation as a second layer (advised, not confirmed done).
  - **PostHog on dev, done on 2026-12-20 and kept for a rerun.** Dev's finished deletions wait for
    dev's own PostHog names, optional on dev. Set both from **dev's own** PostHog project:
    `POSTHOG_PERSONS_KEY` on dev's dashboard (a secret), `POSTHOG_PROJECT_ID` there or with
    `set-variables -- --tier dev`. Then the thread, announced as a write on dev, sends what's owed,
    again while it answers `queued: 50` (a page):
    ```sh
    pnpm --dir "$GLI_REPO" --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function analyticsErasure:sendOwed
    ```
    On 2026-12-20 both were set from dev's project and the run answered `queued: 0`: nothing was
    owed.
- **Check**, production first, then dev:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data preflight -- --tier production --deployment diligent-guanaco-965
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data preflight -- --tier dev --deployment agile-bee-397
  ```
  Each opens with the deployment that answered (`checked prod deployment diligent-guanaco-965`, then
  `checked dev deployment agile-bee-397`), then every list; *required* has nothing unset. On dev,
  `R2_BUCKET` and `FLY_APP` read *owed at the handover* (step 4.1). Values are never read. On
  2026-12-20 production's first read 17 required missing and 12 owed. The thread set ten plain
  values (`DEPLOYMENT_TIER`, `WEB_APP_URL`, `IMAGERY_ARCHIVE_URL`, `SUPPORT_INBOUND_EMAIL`,
  `SUPPORT_FROM_EMAIL`, `SUPPORT_REPLY_TO_EMAIL`, `R2_BUCKET`, `FLY_APP`, `FLY_REGION`,
  `FLY_IMAGE`) and the founder set the rest on the dashboard; its last read that day was one
  required missing, `RESEND_WEBHOOK_SECRET` (made last, close to the day, above), and two owed,
  `AUTH_FROM_EMAIL` (step 5.2) and `GROUP_MEMBER_EMAIL` (step 5.3).
  Dev's preflight that day also warned of two variables on dev that no code reads,
  `ANTHROPIC_API_KEY` and `TYPESAFE_API_KEY`; the founder may delete them from dev's dashboard.
- **If it fails:** it names each missing or forbidden variable; set or unset it and run it again.

**1.5 Production's own host.** *Thread.*
- **Do:** confirm production has no custom domain set as its canonical address.
- **Check:** on the Convex dashboard, the production deployment's **Settings** → **General**,
  which shows the Cloud URL and the deploy keys, reads `https://diligent-guanaco-965.convex.cloud`;
  **Custom Domains**, its own item in that menu, lists nothing. Checked on 2026-12-20 from the
  founder's screenshot of that page: that Cloud URL, and *Never deployed*; Custom Domains listed
  nothing (his word).
- **If it fails:** remove the custom domain as canonical before step 4: the names guard allows
  production's bucket and app only on production's or dev's own host, so production would refuse
  its own.

### Step 2 — On dev, before the snapshot (announced: a deploy and writes on dev)

**2.1 Quiesce, and the freeze begins.** *Both.*
- **Do:** no campaign (set `DEV_DEPLOY_HOLD`, [`deploy-settings.md`](./deploy-settings.md) 2.4, so
  no merge deploys dev from here to step 5.7); imagery paused; tell anyone who curates that dev is
  frozen from the snapshot until production takes over (*The freeze*, above). Then, if it hasn't
  run (owed since #268's deploy; if unsure, run it), the link backfill, so the carried
  `auditBodyLinks` hold their actors. It pages itself, 200 links a page:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function auditLinks:backfillActors
  ```
- **Check**, on dev's dashboard or by the thread's read-only queries: no running `importRuns` row; no
  open `imageryAttempts`; `imageryIngestSeasons.emailQueue` empty; `bodyLibraryQueue` and
  `bodyGeoMarkQueue` drained; no `waterBodies.unmergeActionId`; no `corpusTaskJobRuns` row
  mid-phase; no live geo-mark lease; no `groupMail` row `pending`. The census (step 2.6) checks the
  same eight in the snapshot and names any it finds.
- **The corpus repair's row isn't met by waiting.** The hourly Corpus repair job
  (`corpusTaskJobs:repair`) takes about ten days to lap the corpus, so its `corpusTaskJobRuns` row
  almost always reads not done. On 2026-12-20 it was met by running the same job by hand on dev,
  again each time its answer's `lap` read `done: false`, until the lap finished, then taking the
  snapshot (step 2.5) before the job's next hourly tick:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function corpusTaskJobs:repair
  ```
- **If it fails:** wait for what's running to finish, or stop it from Machinery, and check again.

**2.2 The clean-up.** *Founder.*
- **Do:** delete dev's orphan tables `bodyGeoIndexState` and `follows`, and the dead components
  `geospatial` and `adminAreasGeo`. Not `cronDayCounts` or `geometryWalks`: both are live.
- **Check:** the dashboard lists neither table nor either component.
- **If it fails:** the filter refuses `_components/` anyway; nothing goes on until they're gone.

**2.3 Clear the Inbox seed.** *Thread.*
- **Do:** run this, again each time it answers `done: false` (each call clears what fits in one
  transaction, and one waiting on a photo says so):
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function inboxSeed:clear
  ```
- **Check:** it answers `done: true`; no seed profile is left, and no corpus-target audit row is
  `via: seed-inbox`. Then wait a few minutes before the snapshot (step 2.5): the clear queues
  its geometry and library writes, which finish on their own, and the snapshot should hold the
  settled rows.
- **Known leftover** (2026-12-20): the clear left rows pointing at the sample lakes it deleted:
  `bodyWeatherCells` rows for those lakes, and one put-in naming a deleted sample bay in its
  `subAreaId`. On the day they were deleted (the cells) and unset (the put-in's `subAreaId`) by
  hand on dev's dashboard before the snapshot. Until the clear does it itself (owed, the roadmap's
  B07 entry), look for both after it answers `done: true`.
- **If it fails:** run it again; it removes what's left.

**2.4 Experiments out.** *Founder, the thread listing.*
- **Do:** delete test invoices and rates, test `seasonFieldDates`, imagery resets and pass overrides,
  and names that say "Test"; leave the newest `seasonWatchSettings` version as the one that governs.
- **Check:** the thread's list comes back empty.
- **If it fails:** a stray row carries to production; delete it there after step 4, by hand.

**2.5 The snapshot.** *Founder.* The freeze starts here: nobody curates on dev until step 4.3.
- **Do:** the export of dev, read-only and without file storage:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data export-data -- --tier dev --deployment agile-bee-397 --out "$CUTOVER/dev.zip"
  ```
- **Check:** it names dev as the deployment read, and `ls -l "$CUTOVER"` shows `dev.zip`, not empty.
- **If it fails:** a `dev.partial.zip` left by a stopped run stops the next one, named: delete it
  and take the snapshot again. The filter stops on `_storage/` and `_components/`, so a snapshot
  holding either is refused at step 2.6, never seeded.

**2.6 The census, over the snapshot.** *Thread, the founder deciding.*
- **Do:** set the block's first two lines: `FOUNDER_ID` to the founder's profile id, and
  `REPOINT_IDS` to the profile ids he re-points, comma-separated (empty when there are none).
  Without `FOUNDER_ID` the command stops before it runs:
  ```sh
  FOUNDER_ID=
  REPOINT_IDS=
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data census -- --snapshot "$CUTOVER/dev.zip" --founder "${FOUNDER_ID:?set FOUNDER_ID first}" --repoint "$REPOINT_IDS"
  ```
- **Check:** exit 0. Every profile reference is the founder's or one he re-points.
- **If it fails** (exit 2): it lists every unknown id, every field naming a row that won't cross,
  and every quiesce condition the snapshot shows, each with how to settle it, in one message. The
  founder decides each. Accepting a loss is a flag on **both** this command and step 3.1's:
  `--leave-staff-drawings` (an uncarried admin's or moderator's drawing stays on dev),
  `--leave-incomplete-audit` (an audit snapshot missing a part that dev lacks too), or
  `--clean-references` (a reference the rulings treat on a refresh alone, treated as a refresh
  does). A fix on dev means steps 2.5 and 2.6 again, with the old `dev.zip` deleted first
  (`rm "$CUTOVER/dev.zip"`; nothing overwrites a file).

### Step 3 — The seed (before the first deploy)

**3.1 Build the seed.** *Thread.*
- **Do**, with the subject of the founder's user on production's Clerk (step 1.1) and any flag
  step 2.6 settled on. Set the block's first three lines: `FOUNDER_ID` and `REPOINT_IDS` as at
  step 2.6, and `FOUNDER_CLERK` to that subject. Without `FOUNDER_ID` or `FOUNDER_CLERK` the
  command stops before it runs:
  ```sh
  FOUNDER_ID=
  REPOINT_IDS=
  FOUNDER_CLERK=
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data seed -- --snapshot "$CUTOVER/dev.zip" --out "$CUTOVER/seed.zip" --founder "${FOUNDER_ID:?set FOUNDER_ID first}" --repoint "$REPOINT_IDS" --founder-clerk "${FOUNDER_CLERK:?set FOUNDER_CLERK first}" --target-empty
  ```
- **Check:** exit 0; it prints counts only.
- **If it fails:** it stops on what the census reports, every finding in one message; back to 2.6.
  `--target-empty` without `--founder-clerk` stops too.

**3.2 Import it into the empty production.** *Founder.*
- **Do:**
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data import-data -- --tier production --deployment diligent-guanaco-965 --file "$CUTOVER/seed.zip"
  ```
  It first prints what it is about to import (the deployment, the file, its tables and rows) and how
  many tables production lists now (none). It takes only a seed, and only into empty tables.
- **Check:** its last line is `imported into prod deployment diligent-guanaco-965: … documents
  added`. Production has no functions yet, so no cron runs.
- **If it fails:** **first, production's dashboard: no import in progress** (above); wait for any to
  end. Then read what it said: *The import ended, and production is still empty* means fix what it
  named and run it again; production listing tables means `empty-production` first (the table's
  second row). The fallback, if the edited ZIP is ever refused for good, is the plan's §3.3 step 5.

**3.3 Verify, before the first deploy.** *Thread.*
- **Do:** export production (the one full export of it, of a database that holds only the seed,
  before any user), then compare:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data export-data -- --tier production --deployment diligent-guanaco-965 --out "$CUTOVER/prod.zip"
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data verify -- --expected "$CUTOVER/seed.zip" --actual "$CUTOVER/prod.zip"
  ```
- **Check:** the export names production as the deployment read; `verify` exits 0: every table's
  rows, ids, creation times, content and number match, so every table the seed left empty is
  empty.
- **If it fails** (exit 1): it names each difference. Nothing has deployed: empty production (the
  table's second row, the dashboard check first) and import again, or stop and decide with the
  thread.

**3.4 The Inbox seed back on dev.** *Thread.* Only now, with the seed file written and imported: the
census and the seed require it cleared, and its rows are dev's test data.
- **Do**, from the repository: `scripts/seed-inbox` isn't a `deployment-data` command, since it files
  each sample through the app's own functions as an admin. It opens the deployment
  `packages/convex/.env.local` names, asks it for its tier and name before its first call, refuses
  anything but dev, and keeps every call on that answer (it never takes `--prod`: it acts as a
  person). Set
  `ADMIN_CLERK_ID` on the block's first line to an admin's Clerk user id on dev; left empty, the
  seed stops before it runs:
  ```sh
  ADMIN_CLERK_ID=
  cd "$GLI_REPO"
  CONVEX_RUN_AS="${ADMIN_CLERK_ID:?set ADMIN_CLERK_ID first}" pnpm --filter @skating/seed-inbox seed --apply
  cd "$CUTOVER"
  ```
- **Check:** its last line reads `failed 0`.
- **If it fails:** run it again; it files only what's missing.

### Step 4 — The first deploy, and the one-offs after it

**4.1 Dev hands over the shared data, in one change.** *Founder.* In the same sitting as step 3.2
(*The freeze*).
- **Do:** first, on dev's dashboard, three secrets, which `set-variables` refuses: `FLY_API_TOKEN`
  to dev's app's deploy token, and `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` to the R2 token
  made for dev's Convex, scoped to dev's bucket alone (both from step 1.3). `R2_ENDPOINT` stays: it
  is the same account. They go on **before** the names, so dev's own app and bucket already have
  their keys the moment dev is pointed at them. In the minute between, dev still names production's
  app and bucket while holding dev's keys; only imagery's own jobs call R2 or Fly with them
  (`packages/convex/convex/imageryLive.ts`), and imagery is paused through the freeze, so nothing
  cuts, lists or writes. Then dev's own bucket name, app name, and the image's ref in dev's own
  app's registry (step 1.3) at the three prompts, nothing on the command line:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data set-variables -- --tier dev --deployment agile-bee-397 --set R2_BUCKET --set FLY_APP --set FLY_IMAGE
  ```
  No deploy is needed. (On the day the same change also unset dev's switch, deleted since.)
- **Check:** it ends by listing the names: all three set. Then
  `pnpm --dir "$GLI_REPO" --filter @skating/deployment-data preflight -- --tier dev --deployment agile-bee-397`
  passes and now requires both names. On dev's Health, the production-only crons read *not run
  here* from their next tick. Dev's own keys are not proven by a cut: the imagery jobs are marked
  `runsOn: 'production'` (`packages/convex/convex/cronJobs.ts`), so dev never cuts once it has
  handed over, and a press there is skipped the same way (`cronRuns.ts`'s `skipsHere`). Nothing
  uses them until dev is meant to cut again.
- **If it fails:** a change is made whole or not at all. Until both names are set, dev's imagery is
  off by name, never production's. If dev is ever made to cut and is refused with an R2 error, the keys
  on dev's dashboard are wrong for dev's bucket: make a new token scoped to it and set both again.
  Never put a key for production's bucket back on dev: the names guard refuses production's bucket
  by name, but a key that can write it is the risk this step removes.
- **What changes for dev's summer aerial builds:** from here a build run without `--prod` is
  refused while `scripts/aerial/.env.local` names production's imagery, an unset `FLY_APP`
  included (it means `skating-imagery`). Before the next build on dev, set `R2_BUCKET` and
  `FLY_APP` there to the bucket and app step 1.3 made for dev; a build on production takes `--prod`
  and keeps `skating-imagery` (`scripts/aerial/README.md`, the target).

**4.2 Wait for dev's imagery leases.** *Thread.*
- **Do:** wait. A pump run or index build already going keeps the settings it started with, for as
  long as an action lives (30 minutes measured).
- **Check:** on dev's dashboard, table `imageryPump`: both rows, `pump` and `index`, show
  `runningUntil` in the past; Machinery › Imagery shows no pump or index run going.
- **If it fails:** wait longer and check again. Never step 4.3 before this checks out.

**4.3 The first production deploy.** *Founder approves.* Before anything changes on Vercel: this
run creates the `production` branch, and on 2026-12-21 Vercel refused to track a `production` branch
that didn't exist yet.
- **Do:** [`deploy-settings.md`](./deploy-settings.md) steps 4.2 and 4.3: switch production on,
  start **Deploy production** with **Accept index changes on large tables** ticked, approve it.
  Production holds the seed, so its first deploy builds every index on it, and Convex stops a push
  that adds an index to a large table unless the run says to wait while it backfills: on
  2026-12-21, run with the box unticked, Convex stopped the push at the indexes on the weather
  archive (about 135,000 rows). With the box ticked the run waits for them.
- **Check:** the summary reads *Backend deployed*, then *Created the `production` branch*. Nothing
  serves the branch yet: `skate.report` still serves dev's build until step 4.4. The freeze ends here: curation and campaigns now happen on production, and
  imagery resumes there at step 5.1.
- **Look:** that the gate's summary says this is the first deploy from here (production's backend
  holds no functions yet, so it gives no commit, and there is no `production` branch to measure
  against; that's expected the first time) and that the next run measures against the backend's
  own commit.
- **If it fails:** Convex applies a push only once it completes, so a failed first run changed
  nothing on production: start again as a new run (**Run workflow**), never **Re-run failed
  jobs**. Otherwise the checklist's table, *When something goes wrong*. If creating the branch is
  refused (*GitHub answered 403* or *422*), the summary gives the command that creates it by hand;
  run it. If `gh` is refused too, its sign-in may lack the `workflow` scope: `gh auth status` lists
  the scopes (it never prints the token), and `gh auth refresh -s workflow` adds it.

**4.4 Vercel: the branches, the addresses, production's variables, then its build.** *Founder.*
Right after step 4.3, which created the `production` branch.
- **First:** [`deploy-settings.md`](./deploy-settings.md) step 3.5 is done (Vercel Authentication
  off), or dev's address would sit behind a Vercel sign-in once it serves from Preview. Compare the
  two environments' variable names, so Preview holds every name dev's address will need once it
  serves from Preview. On Vercel's dashboard: **Settings** → **Environment Variables**, filtered to
  **Preview**, then to **Production** (names are shown; leave values hidden). Every name the
  Production list shows, Preview shows too, with dev's values; add any it lacks. The CLI is the
  other way, names only, but no checkout is linked to the Vercel project, so `vercel env ls` asks to
  sign in and link the folder first:
  ```sh
  pnpm dlx vercel env ls preview --scope teagan-atwaters-projects
  pnpm dlx vercel env ls production --scope teagan-atwaters-projects
  ```
- **Do**, in this order ([`deploy-settings.md`](./deploy-settings.md) step 4.4 has the screens):
  1. Production's branch tracking to `production`. It builds nothing by itself.
  2. Dev's address to Preview, on branch `dev`, and right after, a deployment of that branch
     created by hand on Vercel's **Deployments** page, which builds it for Preview with Preview's
     variables (dev's deploys are held, so nothing else will).
  3. The site's two addresses on **Domains**: `skate.report` to Production, and `www.skate.report` a
     `308` redirect to it, the other way round from before: on 2026-12-19 `https://skate.report`
     answered `308` to `https://www.skate.report`.
  4. **Settings** → **Environment Variables**, the **Production** environment: production's Convex
     and Clerk values; its archive URLs, `VITE_PMTILES_URL` and `VITE_BATHYMETRY_PMTILES_URL` on
     `https://tiles.gliapp.co`, `VITE_NAIP_PMTILES_URL` and `VITE_IMAGERY_ARCHIVE_URL` on
     `https://imagery.gliapp.co` (step 1.1), each archive with the key it has on the bucket's
     `r2.dev` address; and `VITE_POSTHOG_KEY` from **production's own** PostHog project, the
     project whose id is production's `POSTHOG_PROJECT_ID`. The archive URLs are plain config, not
     secrets. Production sets no `VITE_WORLD_PMTILES_URL` (2026-12-21): unset, the map draws the
     regional archive alone, which ends at its edge, with no world overview beneath it
     (`apps/web/src/lib/waterMap.ts`). The URLs set here must already pass step 1.1's check.
     Preview keeps dev's values, the `r2.dev` addresses.
  5. A deployment of `production` created by hand on **Deployments**: it builds for Production with
     Production's variables.
- **Check:** the two lists match by name; dev's address loads dev from the Preview build just made,
  and its network tab shows Convex `agile-bee-397` and dev's Clerk instance. `skate.report` loads
  the `production` build, and the thread reads its network tab: Convex is `diligent-guanaco-965`,
  Clerk is the production instance, PostHog's token is production's. The site's two addresses,
  from a terminal:
  ```sh
  curl -sI https://www.skate.report
  curl -sI https://skate.report
  ```
  The first answers `308` with `location: https://skate.report/`; the second answers `200`. (Step
  5.7 checks dev's address again, after dev's first deploy since the hold.)
- **If it fails:** move dev's address back first. A Production variable left at dev's value would
  point `skate.report` at dev; a PostHog token from another project would keep a deleted account's
  analytics where the deletion never asks. A variable changed after a build reaches the website only
  in a new build: deploy-settings, *When something goes wrong*, says how to make one.

**4.5 The rebuilds.** *Thread, with the founder's word for each.*
- **Do**, against production, in this order. First the corpus's cells, about 10 minutes. This one
  isn't `run-function`: `waterBodies:backfillCells` does one page of bodies a call, and the corpus
  takes hundreds, so the ETL's command walks it, keeps its run row, and asks the deployment that
  answers for its tier and name before it writes, refusing anything but this project's production
  (`diligent-guanaco-965`). It refuses, too, unless production's first deploy carried the code that
  answers its own name (main once B07-6 has merged): a production too old to give one can't be
  told from another project's. It finds production by `--prod`, so run the deploy-key check above
  first, then from the repository:
  ```sh
  cd "$GLI_REPO"
  pnpm --filter @skating/etl backfill-cells --prod
  cd "$CUTOVER"
  ```
  Then each of these, one at a time, reading each result: set `FUNCTION_NAME` on the block's
  first line to the function's name (left empty, it stops before it runs):
  ```sh
  FUNCTION_NAME=
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function "${FUNCTION_NAME:?set FUNCTION_NAME first}"
  ```
  `bodyLibrary:backfillAll` and `bodyLibrary:repairDrift`; `waterBodies:sweepAllBodySummaries`;
  `corpusTaskJobs:repair`; the People backfills, started by `peopleJobs:backfillRows` alone; and,
  for the founder's row,
  `profiles:backfillContributionCounts` and `reputation:backfillReputation` (each a page of 50,
  so one call covers it: it answers `isDone: true`); and `profileNameBackfill:backfill`, the name's
  two parts on the founder's row (D476: one call pages itself to the end, and it writes nothing when
  dev's snapshot already carried them), then `profileNameBackfill:countUnfinished` until it reads
  `unfinished: 0`. It exists on production only once production runs a build
  that has it; if the cutover gets here first, it is run after the production deploy that brings
  it (*Schema changes*, above). Not `bodyGeo:backfillMapRows`: the map rows carry.
- **Three answer at once and finish on their own**, on the server, scheduling their next pass
  themselves; never start one again to hurry it, since a second start begins a new run:
  - `bodyLibrary:backfillAll` answers `done: false` after its first pages and goes on, about 27
    minutes for the corpus. Production's logs show `bodyLibrary.backfillAll: … refreshed; resuming
    from …` for each run; it has finished when those lines stop and the Bodies library's count holds
    still.
  - `peopleJobs:backfillRows` chains the rest of People's backfills itself: flag subjects, undo
    chains, verdicts, then withdrawals. It has finished when `peopleJobs:preparation` (a
    `run-function` call, as above) answers `ready: true`, and People stops reading *pending*.
  - `erasureHolds:backfill` (step 4.6) pages itself too: see there.
- **Check:** `backfill-cells` prints `[cells] the deployment that answered says it is production`
  before its first write, and production's Machinery shows a *prominence and map cells* run that
  started just now, while dev's Machinery shows none. Each `run-function` opens with production as
  the deployment that answered and prints its result. People stops reading *pending*; the Bodies
  library's count settles.
- **If it fails:** each is safe to run again. A `backfill-cells` that reached dev instead (its run
  on dev's Machinery) changed only dev's own derived rows; run it again against production.

**4.6 The one-offs.** *Thread.* Each with `run-function` against production, as at step 4.5.
- **Do:**
  - `erasureHolds:backfill`, **once**. It answers after its first pass and schedules the rest
    itself; calling it again starts a new run over the old one. It has finished when its row in
    `erasureHoldBackfill` on production's dashboard reads `done: true`, and production's logs show
    `erasureHolds.backfill: run … done`.
  - `inboxItems:backfill`, **always**, once. The seed leaves the backfill's done record
    (`inboxJobRuns`) on dev, so production has none, and its Inbox reads *Still being prepared*
    until production's own run finishes. It schedules its next pass itself until its last phase is done; it is safe to
    run again (on 2026-12-21 it ran through every phase and answered `done: true`, `failed: 0`).
  - `ledger:seedRates` only if no rates carried. It takes the founder's handle and the rates as
    `--args` (it seeds nothing without them), and refuses a profile without ledger editing and more
    than ten rates in one call. Set `HANDLE` and `RATES` (a JSON array of rates, each with its
    `meter`, `kind` and `effectiveDay`, as `ledger.ts`'s `rateFields` lists) on the block's first
    two lines; left empty, it stops before it runs:
    ```sh
    HANDLE=
    RATES=
    pnpm --dir "$GLI_REPO" --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function ledger:seedRates --args "{\"username\":\"${HANDLE:?set HANDLE first}\",\"rates\":${RATES:?set RATES first}}"
    ```
  - Confirm on production's dashboard that the ledger grant carried on the founder's profile row.
    **Never** `ledgerMeters:backfillFly`.
- **Check:** each answers as above; Privacy's *Held back* is read at step 5.1, once someone can
  sign in, and so is the Inbox.
- **If it fails:** `inboxItems:backfill` and `ledger:seedRates` can be run again; a failed
  `erasureHolds:backfill` run is started again with one call.

### Step 5 — People and services, and last

**5.1 The founder's first sign-in.** *Both.*
- **Do:** the founder signs in on production; his row is re-pointed before he accepts the terms; he
  reaches the console. Then, in this order, the steps nobody could take before anyone could sign in:
  - **resume imagery first**, on Machinery › Imagery: the pause carried from dev, and only
    production's console can lift it;
  - People reads no *pending* (step 4.5's People backfills), and Privacy's *Held back* stops reading
    *Not counted yet* (`erasureHolds:backfill`);
  - his Cost Ledger editor grant shows (it carried on his row).

  Then Matt, who can't sign up on his own while sign-up is restricted (until step 5.5): the founder
  lets him past the restriction first, the way the founder's own user was made: Matt's user made
  from production's Clerk dashboard by his address, and Matt then **signs in** with a code; a
  signed-in account with no profile goes through onboarding, which makes it, as a new sign-up's
  does (`apps/web/src/routes/onboarding.tsx`). Clerk's
  invitation or allowlist would also let him past, but the app's sign-up form takes no invitation
  link, so whether an invitation completes there is not confirmed. Once he is in, he is made admin.
- **Check:** Machinery › Imagery reads running; the console's People lists both, the founder
  holding his carried history.
- **If it fails:** the thread re-points the row by hand (the plan's §2.4) before any acceptance.

**5.2 Sign-in codes on production.** *Both.* B08 §15 on the production instance: the settings; the
`email.created` subscription with Clerk's delivery still on; each code email arriving twice, ours a
`sentEmails` row `accepted`; then Clerk's delivery off one template at a time. The templates are
on Clerk's dashboard at `https://dashboard.clerk.com/~/customization/email` (the instance switcher
on the production instance), and each has its own **Delivered by Clerk** switch.
- **If it fails:** Clerk's delivery stays on; nobody is locked out.

**5.3 Resend, and the group address moved.** *Founder.* Production's keys, senders, support address
and both webhook endpoints are in place since step 1.4; what moves today is the group's member
address, which one deployment holds at a time.
- **Do:** first, on Resend's **Webhooks** page, production's endpoint (`…/resend-inbound` on
  `diligent-guanaco-965.convex.site`) reads enabled; if Resend disabled it while production answered
  nothing, enable it again (and if its signing secret changed, replace `RESEND_WEBHOOK_SECRET` on
  production's dashboard). Then `GROUP_MEMBER_EMAIL` set on production (the address at its prompt)
  and then unset on dev:
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data set-variables -- --tier production --deployment diligent-guanaco-965 --set GROUP_MEMBER_EMAIL
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data set-variables -- --tier dev --deployment agile-bee-397 --unset GROUP_MEMBER_EMAIL
  ```
  In that order: both endpoints receive every email, and each archives mail to the member address
  only while it holds it (`packages/convex/convex/lib/supportInboundRoute.ts`). Set on production
  first, a message in the seconds between is archived on both, and dev's copy stays on dev; unset on
  dev first, a message in between is acknowledged by both with nothing stored, and lost.
- **The gap, accepted** (*the founder's ruling, 2026-12-18*): the group archive was carried once, from
  the snapshot (step 2.5), and dev holds the member address until here, so a group message that
  arrives in between is archived on dev only and never reaches production. Nothing is live and
  nobody is writing to Gli yet, so the steps stay as they are.
- **Check:** each ends by listing the names; a test mail to `support@skate.report` becomes a ticket
  on production, not dev.
- **If it fails:** set `GROUP_MEMBER_EMAIL` on dev again (then unset it on production); nothing is
  lost while dev holds it.

**5.4 Tiles, the map's lettering, Sentry, PostHog, Google, Strava.** *Founder.* The tiles on
`tiles.gliapp.co` and the imagery on `imagery.gliapp.co`, checked in the browser only (both
addresses answered each origin's ranged request with a `206`, its `content-range` and the origin's
allow line at step 1.1, and the website was built with them at step 4.4): in `skate.report`'s
network tab the basemap's, the bands' and the world map's `.pmtiles` requests go to
`tiles.gliapp.co`, the summer aerial's and the winter imagery's to `imagery.gliapp.co`, and the map
draws. Sentry and PostHog tagged by environment and
release. Since step 4.4 dev's website builds as Vercel's `preview` environment, so dev's analytics
events carry the environment `preview` where they said `production` (`apps/web/vite.config.ts`,
`apps/web/src/lib/env.ts`). Sentry reads the same value since the launch follow-ups
(`apps/web/src/lib/sentryOptions.ts`), on the browser and the server: `production` from
`skate.report`, `preview` from dev's website (and a pull request's preview), `development` from a
local server; before that, every event said `production`, a local one included. Each Vercel
build's events already carry its release, the commit, from the Sentry Vite plugin (seen on
`skating-web`'s events before the change). Check in Sentry: an event from each site shows its own
environment. Google's verification submitted
(`docs/google-oauth-verification.md`).
- **Strava, moved to production** (*the founder's choice, 2026-12-20*). On Strava's API settings
  page (`https://www.strava.com/settings/api`), **Authorization Callback Domain** to
  `diligent-guanaco-965.convex.site`, production's own host: a connect sends Strava back to
  `/strava/callback` on the deployment that started it (`stravaAuthorizeUrl` in
  `packages/convex/convex/strava.ts`). From then on dev's Strava connect can't complete (accepted).
  Then dev's two names off, in one change (`set-variables` unsets a secret, though it won't set
  one):
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data set-variables -- --tier dev --deployment agile-bee-397 --unset STRAVA_CLIENT_ID --unset STRAVA_CLIENT_SECRET
  ```
  Unset, dev turns Strava off cleanly: **Settings** → **Reports and tracks** → **Connected
  accounts** reads *Strava uploads aren’t available yet.* with no connect, a push answers that
  Strava isn't configured, and a connection made on dev stays stored there, unused. Left set, a
  connect on dev would reach Strava and be refused there for its return address.
  - **Check**, on production: **Settings** → **Reports and tracks** → **Connected accounts** →
    *Connect with Strava*, approve on Strava, and the row comes back connected with *Powered by
    Strava*. That connect counts one athlete toward the app's cap.
  - **If it fails:** the callback domain reads exactly `diligent-guanaco-965.convex.site`, with no
    scheme or path, and production's preflight lists both Strava names set.
  - **Owed:** the app's athlete cap is 10 (lifted from 1 on 2026-09-20); the founder asks Strava to
    raise it before many people connect.
- **The map's lettering files on our own storage** (the founder's call, 2026-12-17), **in Saira
  since 2026-12-21** (D483). The website's map draws its labels from glyph files in
  `skating-basemap` under `fonts/20261221/`, served at `tiles.gliapp.co` (`GLYPHS_URL` in
  `apps/web/src/lib/mapFonts.ts`): `Saira Regular`, `Saira Medium` and `Saira Italic`, cut by
  `scripts/basemap/glyphs/cut.sh` (`scripts/basemap/README.md` §4), each falling back to Noto Sans
  letter by letter inside the same files, and `Noto Sans Devanagari Regular v1` as Protomaps cut
  it. 1,024 files of `application/x-protobuf` and both licenses, `Saira-OFL.txt` and
  `Noto-OFL.txt`, about 25 MB, uploaded with `scripts/basemap/glyphs/upload.sh`, which only adds.
  `node scripts/basemap/glyphs/check.mjs` read back every file against the digests in
  `mapFonts.ts`, and a ranged request from each of `skate.report`, dev's address and
  `http://localhost:3000` answered `206` with that origin's allow line (2026-12-21). The Noto
  folder below stays where it is; a deployment still on the old build reads it.
- **The first copy, in Noto** (`fonts/20261220/`). The map loaded its lettering from Protomaps'
  GitHub Pages before. **Uploaded 2026-12-20** (US Eastern; 2026-12-21 UTC, the folder
  named for the Eastern day), with the `cf` CLI: Protomaps'
  `basemaps-assets` repository's `fonts/` folder at commit `028c18f`, unchanged, four stacks of 256
  range files each (`Noto Sans Regular`, `Noto Sans Medium`, `Noto Sans Italic`,
  `Noto Sans Devanagari Regular v1`), 1,024 files of `application/x-protobuf` and the fonts'
  license, `OFL.txt` (SIL Open Font License 1.1, which asks that the license travel with the
  files; nothing on screen is owed), about 18 MB. Nothing else in the bucket was touched. All
  deployments read the one address: the bucket's allowed origins (step 1.1) already name
  `skate.report`, `www.skate.report`, dev's address and `http://localhost:3000`, and the website's
  content policy names `tiles.gliapp.co` on dev too, where the archives come from the `r2.dev`
  address instead.
  - **Not covered:** an origin the bucket doesn't list, so a pull request's preview address and
    Storybook's `http://localhost:6006` draw the map without lettering (their archives already
    don't load there). The objects carry no `Cache-Control` (the `cf` CLI sets a content type
    only), so browsers fall back to their own heuristics and Cloudflare's edge doesn't cache them
    (`cf-cache-status: DYNAMIC`, like the archives). The dated folder makes a long cache safe to
    add later; a new copy goes under a new date, never over this one.
  - The mobile app and the map's sprites still load from Protomaps' GitHub Pages
    (`apps/mobile/src/lib/waterMap.ts`, `SPRITE_BASE`).
- **Check:** in `skate.report`'s network tab, the map's `.pbf` font requests go to
  `tiles.gliapp.co/fonts/20261221/`, and the labels draw in Saira. From outside, before each pull
  request merged (2026-12-20 for Noto, 2026-12-21 for Saira), a ranged request for a file of each
  stack with each allowed origin answered `206` with that origin's allow line, and every file read
  back byte for byte as recorded.

**5.5 The last check, then the doors open.** *Thread, then the founder.*
- **Do:**
  ```sh
  pnpm --dir "$GLI_REPO" --filter @skating/deployment-data preflight -- --tier production --deployment diligent-guanaco-965 --launch
  ```
  Then bot protection, before anything opens. From outside, Clerk's public settings say whether
  the legacy protection is off and whether Protect's script loads (step 1.1). The block reads
  production's; for dev's, set `CLERK_HOST` on its first line to dev's Frontend API host and paste
  it again. It sends nothing but the read:
  ```sh
  CLERK_HOST=clerk.skate.report
  curl -s "https://${CLERK_HOST:?set CLERK_HOST first}/v1/environment" | node -e 'let s="";process.stdin.on("data",(d)=>{s+=d}).on("end",()=>{let j={};try{j=JSON.parse(s)}catch{console.log("Clerk did not say");return}const legacy=j.user_settings?.sign_up?.captcha_enabled;console.log(legacy===false?"legacy captcha: off":legacy===true?"legacy captcha: on":"legacy captcha: Clerk did not say");const loaders=Array.isArray(j.protect_config?.loaders)?j.protect_config.loaders:[];console.log(loaders.some((l)=>String(l?.attributes?.src??"").startsWith("https://cdn.protect.clerk.com/"))?"Protect: loaded":"Protect: not loaded")})'
  ```
  It must print `legacy captcha: off` and `Protect: loaded`, as both instances did on 2026-12-20.
  Neither line says the challenge is on, so the founder also opens production's **Protect** →
  **Protections** and sees **Challenge suspicious sign-ups** on. While a line reads otherwise,
  Clerk doesn't say, or the dashboard doesn't show it on, sign-up stays Restricted.
  Only once the preflight passes, the read prints both lines and the dashboard shows the challenge
  on, the last action: the founder lifts the sign-up restriction on the production Clerk instance
  (sign-up mode from Restricted to Public). That is the opening: until
  now the website has served production since step 4.4, but nobody could sign up.
- **Check:** the preflight exits 0; then a new address can sign up on `skate.report`, and a
  sign-up with an address that already has an account reaches a code step that says nothing false
  (while sign-up was Restricted, both got the closed line). Then Apple's relay, by hand: sign up
  with Apple choosing *Hide My Email*, sign out, and ask the sign-in card for a code at that hidden
  address. What the code arriving proves depends on who sent it. If production's Clerk hands its
  sign-in code to our templates (step 5.2: the `email.created` webhook, with Clerk's own delivery
  off for that template), it comes from `AUTH_FROM_EMAIL` and proves the root domain's pair
  (`skate.report` and `send.skate.report`) among the relay's sources (step 1.1); if Clerk's own
  delivery is still on for it, Clerk sends it from its `clkmail.skate.report` source and it proves
  nothing about ours. `updates.` and `post.` are proven when a notification and a group mail first
  reach a hidden address.
- **Owed, by hand, not a gate** (the founder, 2026-12-20: he has no commercial VPN): one sign-up
  that Clerk challenges, made on dev at any time, or on production. Nobody has made it yet. In a
  clean browser profile, connected through a commercial VPN or through Tor Browser (free; Clerk's
  docs name Tor among the connections it challenges), sign up with a fresh address. The challenge
  should appear, the sign-up should complete after it, and Clerk's **Application Logs** should show
  `protect.sign_up.challenged` for that sign-up. Clerk challenges only sign-ups that look suspicious
  (automated, or through a VPN, Tor or a proxy), never a sign-in, and never one made with a Testing
  Token, so the test is made by hand in a real browser. On production while sign-up is Restricted,
  the fresh address goes on Clerk's allowlist first and comes off after; whether an allowlisted
  address completes our sign-up form isn't confirmed (as with Matt's invitation, step 5.1).
- **If it fails:** the preflight names what's still owed by launch; the restriction stays until it
  passes. The challenge off in the dashboard, or `Protect: not loaded`: turn on **Challenge
  suspicious sign-ups** (step 1.1) and read again. `legacy captcha: on` shouldn't happen, since
  Clerk has no way back to the legacy protection once updated; find out why before opening. The
  restriction stays until all three hold.
  The challenge test failing looks like this: the sign-up stalls with no challenge shown (after a
  right code the card says *We couldn’t confirm you’re a person*, and Sentry gets a warning that
  Clerk required its bot check and the page could not show it), or no `protect.sign_up.challenged`
  entry is logged. Either is a fault to find and fix in our form or in Clerk's settings; it doesn't
  hold the opening, since the test isn't a gate.

**5.6 Delete every ZIP.** *Founder, the thread checking.* `dev.zip`, `seed.zip` and `prod.zip` each
hold everyone's data, and so does any partial file a stopped run left beside them
(`dev.partial.zip`, `prod.partial.zip`, `seed.zip.partial`).
- **Do:** not to the Trash: the files go for good.
  ```sh
  cd "$GLI_REPO"
  rm -rf "$CUTOVER"
  ```
- **Check:**
  ```sh
  ls "$CUTOVER"
  find ~ \( -name dev.zip -o -name seed.zip -o -name prod.zip -o -name '*.partial.zip' -o -name '*.zip.partial' \) -print
  git status --ignored --short | grep '\.zip$'
  ```
  The first answers *No such file or directory*; the other two print nothing (a copy made by hand
  would show).
- **If it fails:** delete each path `find` lists, and check again. A backup tool that copied the
  folder (Time Machine, a synced folder) holds them too: delete them there.

**5.7 Dev's refresh, and the hold lifted.** *Founder.*
- **Do:** `DEPLOY_DEV` must be on ([`deploy-settings.md`](./deploy-settings.md) Part 2). Delete
  `DEV_DEPLOY_HOLD` and run **Deploy dev** by hand (deploy-settings 2.4); then deploy-settings 5.1,
  5.2 and 5.4 (dev's key widened and production's read key, the token, `REFRESH_DEV`), and press
  **Refresh** on dev. The staff list (deploy-settings 5.3) comes after this first refresh, in the
  order that step gives.
- **Check:** the **Deploy dev** run's summary reads *Backend deployed*, and dev's address
  (`skating-app-eight.vercel.app`), checked first at step 4.4, still loads dev, now from that run's
  Preview build (its network tab: Convex is `agile-bee-397`, Clerk is dev's instance). The Refresh
  page shows the run done, each table counted before, copied and after.
- **Look**, on the first refresh: whether a run stopped by its time limit reads `job.status` as
  `cancelled` (the page then says *Canceled or out of time*) or as a failure; either is handled.
- **If it fails:** the table in *Refreshing dev from production* above.

**5.8 Dev's old imagery keys revoked.** *Founder, the thread checking.* Until step 4.1 dev's
Convex held an R2 token that can write `skating-imagery` and a Fly token for the `skating-imagery`
app. Once production holds its own (step 1.4) and dev its own (step 4.1), both can still write
production's bucket and start Machines on production's app, and nothing uses them.
- **Do:**
  - **R2, in this order.** The token dev's Convex used may be shared: on 2026-12-21 it was also
    the one production's cutter (the `skating-imagery` Fly app) used, and the one this Mac's
    loaders read the buckets with through their rclone remote. So nothing that holds it is left
    without a key of its own:
    1. A new token for the cutter, scoped to `skating-imagery` alone (Object Read & Write), staged
       on its Fly app, its values pasted on standard input, never on the command line:
       ```sh
       fly secrets import --stage --app skating-imagery
       ```
       *Staged* is the finished state for that app's secrets (`scripts/aerial/README.md`, the
       first of its rules).
    2. A new token for the loaders, on the same buckets the old one reached, put into the rclone
       remote the loaders use (each `mirror-r2.sh` names it); then read both buckets through
       rclone with it.
    3. Only then, on the Cloudflare dashboard → **R2** → **Manage API Tokens**, delete the old
       token, and read the buckets through rclone again.
  - **Fly:** list the app's tokens, then revoke dev's old one by its id: the token named
    `convex-dev-live-imagery` (expiring 2027-10-09), which dev's Convex used all along. Keep the
    `flyctl deploy token` made on 2026-12-20, expiring 2027-12-20: production's (step 1.4), or one
    named `production-convex` after a rerun. Both were seen in the app's list on 2026-12-20, names
    and dates only. Set `OLD_TOKEN_ID` on the second block's first line to the old token's id; left
    empty, nothing is revoked:
    ```sh
    fly tokens list --app skating-imagery
    ```
    ```sh
    OLD_TOKEN_ID=
    fly tokens revoke "${OLD_TOKEN_ID:?set OLD_TOKEN_ID first}"
    ```
- **Check:** `fly tokens list --app skating-imagery` shows `convex-dev-live-imagery` revoked and
  production's token not; Cloudflare's list no longer shows the deleted token, and rclone still
  reads both buckets. Production's next cut runs (Machinery › Imagery's attempt shows the cutter's
  own log), which proves the cutter's new key. Dev never cuts (step 4.1), so its keys wait.
- **If it fails:** a production cut refused by Fly or R2 means production's own token went instead:
  make a new one as at step 1.4 and set it on production's dashboard, then revoke the old one
  again.
- **As it went** (2026-12-21): done in the order above; the B07 plan's §3.8 records it.
  The cutter's own new key was proven that evening and the next morning (UTC), when it wrote its
  nothing-to-cut records to production's bucket.
- **Reading Fly's list:** `fly secrets list` dates a secret by when its name was first made, not
  when it was last set, so a re-staged secret keeps its old date.

After the cutover, B07's last pull request removed dev's temporary switch from the code (the plan's
§14).
