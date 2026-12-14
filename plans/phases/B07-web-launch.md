# Phase B07 — The web launch: production, kept apart from dev, without paying twice

*The web app opens to the public at `skate.report` on its own production backend, and dev keeps
working beside it without a second set of crons, fetches or curation.*

> **Status:** scoped 2026-12-13, not started. A draft from the founder's launch conversation of the
> same day; §1 records what he ruled there, and §12 his answers of 2026-12-14. No decision number
> is minted: §11 lists what this would decide, as *proposed*. The phone app is deferred to early
> 2027 and nothing here changes how it builds or ships (Phase B02 keeps that scope, unpushed).
> Phase B06 (support email and Feedback) is scoped beside this and builds in parallel.

Sources read: `CLAUDE.md`, `plans/README.md`, `docs/deployment-and-release.md` (the nine-step
cutover list), `05-accounts-and-credentials.md`, D35 D158 D227 D231 D248 D311 D355 D361 in
`01-decisions.md`, Q10 Q14 Q15, `08-legal-feasibility-checklist.md`, the roadmap's deferred
register, `backlog/admin-console-backlog.md` (its eight *before launch* rows), `backlog/web-push.md`,
the unpushed B02 store-launch doc, and in the code `crons.ts`, `cronJobs.ts`, `schema.ts`,
`lib/deployment.ts`, `lib/dailyThrottle.ts`, `geocode.ts`, `weather.ts`, `weatherArchive.ts`,
`profiles.ts`, `photos.ts`, `dataExport.ts`, `contentFlags.ts`, `googlePhotos.ts`, `strava.ts`,
`.github/workflows/ci.yml`, `apps/web/vercel.json` and `pnpm-workspace.yaml`. Vendor facts were
fetched 2026-12-13; §10 says which are confirmed and which are not.

---

## §1 — What the founder ruled

- **Web first.** The web app launches now; the phone app waits for the new year.
- **Name and domain.** The app is Gli, at `skate.report`, whose DNS stays on Vercel.
- **One writer.** Production alone fetches, cuts and curates; dev is refreshed from it (§2).
- **Production is seeded from a dev snapshot** of chosen tables, and is the only curator after.
- **Paid plans.** Convex Professional before the seed. Clerk Pro, for our own email templates.
  Resend Pro from the day `skate.report` starts receiving mail (ruled 2026-12-14 with B06, since
  received mail counts against the free daily cap), dropping back only if inbound is turned off.
- **Open signup** from the first day.
- **The home page** is a simple branded page with sign-in on it.
- **Tiles** move to `gliapp.co` on Cloudflare (for example `tiles.gliapp.co`).
- **Deploys.** Production by an approved GitHub workflow; dev automatically on merge to `main`.
- **Branded sign-in codes** at launch.
- **Legal.** Launch without the lawyer review (Q10 stays open); the terms and privacy notice were
  revised for launch on 2026-12-13.
- **Staff.** The founder and Matt carry over; Matt signs up in production and is re-pointed.
- **Web push** is the first follow-up after launch, not part of it.

## §2 — One writer, shared outputs

The cost the founder wants to avoid is running every fetch, cut and curation twice. The design:

- **Files** (basemap, bathymetry, imagery frames and their indexes) live once in R2 and are read
  by URL from both environments. Only production holds the keys that write them and the Fly token
  that cuts imagery.
- **Derived rows** (the corpus, the weather archive, imagery bookkeeping) are written by
  production alone. Dev gets them by importing a production snapshot.
- **People's content never crosses.** Reports, photos, profiles, tickets and consent records stay
  in the environment they were made in.
- **Curation happens on production only** once it exists. An import overwrites dev's copy.

### §2.1 — The table ruling

Every table in `schema.ts` (about 150) gets one of three rulings, recorded in the code beside the
schema and checked by a guard so a new table cannot ship without one:

- **carry**: derived or curated; seeded into production and refreshed into dev.
- **rebuild**: derived, and cheaper or safer to recompute than to copy.
- **leave**: people's content and anything environment-specific; never copied.

The ruling is the first piece of work, because the seed, the refresh and the dev banner all read
it. Staff profile rows are the one exception inside *leave*: the founder's and Matt's rows carry
with their ids intact, and `profiles.clerkUserId` is re-pointed by hand to their new production
Clerk ids.

