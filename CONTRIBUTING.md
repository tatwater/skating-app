# Contributing

Thanks for your interest! This project is a **working alpha on a development deployment**: both
apps run, the water body corpus is loaded, and every roadmap phase is built (see the
[README's status](./README.md#status)). Nothing is in production yet, and the next era of work —
launch readiness — is being scoped in the open. The design record under [`plans/`](./plans/) and
the explanatory docs under [`docs/`](./docs/) are as much a part of the project as the code.

## Before anything else

Please read the **[vision and product principles](./plans/00-vision.md)**. One principle
is non-negotiable in every contribution:

> **Safety-first, never authoritative.** The app never asserts that ice is safe or
> "good to go." Reports are named peers' observations at a specific time and place. No
> feature, copy change, score, decay curve or classification may present a go/no-go verdict
> or a prediction of ice safety. Decay is *confidence*, not safety, and a stale hazard never
> reads as "all clear." See [D3](./plans/01-decisions.md#d3--safety-first-non-authoritative-framing-product-defining).

A change that erodes that principle won't be merged, however well-built.

## Ways to help

- **Domain knowledge** — especially from experienced wild-ice skaters. If the app describes a
  water body you know wrongly, or a decision reads as naive about how ice behaves, open an issue.
- **Read the [docs](./docs/) and the [plans](./plans/) and open an issue** — gaps, contradictions,
  better ideas. The [decisions log](./plans/01-decisions.md) is meant to be challenged; if you think
  a `D#` is wrong, say why.
- **Build against the record** — the [roadmap](./plans/07-roadmap.md) lists every phase's
  deferred items and the [deferred register](./plans/07-roadmap.md#deferred-register) collects the
  cross-cutting ones; [`plans/backlog/`](./plans/backlog/) holds unscoped ideas. Discuss before
  starting anything larger than a fix.
- **Data** — a missing pond, a wrong outline, a boat ramp that's a private driveway. The pipelines
  under [`scripts/`](./scripts/) each have a README, and
  [`docs/water-body-data.md`](./docs/water-body-data.md) explains what we take in and refuse.

## How we work

- **Decisions are documented.** Non-trivial technical or product decisions get a `D#`
  entry in [`plans/01-decisions.md`](./plans/01-decisions.md) with a short rationale.
  If your PR makes such a decision, add or update the entry; other docs *reference* decisions,
  they don't re-argue them.
- **Phases have a doc and a roadmap entry.** Work is a *phase* (several workstreams, several PRs,
  its own decisions) or a *feat* (one doc, one-to-few PRs). Naming, workstream sigils (`§3.2`),
  and the words we use ("water body", US spellings) are in [`plans/README.md`](./plans/README.md)
  and enforced by `planConventions.test.ts` and `roadmapShape.test.ts` in `packages/guards`.
- **Discuss big changes first.** For anything beyond a small fix, open an issue before a
  large PR so we can agree on direction.
- **Be kind.** See the [Code of Conduct](./CODE_OF_CONDUCT.md).

## Development

The repo is a **Turborepo + pnpm** monorepo ([D39](./plans/01-decisions.md)). Use `pnpm`
throughout — the root `devEngines` blocks npm, and `npx` fails with an unhelpful error.

Use the Node release in [`.node-version`](./.node-version) and the pnpm version pinned in
[`package.json`](./package.json). If your old pnpm can't switch to the native v12 executable,
[install pnpm 12](https://pnpm.io/installation) directly or run `corepack pnpm` in place of `pnpm`
if you already have Corepack.

```bash
pnpm install          # install workspace deps (needs the FontAwesome token — see below)
pnpm lint             # Biome — lint + format check
pnpm check-types      # strict TypeScript across every workspace
pnpm test             # Vitest across every workspace, with coverage
pnpm format           # Biome --write
```

> ⚠ **`pnpm install` needs a FontAwesome Pro token.** The icon set is FA Pro, and its
> packages come from a private registry that covers the whole `@fortawesome` scope — so the install
> fails without a seat, rather than merely falling back to free icons. Setup (one line in your
> `~/.npmrc`) is in [docs/fontawesome-pro.md](./docs/fontawesome-pro.md). If this is blocking you
> from contributing, please open an issue — it's a trade we made for the app's own design work, not
> a decision we're attached to.

### Dependency maintenance

Review `pnpm outdated -r` and `pnpm audit` weekly. Treat the day as a review slot, not a deadline
to upgrade. Triage advisories promptly, and prefer releases that are at least three days old for
routine upgrades. The [workspace policy](./pnpm-workspace.yaml) enforces that three-day minimum,
even in frozen CI installs. For an urgent fix, document any exception and scope it to the exact version.

- Group packages that must move together. Keep major, authentication, and native upgrades
  separate from routine patches. Skim release notes for patches; read the migration guide for
  changes that can affect build settings, APIs we use, or device behavior.
- Review the manifest and lockfile diffs, especially new packages, registry sources, peer
  changes, and install hooks. Run a frozen install, lint, type checks, tests, and the affected
  build. Compare the audit before and after.
- Keep native versions aligned with the installed Expo SDK. From `apps/mobile`, use
  `pnpm exec expo install --check` to check them. A newer registry version isn't a reason to
  override the SDK recommendation. Validate deliberate native changes with a fresh Android
  preview and a device smoke test.
- An updater can collect candidates and prepare a PR in isolation, but it should not auto-merge
  or deploy, or have production credentials.

Biome 2.6 adds Markdown support and new React lint checks. This repo keeps Markdown and the
generated pnpm lockfile out of Biome for now. The hook-factory rule and the native raw-text rule
need separate review because they flag existing callback factories, test mocks, and Tamagui text
components. The remaining recommended lint checks still run.

#### Intentional dependency holds

`pnpm outdated -r` still lists these packages. Don't include them in a routine upgrade batch:

| Packages | What needs to change first |
|---|---|
| `react`, `react-dom`, `react-is`, `react-test-renderer` | Expo SDK 58 recommends React and React DOM `19.3.0`. Keep the workspace React versions and test renderer aligned. |
| `@react-native-community/datetimepicker`, `@sentry/react-native`, `react-native-gesture-handler`, `react-native-reanimated`, `react-native-svg`, `react-native-worklets` | Follow Expo SDK 58's recommended versions and verify with `expo install --check`. |
| `@maplibre/maplibre-gl-style-spec` (mobile) | Native MapLibre `11.5.1` depends on `26.4.4` exactly. Web uses a newer style spec; aligning mobile to it broke type-checking. |
| `@babel/core` (mobile) | Expo SDK 58's transform stack requires Babel 7, even without the old Tamagui plugin. Revisit Babel 8 when Expo supports it. |
| `convex` | CLI 1.52 can choose a deployment from `CONVEX_DEPLOY_CONFIG` with a Vercel OIDC token, which the five deployment guards don't refuse yet (`codegen-check.mjs`, `deploy.mjs`, `refresh.mjs`, run-log's `deployment.ts`, deployment-data's `preflight.ts`), and the deploy, seed and snapshot tooling was read against CLI 1.50. Move every workspace together, the mobile app included, so no bundle holds two copies. Not before the production cutover is done. |
| `@clerk/tanstack-react-start`, `@clerk/shared` | An authentication upgrade, so it gets its own PR and a sign-in check on dev. The workspace holds one `@clerk/shared`, so the mobile app's sign-in takes it too. |
| `convex-test` | The limits harness in `packages/convex/vitest.config.ts` patches the built files of `0.0.72` and refuses a release it wasn't calibrated on. Re-read the new release and update the harness with it. |
| `fast-check` | Version 5 drops the default export and makes `fc.property` asynchronous: 435 test files to migrate with its codemod, in a PR of their own. |
| `@biomejs/biome` | `2.6.11` formats 72 files differently and adds one CSS finding. Take it in a formatting-only PR; the range allows it, so the lockfile is what holds `2.6.8`. |

### Fallow (optional, local only)

Run Fallow from the repo root. `pnpm fallow` fetches a pinned CLI on demand rather than adding it
to the workspace install. It does not run in CI, in the usual lint or test commands, or in a hook.

```bash
pnpm fallow list --workspaces
pnpm fallow list scripts/run-log --entry-points
pnpm fallow -w scripts/run-log --format json --output-file .fallow/run-log.json
```

Review one workspace at a time. `-w` filters the report, not the dependency graph: web and mobile
still count as consumers of shared code, but their own findings aren't part of this rollout.
Install the workspace dependencies before relying on import or dependency findings. For hand-run
scripts, check the README and launchers against the detected entry points before treating code as
unused. Fallow analyzes JS/TS, not the shell or Python implementations in `scripts/`.

The combined JSON report is advisory: findings alone don't make it exit nonzero. Focused commands
can exit nonzero on findings, but nothing uses that status to block a commit or merge. See the
[first non-app review](./docs/fallow-rollout.md) for the grouped commands and triage decisions.

### Running the apps

Both apps talk to a **Convex** deployment and a **Clerk** instance, and draw the map from
`.pmtiles` archives on Cloudflare R2. The maintainer's dev deployment is not open, so to run the
app end to end you'll need your own:

1. **Convex** — `pnpm convex-dev` from the repo root creates a dev deployment on first run and
   pushes `packages/convex/convex/` to it (`--once` pushes and exits). `convex/_generated` is
   committed; run `pnpm --filter @skating/convex codegen` after adding a `convex/` file.
2. **Clerk** — a dev instance; the publishable key goes in the app env, the secret key and the JWT
   issuer domain go on the Convex deployment (`pnpm convex-dev env set …`). Deployment env vars
   are set on the deployment, never read from `.env.local`.
3. **Env files** — copy `apps/web/.env.example` → `apps/web/.env` and
   `apps/mobile/.env.example` → `apps/mobile/.env.local`; each is commented. Tile URLs left blank
   fall back to the Protomaps demo bucket, which is dev-only and expires — building your own
   archives is [`scripts/basemap`](./scripts/basemap/README.md).
4. **Data** — a fresh deployment has no water bodies.
   [`docs/adding-a-region.md`](./docs/adding-a-region.md) is the runbook for loading one.

Then:

```bash
pnpm --filter @skating/web dev       # Vite dev server (prints its URL)
pnpm --filter @skating/mobile start  # Metro for the Expo dev client; Android emulator is the primary target
```

Mobile is Android-first; an iOS build has never been made. Device builds go through EAS
(`preview` profile, internal distribution) and are the maintainer's to cut —
[`docs/deployment-and-release.md`](./docs/deployment-and-release.md) has the mechanics, including
what merging does and does not deploy: the website always; dev's backend only once the maintainer
switches its workflow on; production only from a workflow the maintainer starts and approves, never
from a merge or a pull request.

### Data pipelines

Everything under [`scripts/`](./scripts/) is hand-run, never built with the apps, and has its own
README with prerequisites (`osmium`, GDAL, Python, `rclone`). Loads write to the Convex deployment
your `packages/convex/.env.local` points at, and a corpus-wide read can be expensive — read the
README's warnings before running a loader against a shared deployment.

### Convex MCP (optional, for AI-assisted work)

`.mcp.json` at the repo root configures the **Convex MCP server**, which lets an AI coding
assistant inspect the deployment directly — list tables, read rows, run a one-off read-only query,
and read function logs — instead of deploying a throwaway query to answer a question.

It authenticates with whatever `packages/convex/.env.local` already grants you, so it can't reach
anything you couldn't reach with the CLI, and it's configured deliberately narrowly:

- **`envGet` / `envSet` / `envRemove` / `envList` are disabled** — deployment env vars hold Clerk,
  Strava and Resend secrets, and no assistant needs to read or change them. `envList` was on for
  "is `CLERK_SECRET_KEY` set yet?" until 2026-09-20, when it turned out to **return values, not
  just names**; that question is now `pnpm exec convex env list` from `packages/convex` (also
  values — don't paste its output anywhere).
- **Production is off by default** — the server refuses production deployments unless explicitly
  started with `--dangerously-enable-production-deployments`. Don't.

Nothing else in the repo depends on it; delete the file if you'd rather not run it.

### Tests

**Tests land with the feature** ([D40](./plans/01-decisions.md)). The goal is full coverage of the
logic in every workspace, relaxed only where a line genuinely isn't worth a test — say so in the PR
when that's the call. `packages/core` and `packages/convex` enforce a 90% line floor.

- **Vitest** for unit/logic across every workspace,
- **fast-check** property tests for safety-sensitive math (decay curves, hazard projection,
  dedup, geospatial containment),
- **convex-test** for backend functions — note it runs against an in-memory backend, so a green
  suite says nothing about what's on a deployment,
- end-to-end (Playwright / Maestro) is not set up yet; the phases' *Owed* lines in the roadmap
  track what still wants on-device verification.

Heavy `convex-test` and property tests should carry an explicit timeout: CI is several times slower
than a laptop and vitest's 5 s default flakes.

For time-sensitive Convex tests, set the clock before the first fixture write and move it forward.
The transaction clock won't rewind past a commit and may move ahead of Vitest's frozen clock.
Advance the clock between setup and a write whose exact timestamp is under test. For jobs that
span transactions, assert against the recorded times or the bounds of the run rather than assuming
every write in the job shares the same timestamp.

## Commit / PR expectations

- **One PR per phase**, sub-workstreams as separate commits (code review is metered). Keep a PR
  under ~5,000 lines unless there's a reason, and give the reason.
- Commit subjects say *what changed and why*, with the phase as a scope where there is one:
  `feat(a06e): …`, `fix(a07b): …`, `docs(roadmap): …`.
- **Before opening:** `pnpm lint && pnpm check-types && pnpm test`, then push to your dev
  deployment and actually exercise the change — CI proves it compiles, not that it works. Green CI
  (lint + type-check + tests + a throwaway Convex push that checks `convex/_generated` is current)
  is required to merge.
- **Declare every direct dependency.** The linker is hoisted, so a phantom import works locally
  and CI won't catch it.
- Describe the *why*, not just the *what*. If the PR closes a phase, its roadmap entry and phase doc
  land in the same PR.

## Licensing of contributions

By submitting a contribution to this repository — a pull request, a patch, or any other change —
you agree that it is licensed under the [GNU Affero General Public License, version 3](./LICENSE),
together with the additional permission in [`LICENSE-EXCEPTIONS.md`](./LICENSE-EXCEPTIONS.md), on
the same terms as the rest of the project, and you confirm that you have the right to license it
that way. You keep the copyright in your contribution.

## Security & safety issues

- For a **security vulnerability**, please **do not open a public issue** — report it privately,
  as [`SECURITY.md`](./SECURITY.md) describes (GitHub's private vulnerability reporting, or
  support@skate.report).
- For a **dangerously false ice report** in a running deployment, use the in-app
  flag/report tools (that's what they're for).
