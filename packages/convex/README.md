# @skating/convex

The Convex backend (D2): the reactive database **schema**, server **functions**
(queries/mutations/actions), and their `convex-test` suites. The security boundary
is the Convex function, not the deployment (D37) — every function resolves the
caller from their Clerk identity and gates on account `status`/`role` server-side.

## Identity model (D26)

**Clerk owns the auth user**; we own a `profiles` row per user (display, prefs, role,
status, reputation). The two are tied by `profiles.clerkUserId` (= Clerk
`identity.subject`), and every other entity references a user by their `profiles._id`
(`authorId`, `userId`, `createdByUserId`, …). `convex/auth.config.ts` registers Clerk
as the Convex identity provider (needs the `CLERK_JWT_ISSUER_DOMAIN` deployment env var
and a Clerk JWT template named `convex`).

## Layout

- **`convex/schema.ts`** — all 17 entities from `plans/06-data-model.md` (the `follows`
  table was dropped with the social graph, D13), with the suggested indexes. Shared vocabulary
  (ice types, hazards, roles, …) is imported from `@skating/core` via the `literals()` helper
  so it's single-sourced; backend-only enums live in `convex/lib/enums.ts`.
- **`convex/lib/`** — `auth.ts` (identity + role/status gating), `validators.ts`
  (`literals`, `boolFlags`, `latLng`, `bbox`, `geoJson`), `enums.ts`, `cellIndex.ts`
  (the ladder-grid spatial index — write-side reconciliation for `waterBodyCells` /
  `adminAreaCells`, D5/D48/A01), `listing.ts` (the `isListed` derivation).
- **No Convex components are installed.** `convex.config.ts` was deleted with
  `@convex-dev/geospatial` in A01; spatial lookups are plain tables + indexes now.
- **`convex/consent.ts`** — the way in (D295–D298): the terms reading (`openTerms`,
  `reachTermsEnd`), `acceptTerms` (the one place a profile is created or a canceled deletion's
  row re-introduced — the 18+ gate, the name and username rules, the Clerk mirrors, the sealed
  record), `completeKnowBeforeYouGo`, `advanceWelcome`, the IP and emailed-copy actions, and the
  record's retention sweeps.
- **`convex/profiles.ts`** — `current` + `syncFromClerk` (the launch-time Clerk mirrors) +
  `publicByIds` (minimal public attribution — `username`/`displayName` keyed by id — for report
  feeds/detail, Phase 02a).
- **`convex/waterBodies.ts`** — internal `importCanonical` (idempotent OSM/NHD upsert keyed
  on `by_external_id`, preserves removed state across re-import, D14/D48; now also computes the
  D49 `displayScore`/`minVisibleZoom`) + `backfillCells` (the paginated cell-index migration);
  user `create` (queued for after-the-fact review, D37), moderator `approve`, admin
  `remove`/`restore` (reversible soft-delist + audit row, D48); public **`get`** (single-body
  detail; follows `mergedIntoId` to the survivor, flags removed/unlisted vs not-found, D36/D47),
  admin **`setCuratedBoost`** (recompute score + re-index + audit, D49), `listInViewport`
  (**two-tier bbox-intersection** viewport query with the optional D49 `zoom` prominence filter —
  see below), `searchByName` (map search box), public **`resolveBodyForCoord`** (GPS→lake for the
  Phase 02a §6.2 offline-draft flush: the same two-tier lookup + the shared buffered `nearestBodyForPoint`,
  ~300 m parking buffer), `listPendingReview`.