### §2.2 — The proof before the seed

Whether a snapshot can be imported for chosen tables only, with ids preserved, is not confirmed.
Before anything touches production, the filtered export and import run end to end on a throwaway
local backend, including a table at the size of the largest carried one. If filtering is not
possible, the fallback is a full import followed by deleting the *leave* tables before the
deployment is opened to anyone.

### §2.3 — The tier and the off-switch

- **A tier variable.** Each deployment states whether it is production or dev, replacing the URL
  check in `lib/deployment.ts`. A build or a function that cannot tell which it is refuses to run.
- **Crons that fetch or spend are off on dev.** The registry in `cronJobs.ts` gains a per-job mark
  for "production only", and dev skips those. A guard fails when a job has no mark.
- **Dev never holds** the Fly token, the R2 write keys or the paid API keys it no longer needs.

## §3 — Standing up production

In order, each step checked before the next:

1. Convex Professional on the team.
2. Clerk production instance on `skate.report`: email code only, the `convex` JWT template, a
   multi-month session, bot protection on, its own OAuth credentials.
3. Every variable in the credentials register set on production; a preflight command compares
   the register to the deployment by name and never prints a value.
4. The first production deploy of the functions.
5. The seed (§2), then the row counts compared table by table.
6. Staff rows re-pointed; the founder signs in and reaches the console.
7. Tiles on `tiles.gliapp.co`, with the bucket's allowed origins including `skate.report`.
8. Resend domain and senders; the Clerk and Resend webhooks pointed at production.
9. Vercel: `skate.report` serves production, `dev.skate.report` serves dev.
10. Sentry and PostHog tagged by environment and release.

## §4 — Deploys

- **Production** deploys from a workflow a person approves: the backend first, the website only
  if the backend succeeded. Vercel's automatic production deploy is turned off.
- **Dev** deploys on every merge to `main`, backend then website.
- **There is no rollback for the backend**, so schema changes keep to widen, deploy, backfill,
  narrow, and a deploy that would fail a campaign is still announced first.
- The production deploy key lives in a protected GitHub environment that only the founder can
  approve.

## §5 — Knowing which environment you are in

- **An amber banner** across the top of every page on dev, skater and staff, driven by the tier
  the backend reports, showing when the last snapshot import ran. Dev also gets its own tab title
  and icon.
- **A dev-only import page** in the console. Its button starts the workflow that exports
  production and imports dev. It shows the last run (when, which snapshot, each table's count
  before and after) and an approximate preview of what would change (per-table counts and the
  newest change). It warns that the import overwrites corpus edits made on dev.
- **Never on production.** The route is not registered there and the server refuses the call.

## §6 — Per-person limits

There is no general per-person limiter today. An audit on 2026-12-13 found these places where one
account in a loop can spend a shared quota or fill storage:

| Where | What it spends | Limit today |
|---|---|---|
| `profiles.setHome` | an ORS drive-time recompute per call | none |
| `geocode.suggest` | the shared Geoapify pool | signed in, three characters |
| forecast, weather-since, past weather | Open-Meteo fetches, by walking body ids | cache per place |
| `reports.create` | an Open-Meteo fetch per report | none per person |
| `dataExport.requestExport` | a whole-account rebuild | one at a time, no cooldown |
| `photos.generateUploadUrl` | file storage | contributor check |
| `contentFlags.flag` (unsafe false report) | a staff email per new flag | none per person |
| `comments.create` | a notification per comment | thread depth |

The build is one limiter keyed by person and action, applied to each row above, with a guard that
fails when a public function reaching an outside service declares no limit. Refusals reach the
skater as a toast. Every row blocks launch (§12).

## §7 — The public pages

- **Home** at the root, with no redirect: what Gli is, in a few sentences, sign-in, and links to
  the terms and the privacy notice. Nothing on it says or implies that ice is safe.
- **`/privacy`** rendered from `PRIVACY.md`, replacing the link to GitHub in `links.ts`.
- **`/terms`** already exists.
- **`/delete-account` and `/support`** as public pages that say how, for people who are signed out.
- These also satisfy Google's verification rules, recorded in `docs/google-oauth-verification.md`.

## §8 — Branded sign-in codes

