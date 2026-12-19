# Working notes for Claude

Decisions are `D#` in `plans/01-decisions.md`; the build record is `plans/07-roadmap.md`; naming
and doc conventions are in `plans/README.md`. This file is only what can't be found by reading.

## Invariants

- **Safety-first, never authoritative (D3).** No copy, score, decay curve or classification may say
  or imply that ice is safe, skateable, or "good to go", or predict it. Decay is *confidence*, not
  safety; a stale hazard never reads as "all clear".
- **Tests land with the feature (D40).** The goal is 100% coverage, relaxed only where a line
  genuinely isn't worth a test — say so when that's the call. Vitest for logic, `fast-check` for
  safety-sensitive math, `convex-test` for functions. US spellings in all new text.

## Starting a new phase

Read, in this order: `plans/README.md` (conventions), the phase doc, its `07-roadmap.md` entry. Then:

1. **Interrogate the plan before touching code.** What's unclear, what looks wrong, what's missing,
   which of the founder's assumptions and which of yours haven't been checked against the code and
   the data? Ask — the founder would rather answer ten questions now than review a wrong build.
   Start only when confident; if the plan needs a founder call, that call comes first.
2. **Commit in whatever chunks make sense; bundle into the fewest sensible PRs.** Greptile reviews
   are metered. Keep a PR under ~5,000 lines / ~100 files unless there's a reason, and say the
   reason. Sub-workstreams are commits, not PRs, unless a review boundary genuinely wants its own.
   A docs-only PR takes the docs lane: no review, guards-only CI (`plans/README.md`).
3. **Check your own work before a PR opens:** `/code-review xhigh --fix`, `pnpm check-types`,
   the test suites, lint. The goal is one round from open to merge.
4. **Fly without check-ins — except at forks.** No progress reports. Do stop and ask at a decision
   point where the founder's input changes the build (a trade-off, a scope question, a surprise
   in the data); don't assume what they'd want. Weighing pros and cons together is welcome.
5. **The roadmap entry is part of the phase's PR.** Write it at scoping (⚪), flip it at build start
   (🟡), close it at merge (🟢), from the template at the top of `07-roadmap.md`;
   `roadmapShape.test.ts` enforces the shape; `planConventions.test.ts` enforces workstream naming
   (`§3.2`, never a letter). Record what the build found in the phase doc, not the roadmap. New
   decisions get a `D#`.

## Things that bite

- **`pnpm`, never `npx`** — the root `devEngines` blocks npm, and the error doesn't say so.
- **Tests and commits don't deploy; a merge deploys dev only once its switch is on.** The newest
  *Deploy dev* run's summary says which holds (`gh run list --workflow deploy-dev.yml`): *Off*, and
  nothing reaches dev until you run `convex dev --once` before using the app against it; *Held*, a
  campaign or the cutover is running (below); *Deploying* or *Superseded*, and each merge to main deploys dev,
  overwriting any branch pushed there by hand. `convex/_generated` is committed, so new `convex/`
  files need codegen before a push.
- **Production deploys only from the approved *Deploy production* workflow** (D466, D469); never
  `convex deploy` to prod by hand. The cutover's seed and one-offs follow its runbook
  (`docs/deployment-and-release.md`); until the cutover prod has never been initialized, and every
  "shipped" means dev.
- **Offline codegen is `pnpm codegen:check` (in `packages/convex`), never CI's steps by hand.** On
  2026-12-16 those steps, run in a folder holding dev's `.env.local`, wrote a placeholder Clerk
  issuer to dev, and every dev sign-in was refused. The script refuses a real deployment before any
  `convex` command. A `.env.local` copied in for a dev deploy is deleted right after it.
- **A campaign is announced before it starts.** A dev deploy or a refresh of dev mid-campaign can
  fail one of its load batches, so no thread starts a campaign (corpus or aerial) without telling
  the founder first, and none deploys to dev by hand or presses Refresh while one runs
  (2026-11-29). The founder sets `DEV_DEPLOY_HOLD` for its length, which holds the dev deploy and
  refresh workflows (`docs/deploy-settings.md` 2.4); it is set through the cutover too, from its
  step 2.1 to 5.7. After the cutover campaigns run against production, and `PRODUCTION_DEPLOY_HOLD`
  holds the *Deploy production* workflow the same way for a campaign's length.
- **A Convex index on an optional field is not sparse** — `undefined` sorts first, so a bare
  `lte()` range matches every row lacking the field. Schema changes go widen → deploy → backfill →
  narrow; field names must be ASCII.
- **`convex-test` doesn't enforce every backend rule** — a mutation that paginates twice passes
  there and throws on a deployment. The convex suite's harness (a transform in
  `packages/convex/vitest.config.ts`; a new suite or config must keep it) enforces one `.paginate()`
  per execution, Convex's transaction limits — index ranges and documents read counted as the real
  backend counts them, with a fixed start cost — and the 8,192-item array cap. It can't enforce the
  1 s execution limit (the merge bounds that by outline points). A write whose size scales with user
  data is proven on a throwaway local backend at the edge of its own refusal before its PR opens;
  a loader or an aerial pilot loads one only once it states `DEPLOYMENT_TIER=dev` (D473).
- **Convex refuses any array over 8,192 items** (a document, scheduled args, a function's args or
  result); the harness enforces it — split rings, cap tracks at `MAX_TRACK_POINTS`.
- **Bound every corpus-wide read** — pass `marginMeters` to `listedBodiesNearCoord`; without it one
  ETL load read 105 GB and disabled the deployment.
- **A test that reads the repo belongs in `packages/guards`** — Turbo hashes a package's own files
  plus its dependencies', so a test that reads `plans/`, another app's `src`, or `git ls-files` is
  invisible to the cache and gets replayed forever (it cost a red CI on #91: a local `Cached: 15
  cached` green against a cold-cache CI red). `packages/guards`' task is uncached, so it always
  runs; `turboCache.test.ts` catches the usual shapes of one landing in a cached package, but it's
  a lint, not a proof — `process.cwd()` and absolute paths get past it (D236).
- **Declare every direct dependency.** The linker is hoisted, so a phantom import works locally
  and CI won't catch it.
- **Device testing** is Android via EAS `preview` builds (standalone, not the dev client), with env
  vars in EAS environments. Clerk sign-in on dev is email-code only; password can never complete.
- **Never display an env file or a variable's value** — not `cat`, `echo`, `env`, `printenv`, nor a
  `grep -v` that keeps values; a transcript is forever, and one such dump rotated five secrets. To
  learn which variables exist: `grep -o '^[A-Z_][A-Z0-9_]*=' <file>`. To load them:
  `set -a; source <file> >/dev/null 2>&1; set +a`. Every sub-agent brief that touches credentials
  carries this rule verbatim.