- **`convex/reports.ts`** — the read/write loop (D3/D22–D25/D41): `create` (`requireProfile`,
  re-enforces `@skating/core` `validateReportInput`, rejects minors, resolves the merged
  survivor, defaults `point` to the body centroid, server-stamps `reportTime`; **idempotent on an
  optional `idempotencyKey`** so a mobile offline-flush retry can't duplicate — Phase 02a §6.2/D30),
  `listByWaterBody` (feed by **skate time** desc, moderation + block filtered via `canViewReport`),
  `get` (moderation-checked), `update` (author-only last-write-wins).
- **`convex/photos.ts`** — `generateUploadUrl` (auth'd storage upload URL), `create` (records a
  `photos` row; **drops `coord` unless `placeOnMap === true`, D42** — enforced server-side),
  `getUrls` (resolve full/thumb serving URLs, null-guarded).
- **`convex/basemap.ts`** — internal `generateUploadUrl` / `getServingUrl`: the ops path for
  hosting the self-built Vermont `.pmtiles` basemap in Convex file storage (Phase 01, PR#5, D6 —
  its serving URL honors HTTP `Range` + CORS, which `pmtiles://` requires). Invoked by
  [`scripts/basemap`](../../scripts/basemap/README.md), never client-callable.
- **`convex/*.test.ts`** — `convex-test` suites: auth/role/suspension gating, upsert
  idempotency + age/username invariants, approve/remove/restore → audit-log paths, the
  ladder-grid `listInViewport` (cell scan, bbox refine, render-budget truncation log, a
  300-body dense viewport) **+ the D49 zoom cutoff / `setCuratedBoost` recompute + audit**, `get`'s
  merged-redirect/unavailable signal, report `create` (centroid default, minor rejection,
  idempotency-key dedup) / `listByWaterBody` (moderation + block filter), and photo `create`
  dropping `coord` without `placeOnMap`.

## Deviations & deferrals (flagged for review)

- **`profiles` renames the doc's `users` table.** Per the identity model above;
  `plans/06-data-model.md` and `01-decisions.md` (D26) have been reconciled to match.
  `clerkUserId` (+ `by_clerk_user_id` index) is the Clerk tie the doc didn't spell out.
- **Spatial lookups (D5) run on the A01 ladder grid.** A water body has one `waterBodyCells`
  row per grid cell its **bbox** covers, at a level no finer than the zoom it first draws at, so
  `listInViewport` is "scan the cells covering the viewport, at every rung up to this zoom" —
  bounded by geometry rather than by a tuned constant, with `by_cell`'s trailing `minVisibleZoom`
  turning the D49 cutoff into an index range. Admin boundaries use the same shape
  (`adminAreaCells`). This replaced a centroid index (`@convex-dev/geospatial`) whose reads
  scaled with `maxResults` rather than with results, and which crashed a wide viewport twice
  (PRs #10/#11) before its workarounds were retired here. `zoom` is a **required** argument —
  the completeness guarantee is stated against it. See
  `plans/phases/A01-read-path-durability.md` and `packages/core/src/spatialCells.ts`. Still
  deferred: a spatial index on `reports.point` (near-me / cross-body queries, Phase 05/6).
- **`geoJson` is now a structured GeoJSON-geometry validator** (`lib/validators.ts`),
  not `v.any()` — a discriminated union over Point/MultiPoint/Line/MultiLine/Polygon/
  MultiPolygon that rejects unknown `type`s and wrong nesting at the mutation boundary.
  It validates shape, not geometric validity (ring closure / min vertices are the
  Turf/`@skating/core` layer's job).
- **Dedup-on-create (D36) is stubbed** in `waterBodies.create` (a `TODO`). The pure
  geometry it needs — `polygonIoU`, `pointInPolygon`, `bufferedLineOverlap` (rivers),
  `polygonBBox` — now lives in `@skating/core` with property tests; what remains is the
  Convex-side wiring (bbox prefilter → these helpers → name similarity) + threshold
  tuning against the Phase 01 OSM corpus.

## `convex/_generated/` is committed — do not regenerate it before a check

`convex/_generated/` is **committed, on purpose, as the real output of `npx convex dev`.**
That is Convex's documented intent (`convex codegen --help`: the files "should be committed
to the repo"), and it was re-established deliberately after a spell of being gitignored.
Every check — `check-types`, `test`, CI — runs against the committed files, which are the
files that deploy.

**Nothing regenerates them for you, and that is the point.** The one way they go stale is
adding or changing a Convex function without running `convex dev`; if nothing imports the
new function yet, typecheck still passes. CI closes that with `pnpm codegen:check` (below).
So after touching `convex/*.ts`, run `pnpm convex-dev --once` from the repo root and commit
what it writes — or, with no deployment to hand, `pnpm codegen:check` here and commit what it
leaves in `_generated/`.

### `pnpm codegen:check` — the only way to run offline codegen

`scripts/codegen-check.mjs` provisions a throwaway **anonymous** local backend
(`CONVEX_AGENT_MODE=anonymous` — no account, login or deploy key), gives it a placeholder
Clerk issuer, pushes the functions (which proves they compile and deploy), and fails if what
the CLI generated differs from what is committed. CI runs exactly this.

**Never run its steps by hand.** In a folder whose `.env.local` names a real deployment,
`convex init` keeps that deployment, and the placeholder issuer and the push go to it — that
is how dev's Clerk issuer was overwritten on 2026-12-16 and every dev sign-in was refused. So
the script refuses before any `convex` command if `.env.local` or `.env` here sets
`CONVEX_DEPLOYMENT` to anything but an anonymous deployment, or sets a deploy key, deployment
token or self-hosted URL or key; if any of those is set in the environment; or if a line in
either file mentions one of them and isn't a plain `NAME=value` assignment it can read (colon
syntax, a lone carriage return, a multiline quote), since the CLI's own parser might read it
differently. "Anonymous" is the CLI's rule, not the prefix's: the name after the last `:` must
start with `anonymous-`, and the type before it must not be `prod`, `dev` or `preview` — so
`anonymous:<a real name>` is that real deployment and is refused. `local:` deployments are refused
too. After `init` it checks the folder again, and then requires `env set`'s own output to say it
wrote to an anonymous deployment; that last check runs after the write, so it is a backstop, not
the guard. It names the variable, never its value, and shows every `convex` command's output.

It removes what it created itself — `.env.local`, `.convex/` and the `convex/tsconfig.json` the
CLI writes — whether it passes or refuses, and never deletes what was there first. A `.env.local`
that was there first must name an anonymous deployment, since `init` writes into it.

### `scripts/codegen.mjs` — an offline stand-in, run only by hand

For a checkout with **no Convex login** that needs `_generated/` rebuilt from scratch —
after deleting it, or when adding a `convex/*.ts` module with no deployment to hand.
`dataModel.d.ts` derives the model from `typeof schema`; `api.d.ts` is derived from the
function modules on disk; `server.*` and `api.js` are static templates.

⚠ **Its output is not the CLI's, and must not be committed.** It omits
`componentsGeneric()`, carries a different header, and drops doc comments. It used to run
ahead of every check, and once the files were tracked that meant every test run rewrote
five committed files, the tree was dirty after every check, and CI validated the script's
output rather than the repo's. Those prefixes are gone. If you ran it, run `convex dev`
afterwards and commit *that* — or `git checkout -- convex/_generated`.

When a `convex.config.ts` exists the script also emits the loosely-typed component stub
(`components: AnyComponents`), the same one `convex dev` writes before its first push.
**Currently dormant** — A01 removed the only component we had.

## Scripts

```bash
pnpm --filter @skating/convex test         # Vitest (convex-test) + coverage, against committed _generated
pnpm --filter @skating/convex check-types  # tsc --noEmit, against committed _generated
pnpm --filter @skating/convex codegen      # OFFLINE stand-in only — see above; do not commit its output
pnpm --filter @skating/convex codegen:check # throwaway anonymous backend: push, regenerate, diff (CI's check)
pnpm convex-dev --once                     # (repo root) the real codegen: push + regenerate, then commit
```