Clerk's own delivery is turned off per template, and its `email.created` webhook hands the code to
our sender, which mails it through Resend in the app's layout. Clerk's delivery stays available as
the fallback: turning it back on is a dashboard switch, and the runbook says when to use it. The
send bypasses nothing in the daily quota, so the Cost Ledger shows Resend's own running totals
(read from its response headers) beside our count.

## §9 — The repository

Applied by the founder, or on his word, never silently:

- A ruleset on `main`: pull requests only, the `CI` check required, no force pushes, linear history.
- Secret scanning, push protection, Dependabot security updates and private vulnerability
  reporting on.
- Actions restricted to GitHub's and verified creators', pinned by commit; fork pull requests need
  approval for every outside contributor; workflow tokens stay read-only.
- The `Production` environment requires his approval; `SECURITY.md`, `CODEOWNERS` and issue and
  pull request templates added; a line in `CONTRIBUTING.md` on the license contributions come under.
- `greptile.json` limiting automatic reviews to listed authors, as a cost control and not a
  security boundary.
- `minimumReleaseAge` raised to three days.
- Map glyphs self-hosted instead of loaded from a third party's GitHub Pages.
- **Not launch work:** letting `pnpm install` succeed without the FontAwesome Pro token, by an
  icons package with a free fallback. It needs a spike first.

## §10 — What is confirmed, and what is not

**Confirmed from the vendors' pages, 2026-12-13:** Convex Professional's included usage, backups
and custom domains; that a Clerk production instance needs an owned domain and its own OAuth
credentials, and that users do not carry over; Resend's quotas and its over-quota refusal; that
`r2.dev` addresses are rate-limited and a custom domain needs the domain in the same Cloudflare
account; Open-Meteo's free limits and its terms for a free app; Google's verification rules.

**Not confirmed:**

- Whether a snapshot can be exported or imported for chosen tables only (§2.2 proves it).
- Whether turning off "Delivered by Clerk" needs Clerk Pro.
- Whether Google's 100-user cap ever resets.
- How `pnpm install` behaves when the Pro registry cannot be reached.

## §11 — Proposed decisions

- **Proposed:** production is seeded from a dev snapshot of the *carry* tables and is the sole
  writer of derived data afterward; dev is refreshed from production. Amends D311.
- **Proposed:** every table carries a ruling of carry, rebuild or leave, held by a guard.
- **Proposed:** a deployment states its tier; fetching and spending crons run on production only.
- **Proposed:** production deploys only from an approved workflow, backend before website.
  Restates D231 for the web.
- **Proposed:** one per-person limiter covers every public function that reaches an outside
  service, held by a guard.
- **Proposed:** the lawyer review (Q10) no longer gates the web launch.

## §12 — The founder's answers, 2026-12-14

1. **Every *before launch* row in the console backlog gates this launch:** Ma76, Ma213, Ma214,
   Ma195, Ma178, Pe14, In3 and Ma281.
2. **Dev is refreshed only when he presses the button.** No schedule.
3. **The Google Photos button ships at launch,** and verification is submitted that week
   (`docs/google-oauth-verification.md`). Until Google verifies it, people see the unverified
   screen and the 100-person cap applies.
4. **Every limit in §6 blocks launch,** not only the two that drain a shared quota.

## §13 — Tests that land with it

- The table ruling's guard: every table in the schema has exactly one ruling.
- The cron guard: every registered job says where it runs; dev skips the production-only ones.
- The tier: a function with no tier refuses; the import page's call is refused on production.
- The limiter: property tests for its window math; a `convex-test` case per limited function; the
  guard over public functions.
- The banner and the import page: stories and component tests for dev, and for its absence on
  production.
- The preflight: fails on a missing variable and never prints a value.
- The seed itself is proven on a throwaway backend (§2.2), since `convex-test` cannot stand in for
  an import.

## §14 — Slicing

Four PRs, in this order:

1. **B07-1** — the tier, the cron marks, the table ruling and their guards; the preflight.
2. **B07-2** — the limiter and its guard.
3. **B07-3** — the public pages, the dev banner, the import page and its workflow.
4. **B07-4** — the deploy workflows, the sign-in code sender, repository files, and the runbook in
   `docs/deployment-and-release.md` rewritten for the web cutover.

The cutover (§3) is a runbook the founder walks with the thread, not a PR. Sizes are not estimated
yet; each PR is expected under the 5,000-line guide.
