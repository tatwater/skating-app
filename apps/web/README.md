# @skating/web

The **TanStack Start** web app — the secondary surface, for keyboard/big-screen planning
and longer reports (D1/D27). Auth-gated routing, themed via shared design tokens, wired to
Clerk + Convex + Sentry. The **Map** (`/`) is the MVP surface: Phase 02a makes it interactive —
tap a lake → read its report feed → post your own (see [Map + reports](#map--reports-phase-02a)).
Newsfeed/profile remain placeholders deep-dived in their own later-phase PRs.

## Stack

- **TanStack Start** (Vite 8) with file-based routing (`@tanstack/react-router`). The Start
  plugin owns the server entry and generates `src/routeTree.gen.ts`.
- **Tailwind CSS v4** + **shadcn/ui** components on the **Base UI** variant (`@base-ui/react`,
  `base-nova` style; `components.json`). shadcn's role tokens are aliased onto `@skating/design`
  tokens in `src/styles/app.css` (var-references, so the parity test is unaffected); a `@` → `src`
  alias (tsconfig + `vite.config.ts` + `vitest.config.ts`) resolves shadcn's `@/…` imports.
- **Clerk** auth (`@clerk/tanstack-react-start`) wired to **Convex** via
  `ConvexProviderWithClerk` (D26/D2). Server request middleware lives in `src/start.ts`.
- **next-themes** for the high-contrast/dark theme toggle (D34).
- **Sentry** crash/error reporting from day one (D29), on **both** the client (`instrument.client.ts`,
  loaded first by `client.tsx`, + router-aware browser tracing) and the **server**
  (`instrument.server.ts` + `wrapFetchWithSentry` in `server.ts` + global request/function
  middleware in `start.ts`), plus a root `Sentry.ErrorBoundary`. The `sentryTanstackStart` Vite
  plugin uploads source maps when a build token is set. Session Replay is intentionally off (D29).
- **PostHog** product analytics (D29/D235), web only, and **only on a skater's yes** (B07-4) —
  **not** errors, which are
  Sentry's alone: PostHog's exception capture would never pass through `redactSentryEvent`, so one
  error would reach two processors with two privacy postures (D235). `lib/analytics.ts` is the
  typed event contract — ten events, countable properties only, no content and no ids;
  `lib/analyticsClient.ts` owns the SDK — not even downloaded until the profile holds a yes to the
  current wording, then opted in and bound to Clerk's `userId` (and nothing else); a no, a
  sign-out or an account switch stops it and clears what it kept — and `components/Analytics.tsx`
  (`AnalyticsBridge`) drives it from Clerk, Convex and the profile; `lib/posthogOptions.ts` holds
  the config, including the
  `disable_session_recording` lock that L12 still gates, and a `before_send` that drops query
  strings so Clerk's dev handoff token never rides along. Ingestion is direct and cross-origin on
  purpose — a same-origin proxy would send Clerk's session cookie to PostHog (D235). Autocapture is
  on but sends an element's shape, never its words (`mask_all_text` and the `before_send`
  allowlist); the analytics switch in Settings is `ph-no-capture`. **Absent is not off in this SDK** — several options read `undefined` as "ask the
  project's remote config" — so everything we rely on is stated: no replay (L12), no performance
  capture (Sentry owns latency), no exception capture (Sentry owns errors), and no surveys, product
  tours, conversations, web experiments, heatmaps or copy capture, none of which should be able to
  render UI or collect more because of a dashboard toggle. Every event carries an `environment`
  property from Vercel's `VERCEL_ENV`, so one project holds production, preview and local
  traffic. Feature flags are Convex's (`featureFlags.current`, read by `lib/featureFlags.ts`, which
  falls back to each flag's default if the read fails), never PostHog's. No `VITE_POSTHOG_KEY` ⇒
  no init, no network, every capture a no-op.
- **Vitest** (+ Testing Library / jsdom) for logic, components, and the token-parity guard.

## Navigation (D28/D47)

Two co-primary top-level pages — **Map** (`/`, default) and **Newsfeed** (`/feed`). Creating
a report is surfaced *in place* on both, and bounties on the map — there are **no** standalone
`/report` or `/bounties` pages (D47). Profiles are their own page (`/u/:username`). Auth +
provisioning use the same gate as mobile (D298): `sign-in` → `sign-up` → `onboarding` (the
Account step — full name, username, date of birth — then the terms, read to the end and accepted;
the profile is created at *Record acceptance*) → `know-before-you-go` → `welcome` (Home, then
Profile). An existing account meets `terms` when the terms change and the questions each season.

```
src/
  routes/                    # file-based routes
    __root.tsx               # HTML shell + providers + AuthGate
    _skater.tsx              # the skater app's layout: one persistent map + <Outlet/> (D242)
    _skater.index.tsx        # /            Explore
    _skater.water.$id.tsx    # /water/$id   a lake
    _skater.report.$id.tsx   # /report/$id  (also hazard.$id, bounty.$id) panels over the map
    _skater.latest.tsx       # /latest      Latest
    _skater.u.$username.tsx  # profile · _skater.settings.* settings
    feed.tsx  post.tsx  notifications.tsx  # old paths, kept as redirects (D242)
    sign-in.tsx  sign-up.tsx # Clerk sign-in / sign-up
    onboarding.tsx  terms.tsx  know-before-you-go.tsx  welcome.tsx  # the way in (D298)
    admin.*.tsx              # the admin console (still inside the old AppShell)
  components/
    AppProviders.tsx         # Clerk → Convex → theme
    AuthGate.tsx             # shared resolveEntryRoute → redirect, with the receipt hold (D7, D298)
    AppShell.tsx             # the admin console's chrome
    skater/                  # the skater app (B03): shell, map, lake, panels, sheet, Latest, phone
    admin/                   # admin console pieces
    kit/                     # the design kit (Storybook)
    ui/                      # shadcn/ui (Base UI) pieces the admin console still uses
  lib/  stores/              # pure logic + zustand stores (+ tests)
  styles/app.css             # Tailwind + design-token → CSS-variable bridge (+ shadcn aliases)
  router.tsx  start.ts       # router factory (+ Sentry tracing) · Clerk + Sentry middleware
  client.tsx  server.ts      # client + server entries (each loads its Sentry instrument first)
  instrument.client.ts       # client Sentry.init (D29)
  instrument.server.ts       # server Sentry.init (D29)
```

Entry-route resolution (`resolveEntryRoute`), the season rule and DOB parsing are shared
with mobile via `@skating/core` (D7) — this app only adds the web-specific redirect mapping
(`src/lib/authZone.ts`).

## Map + reports (Phase 02a)

The Map page (`/`) is an **interactive** MapLibre GL map (D5/D6/D47/D48/D49). One `MapView` stays
mounted under a pathless `_map` layout so pan/zoom survive opening a drawer; the map's viewport bbox
**and current integer zoom** pick the map's tiles (`mapTiles.mapTile`, B01-3x), where the zoom powers the **D49**
in-query prominence filter (wide views return the few prominent bodies — a boosted Lake Morey
guaranteed — not a read-capped slice). On open it frames on the browser geolocation fix when inside
the pilot region (D12/D20), else the default Vermont view. WebGL needs the DOM, so it's **client-only**
(a mounted gate) and the pure logic (style, feature/viewport transforms, framing, feature-id lookup)
lives in the testable `src/lib/waterMap.ts` while the map component was the untestable WebGL
shell (today `components/skater/map/SkaterMapCanvas.tsx`) (coverage-excluded via the `src/lib`-only coverage `include`).

**The loop (D47).** Tapping a lake highlights it (MapLibre feature-state) and opens a **drawer**
(shadcn `Sheet`, non-modal so the map stays usable behind it). Selection is **URL-backed and
deep-linkable** — `/water/$id` (detail: area, report feed by skate time, "Add a report") and
`/report/$id` (a report's fields in imperial, photos, author). Both silently follow a merged body to
its survivor and show a friendly "not available" panel for a removed/unlisted target. The drawers
push highlight / fly-to / photo pins up to the map via `MapSelectionContext`.

**Report create (§5).** "Add a report" opens a form (`Dialog`) — ice types / surface tags / quality /
sky / precip on toggle groups, multi-reading thickness (value ⇄ range, measured/estimated), manual
conditions, notes, skate time, and an optional **put-in pin** the skater drops on the map (arms a
pin-drop mode; sets `reports.point`). Reports are **always public** (D13 — no visibility control);
under-18 accounts are **read-only** (D41), shown a notice instead of the form. Imperial
input → metric storage (D25) via the pure `src/lib/reportForm.ts`, validated by `@skating/core`'s
`validateReportInput` before submit. **Photos** run a browser-only pipeline (`components/photoPipeline.ts`):
HEIC→JPEG decode (`heic2any`) → EXIF GPS read (`exifr`) **before** a downscale + EXIF-strip re-encode
(`browser-image-compression`) → Convex storage upload → `photos.create`, with the GPS coord sent
**only** on the per-photo `placeOnMap` opt-in (D31/D42; the server re-drops it regardless). The web
form is ephemeral (no drafts — that's the mobile offline queue, D30).

**Basemap.** `VITE_PMTILES_URL` picks the Protomaps `.pmtiles` vector source; blank falls back to a
live `build.protomaps.com/<date>` dated build (fine for local dev, but must be set for prod — the old
demo bucket is dead). PR#5 first self-hosted a **Vermont** extract (z0–14, ~280 MB) on Convex file
storage; **Phase 02b** widened it to the **5-state Northeast** (~948 MB) on **Cloudflare R2** (zero
egress; it outgrew the Convex free plan the project was on then) — a `VITE_PMTILES_URL` swap, no code change. Build/host/wire
steps live in [`scripts/basemap`](../../scripts/basemap/README.md); the URL is deployment-specific
(dev vs prod), so set it per environment (local `.env` + Vercel). Font/sprite assets stay on Protomaps' hosted CDN.
**Attribution** ("© OpenStreetMap contributors", ODbL) is always visible via a non-compact
`AttributionControl` — a launch gate (`04-integrations.md`) — and is independent of the tile host.

## Setup

```bash
cp .env.example .env     # then fill in real keys (see below)
```

`.env` (gitignored) holds:

| Var | What | Where from |
|---|---|---|
| `CLERK_PUBLISHABLE_KEY` | Clerk client key (`pk_…`) — read server-side by the SDK | Clerk dashboard → API keys |
| `CLERK_SECRET_KEY` | Clerk secret (`sk_…`) — **server-only** | Clerk dashboard → API keys |
| `VITE_CONVEX_URL` | Convex deployment URL (public, client) | `pnpm convex-dev` / Convex dashboard |
| `VITE_PMTILES_URL` | Basemap `.pmtiles` URL (public; blank ⇒ a live Protomaps dated build, dev only) | The self-hosted Northeast extract's Cloudflare R2 URL (Phase 02b) — see [`scripts/basemap`](../../scripts/basemap/README.md) |
| `VITE_BATHYMETRY_PMTILES_URL` | Contour `.pmtiles` URL (public; blank ⇒ the layer never mounts) | The bathymetry archive alongside the basemap — see [`scripts/bathymetry`](../../scripts/bathymetry/README.md) |
| `VITE_NAIP_PMTILES_URL` | The console's summer aerial `.pmtiles` URL (public; its `-cells.json` date index is read from beside it; blank ⇒ no *Summer aerial* row and no layer) | The published archive's key under `dev/naip/` in the imagery bucket — see [`scripts/aerial`](../../scripts/aerial/README.md) |
| `VITE_SENTRY_DSN` | Sentry DSN — drives client **and** server (optional) | A **separate** `skating-web` Sentry project (same org as mobile) → project settings |
| `SENTRY_ORG` / `SENTRY_PROJECT` | Source-map upload target (build-time; set on Vercel) | Sentry org slug + the `skating-web` project slug |
| `SENTRY_AUTH_TOKEN` | Enables source-map upload (build-time; set on Vercel) | Sentry → auth tokens. Absent ⇒ upload skipped, build still succeeds |

> **A new build-time var needs `turbo.json` too.** Turbo runs `build` in **strict** env mode, so a
> var it doesn't know about is stripped from the build's environment *and* left out of the cache
> hash — the symptom is a deploy that silently keeps the old value (Vite sees nothing and falls
> back). `VITE_*` is wildcarded in the root `turbo.json` for exactly this reason; anything without
> that prefix (a new `SENTRY_*`, say) has to be listed by hand. This bites only on Vercel — local
> `vite dev` reads `.env` directly and never goes through turbo's filter.

Sentry uses its **own project** (`skating-web`), distinct from the mobile app's project but
in the same org (D29): the two surfaces run different SDKs and ship on different cadences, so
separate projects keep releases, source maps, issues, and alerts clean per platform. A DSN is
per-project, so `VITE_SENTRY_DSN` is the web project's DSN — never the mobile one.

Convex/Sentry fall back to inert placeholders, so the app **builds** without them. **Clerk is
different from mobile:** `@clerk/tanstack-react-start` reads its keys server-side and expects
them present, so a real Clerk key pair is needed to *run* the dev server (build/CI don't need
it). Clerk also needs a JWT template named `convex` and `CLERK_JWT_ISSUER_DOMAIN` set on the
Convex deployment (D26) — same as mobile.

## Run

```bash
pnpm --filter @skating/web dev     # http://localhost:3000
```

## Deploy (Vercel — you own this)

Vercel is the target (D27). On first deploy: create a project from this repo, set the
**Root Directory** to `apps/web`, add the env vars above as project env, and let Vercel
detect TanStack Start. If the auto-detected build target needs pinning, set it on the
`tanstackStart({ target: 'vercel' })` plugin option in `vite.config.ts` — confirm on the
first deploy. (Prereq: a Vercel account, on the Phase 00 lead-time list.)

## Test / typecheck

```bash
pnpm --filter @skating/web test          # Vitest (+ coverage)
pnpm --filter @skating/web check-types   # tsc --noEmit
pnpm --filter @skating/web build         # production build (regenerates routeTree.gen.ts)
```

## Deferred (later phases, intentionally not here)

- Low-detail outlines + lazy-load full geometry on tap (a query-payload lever, Phase 02a+).
- Report **comments** (Phase 03); **bounties** on the map (D47, later); real **Newsfeed** (Phase 06).
- **Block filter** — reports are always public (D13, no follow graph), so reads gate on moderation
  only for now; the viewer↔author **block** subtraction lands in Phase 03 through `@skating/core`'s
  `canViewReport` (already the read seam), so it flips on with no report re-write.
- **Offline draft queue** + native map — the mobile follow-on (§6, D9/D30; §6.2 shipped on mobile).
  The web form is ephemeral by design.
- Signed-out viewing of public bodies/reports (deep links are auth-gated for the alpha).
- PostHog analytics/session replay (D29, "later").
- Clerk component theming to match the FUI palette; a richer auth-flow polish pass.
- Deeper component test coverage as real screens land.
