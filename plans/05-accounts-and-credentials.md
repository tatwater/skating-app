# Accounts & credentials — the register

Every external account the project depends on, the credential each one yields, and **where that
credential lives** per environment. This is the doc the prod cutover reads; the release mechanics
are [`docs/deployment-and-release.md`](../docs/deployment-and-release.md), the vendor choices are
[`03-tech-stack-options.md`](./03-tech-stack-options.md), and the data sources are
[`04-integrations.md`](./04-integrations.md).

**Kept current by a test.** `packages/guards/src/credentialsRegister.test.ts` collects every
environment variable the backend, the pipelines and the two clients read, and fails the build if
one is missing from § 2 below. Add a variable → add its row in the same PR.

Legend: ✅ set up · ⬜ not yet · ❔ unknown · 🚫 deliberately not · 💰 paid · ⏳ has a lead time

> **Cost posture (D35):** hosted free tiers over self-run infrastructure, under ~$100/mo at ~1,000
> users. The paid rows below are the whole bill.

---

## 1. The account register

### Platform and tooling

| Account | For | Dev | Prod | Credential → where it lives | Notes |
| --- | --- | --- | --- | --- | --- |
| **Convex** — project `skating-app` | database, functions, file storage | ✅ `agile-bee-397` | ⬜ `diligent-guanaco-965` **uninitialized** | deployment env vars (§ 2a) · `CONVEX_DEPLOYMENT` in `packages/convex/.env.local` · `CONVEX_DEPLOY_KEY` for loaders (production's code deploys only from the Deploy production workflow) | the cutover's first blocker is Clerk's prod vars (D-and-R doc § Prod cutover) |
| **Clerk** — instance `polite-lemming-64` | auth on both surfaces | ✅ dev instance: an emailed code, Google, Apple and a phone code (D475), no password | ✅ prod instance set up 2026-12-19 (the runbook's step 1.1: application name *Gli*, support `support@skate.report`, sessions 100 days, dev's 7, the `convex` JWT template matching dev's, the Native API off), sign-up Restricted until step 5.5; Challenge suspicious sign-ups on in both instances (2026-12-20, step 1.1) | `CLERK_SECRET_KEY` + `CLERK_JWT_ISSUER_DOMAIN` + `CLERK_WEBHOOK_SIGNING_SECRET` on Convex · publishable key in both clients | webhook endpoint is **per instance** (§ 3c); password sign-in can never complete on dev |
| **Vercel** — `skating-app` under `teagan-atwaters-projects` | web hosting, previews per PR | ✅ | (same project; points at dev Convex) | `VITE_*` + Clerk keys + `SENTRY_AUTH_TOKEN` in project env | ⚠ the CLI logs into the wrong account easily (`newmoneycompany`, 0 projects) |
| **Expo / EAS** | mobile builds, updates, push | ✅ `development` + `preview` environments | ⬜ `production` environment **empty** | EAS environments carry the `EXPO_PUBLIC_*` set + `GOOGLE_SERVICES_JSON` (file) + `SENTRY_AUTH_TOKEN` + `FONTAWESOME_NPM_AUTH_TOKEN`; `EXPO_ACCESS_TOKEN` (label `convex-dev-push`) on Convex | Android keystore lives **only** on EAS (`Build Credentials Q16AvUyj_E`) |
| **Apple Developer Program** 💰 $99/yr | iOS builds, APNs | ✅ enrolled | — | APNs key uploaded to EAS 2026-09-14 (made by hand at developer.apple.com) | no iOS build has ever been made; no owned iPhone → [`backlog/ios-distribution.md`](./backlog/ios-distribution.md) |
| **Google Play Console** 💰 $25 once | store distribution, Health Connect review | ⬜ **no account** (founder, 2026-09-17) | — | — | not needed for EAS internal distribution; needed before any Play track or Health Connect adapter |
| **Google Cloud org + Firebase project** | FCM (Android push) | ✅ 2026-09-14 | (same project) | FCM V1 service-account key on EAS; `google-services.json` local + EAS file var | the org-policy override story is § 3b |
| **Sentry** — org `teagan-atwater`, projects `skating-web` + mobile | crash / error | ✅ both | — | DSNs in client env (public); `SENTRY_AUTH_TOKEN` on Vercel + EAS for source maps | |
| **PostHog** — one project per deployment (*the founder's ruling, 2026-12-20*) | the web's analytics (D235), and each finalized deletion's erasure (B07-4) | ✅ dev's project, the one that existed before, renamed for dev 2026-12-20; both its Convex names set that day | ✅ a new project of its own, made 2026-12-20; its two Convex names set that day (the founder's word, the preflight confirms them by name); its website token goes on Vercel's Production variables at the runbook's step 4.4, never before | `POSTHOG_PROJECT_ID` · `POSTHOG_PERSONS_KEY` on Convex (§ 2a); `VITE_POSTHOG_KEY` on Vercel per environment (§ 2c) | the website pins what it relies on (`apps/web/src/lib/posthogOptions.ts`: no location from the IP, no replay, exceptions, performance or surveys), so a new project is safe at its defaults; replay stays L12-gated → [`backlog/posthog.md`](./backlog/posthog.md) |
| **GitHub** — the repo, Actions, Greptile app | CI, review, the deploys and dev's refresh | ✅ | — | Actions secrets and variables (§ 2d) | Greptile reviews are metered — one PR per phase |
| **FontAwesome Pro** 💰 one seat | icons | ✅ | — | npm token in `~/.npmrc` (local) + EAS envs + the Actions secret | [`docs/fontawesome-pro.md`](../docs/fontawesome-pro.md); the one recurring paid line item |
| **Figma** | the design system | ✅ | — | — | exports via the SVG pipeline; no key in the repo |
| **Resend** 💰 Pro — Gli's own team | transactional email out; support email in (Phase B06); the group archive's mail in (B08-3a) | ✅ dev, 2026-09-11; Pro since 2026-12-14 (no daily cap; a monthly quota, number unverified, that sent and received mail both count toward) | ⬜ prod needs its own keys | `RESEND_API_KEY` (Sending Access) + `RESEND_INBOUND_API_KEY` (All Access, the inbound ingests only: support's and the group archive's) + `RESEND_FROM_EMAIL` + `SUPPORT_FROM_EMAIL` + `SUPPORT_REPLY_TO_EMAIL` + `OPERATOR_ALERT_EMAIL` on Convex | three domains: `skate.report`, `updates.skate.report`, `post.skate.report`; the root and `post.` receive (§ 3d). Dev and prod share the one account |
| **Vercel** — DNS for `skate.report` | the domain's registration and every mail record (Resend's DKIM TXT, the `send` / `rsend` CNAMEs, the receiving MX, DMARC) | ✅ | — | — | the domain is registered at Vercel and its DNS lives there; the place to look when mail stops verifying. The earlier sending domain (DNS at Squarespace) was deleted from Resend by 2026-12-14 and carries no mail for the app |

### Infrastructure we operate

| Account | For | Dev | Prod | Credential → where it lives | Notes |
| --- | --- | --- | --- | --- | --- |
| **Cloudflare** — R2 | every static artifact and raw archive | ✅ | ⬜ no `prod/` key — `upload-r2.sh <file> prod/<dated-key>` per archive, or point prod at the dated `dev/` objects; custom domains ✅ 2026-12-19, `tiles.gliapp.co` on `skating-basemap` and `imagery.gliapp.co` on `skating-imagery`, the same CORS policy on both (`docs/deployment-and-release.md` step 1.1); a cache rule is not recorded as set | one R2 API token per script, in gitignored config: `scripts/basemap/RCLONE_SETUP.md`, each `mirror-r2.sh`'s rclone remote, Fly's staged `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_ENDPOINT` / `R2_BUCKET` | buckets: `skating-basemap` (basemap ×2, bathymetry; public `r2.dev` subdomain) · `skating-imagery` (the winter frames and their `index/*.json`, served as `VITE_IMAGERY_ARCHIVE_URL` from **its own** public `r2.dev` host at the bucket's root — not `skating-basemap`'s, as this row said until B05 checked it by hosts and names on 2026-11-25, G-6; the summer aerial goes here too, under `dev/naip/`) · `skating-raw-lake-osm` · `skating-raw-lake-depth` · `skating-raw-wind-climate` |
| **Cloudflare** — Analytics (R2's stored bytes) | the Cost Ledger's R2 meter (B01-8f, D361) | ✅ both set on dev; the R2 meter has rows for 16 days from 2026-12-02 (read 2026-12-17) | ⬜ its own token at the cutover | `CLOUDFLARE_ACCOUNT_ID` · `CLOUDFLARE_ANALYTICS_TOKEN` on Convex (§ 2a): one account API token, *Account Analytics › Read* only, made as § 2a says | the R2 account's, so no new sign-up; the GraphQL Analytics API, four requests a day |
| **Cloudflare** — Workers | `open-meteo-proxy`, the app's door to Open-Meteo (D355) | ✅ deployed (`packages/open-meteo-proxy/README.md`); dev's two names are set, read by name 2026-12-24 | ✅ both names set 2026-12-24, three days after the cutover, which had no step for them (D504) | the Worker secret `OPEN_METEO_PROXY_KEY`, the same value as Convex's (§ 2a, § 2e) | free plan: 100,000 requests a day against the app's ~1,000–2,100 in season; the R2 account's, so no new sign-up |
| **Fly.io** 💰 ~$5/mo when cutting | the imagery granule box, per-job Machines | ✅ app `skating-imagery`, region `sjc` | — | `FLY_API_TOKEN` local; `R2_*` + `AWS_*` (anonymous Earth Search reads) staged on the app | read the imagery README's *six ways to get this wrong* before any `fly` command; secrets are `--stage`d and stay "Staged" forever, correctly · Phase B05 (building) runs the summer aerial on the same app under its own image label (`AERIAL_IMAGE`, never `FLY_IMAGE`): the work tiles in `ams`, beside Planetary Computer's blobs, the assembler in `iad` (`FLY_ASSEMBLE_REGION`, beside the bucket — unverified, see `scripts/aerial/README.md`); its archive is in `skating-imagery`, which the staged R2 token already writes, so G-6 needs no new credential |

### Data and API keys

| Account | For | State | Credential → where it lives | Notes |
| --- | --- | --- | --- | --- |
| **OpenRouteService** (HeiGIT) | drive-time isochrones (Phase 04), `foot-hiking` approaches (A06d) | ✅ | `ORS_API_KEY` on Convex; the ETL reads the same key | portal is <https://account.heigit.org>; measured quotas in § 3a · production uses dev's key (the founder's choice, 2026-12-20: a second key would need a second account, and dev's use is small after the cutover), so dev and production draw on one daily quota; revisit if a limit is hit |
| **Geoapify** | address autocomplete for a typed home (B03 §11) | ✅ the key is set on dev; production gets the same key at the cutover | `GEOAPIFY_API_KEY` on Convex | free plan, no card: 3,000 credits/day, 5 req/s; production uses dev's key (the founder's choice, 2026-12-20, as for ORS), so the two draw on one daily quota; the key rides in the query string, so request URLs are never logged; terms and attribution in `04-integrations.md` § Geocoding |
| **YouTube Data API v3** — a key in each of two Google Cloud projects: dev's in the Firebase project, production's in *Gli Production* | whether a lake camera's stream is live and may be embedded (Phase B10) | ✅ dev's seen by name; production's set, the founder says (2027-01-01), not yet seen by name | `YOUTUBE_API_KEY` on Convex | free, no card: 10,000 units a day for each project, with search apart at 100 calls a day; one project for production and one for development is what YouTube's policy guide allows; restricted to this one API, with no application restriction, since Convex calls it; the founder's steps are B10 §10.1; the key goes in a header, never in an address; rules and credits in `04-integrations.md` § Lake cameras, L21 |
| **NREL WIND Toolkit** | winter wind roses | ✅ | `WIND_TOOLKIT_API_KEY` + `WIND_TOOLKIT_EMAIL`, local `.env` in `scripts/wind-climate` | free, instant at <https://developer.nlr.gov/signup/>; the host moved from `developer.nrel.gov`, hence the variable name |
| **Strava API app** | push to Strava (`activity:write`) | ✅ registered | `STRAVA_CLIENT_ID` + `STRAVA_CLIENT_SECRET` on Convex; `WEB_APP_URL` for the OAuth return | callback domain `agile-bee-397.convex.site` — confirmed on the dashboard 2026-09-20; athlete cap lifted to 10 the same day (new apps start single-player); no real OAuth round-trip has run yet · **moves to production at the cutover** (the founder's choice, 2026-12-20): Strava allows one API app per account, so production gets the same id and secret (the runbook's step 1.4) and the callback domain becomes `diligent-guanaco-965.convex.site` at step 5.4, when dev's two names are unset and dev's Strava turns off; asking Strava to raise the cap of 10 before many people connect is owed · the push subscription for Strava's deauthorization webhook (D487, `STRAVA_WEBHOOK_SECRET`), one per app, is made on production after step 5.4 |
| **Garmin Connect Developer Program** | Garmin activity delivery for the invitation to report (`backlog/partnerships.md`) | ✅ accepted 2026-12-20 | `GARMIN_CLIENT_ID` + `GARMIN_CLIENT_SECRET` + `GARMIN_WEBHOOK_SECRET` on **production's** Convex only (§ 2a); `WEB_APP_URL` for the sign-in's return | the founder's account and Gli's one app there; the sign-in returns to `https://skate.report/garmin/callback`; switched on by `docs/deployment-and-release.md` § *Switching Garmin on*; everything Garmin-specific is in `packages/convex/convex/garmin/`; account deletion erases a Garmin-delivered track (D485) |
| **Google Photos Picker** — dev: OAuth client *Skating App – Photos* in the Firebase Cloud project; production: its own client in its own Google Cloud project, *Gli Production* (2026-12-21), so the two hold different client ids and secrets | the web's *From Google Photos* (A10-8, D207): scope `photospicker.mediaitems.readonly` (Google labels it sensitive), one consent per use, no refresh token | ✅ dev's created 2026-09-28; production's 2026-12-21, the Picker scope added and a pick proven on `skate.report` that day; Google's verification still owed (`docs/google-oauth-verification.md`) | `GOOGLE_PHOTOS_CLIENT_ID` + `GOOGLE_PHOTOS_CLIENT_SECRET` on Convex | a Web application client; redirect `<WEB_APP_URL>/google-photos/callback` (the web app's page completes the pick as the signed-in person, so the flow reads `WEB_APP_URL` too, and runs only where that page is deployed); the project stays in production (Clerk's Google client shares it, and publishing status is project-wide), so until Google verifies the scope a picker sees the *unverified app* screen, capped at 100 users. Production's project is the one submitted for verification: `skate.report` in Search Console, the branding page and a screen recording made by the founder himself, all still owed (`docs/google-oauth-verification.md`); the button stays hidden until both variables are set |
| **Google sign-in** — an OAuth client in Google Cloud's production project, which holds only `skate.report` addresses | *Continue with Google* on production (D475) | ⬜ owed — step 1.1's check printed no client id on 2026-12-19 | client id and secret in production Clerk's Google connection, nowhere else | a Web application client; redirect `https://clerk.skate.report/v1/oauth_callback`; consent screen **In production**, its support address `support@skate.report`; its own project because Google's OAuth policy wants production apart from testing and verifies every domain in a project; dev runs on Clerk's shared development credentials and has no client of its own |
| **Sign in with Apple** — App ID `com.teaganatwater.gli`, a Services ID and a key, in the founder's Apple Developer account | *Continue with Apple* on production (D475) | ✅ step 1.1's check found its client id on 2026-12-19 | the Services ID, team ID, key ID and the key's private file in production Clerk's Apple connection; Apple lets the key's file be downloaded once, and the founder keeps it, never the repo | return URL `https://clerk.skate.report/v1/oauth_callback`; the Private Email Relay's sources are the one Clerk's connection names plus `skate.report`, `updates.skate.report` and `post.skate.report`, or mail to a hidden address is dropped; dev runs on Clerk's shared development credentials |

### No account, by design

Sources the pipelines and the app read with no registration, listed so nobody goes looking for one:
**Open-Meteo** (no key; non-commercial free tier, D158) · **NWS `api.weather.gov`** (a `User-Agent`
header only) · **AWS Earth Search** (anonymous STAC; Sentinel-2/-1) · **Microsoft Planetary
Computer** (anonymous STAC and SAS tokens; NAIP for Phase B05's summer aerial, building) · **USGS** — 3DEP EPQS, 3DHP
live, The National Map downloads (its live NAIP service went with B05-2) · **Geofabrik** · **US Census TIGER** · **Natural Earth** ·
**Protomaps builds** · the state bathymetry portals (MassGIS, Maine GeoLibrary, NH GRANIT, VCGI,
VT ANR) · **HydroLAKES**, **GLOBathy**, **LAGOS-US** (EDI), **ALSC**, **NYSDEC CSLAP**.

### Not set up, on purpose

| Account | Why not | Trigger |
| --- | --- | --- |
| **COROS / Polar** partner programs ⏳ weeks | no applications submitted (founder, 2026-09-17); nothing to build against until one lands | the founder submitting them → [`backlog/partnerships.md`](./backlog/partnerships.md) |
| **Google Health Connect** review | needs the Play account first | with Play |
| **Meta / Facebook developer app**, Google Groups access | Q8 / L5 — the inbound bridge is legal-gated | the feasibility + consent pass |
| **Copernicus Data Space** | never needed — Earth Search serves the same data anonymously | a Sentinel product Earth Search lacks |
| **Planet** 💰 quote-based · **Windy** 💰 €990/yr | evaluated and declined/deferred (D75) — [`research/imagery-and-weather-vendors.md`](./research/imagery-and-weather-vendors.md) | Planet: real imagery usage **and** a missed freeze event; Windy: a MapLibre-compatible path |
| **Lawyer** (Q10) | the one engagement that clears L1–L4 + L11 | before any launch past the friends alpha |

---

## 2. Where every secret lives

The same name never means two things, and a value lives in **one** place per environment. Names
only — values are never in the repo.

### 2a. Convex deployment env vars (`pnpm convex-dev env set NAME value`; prod: `--prod`)

Read by running functions only; `.env.local` values are read by the CLI, never by functions.

The preflight (`scripts/deployment-data`, B07 §3.1) checks this table against a deployment by name,
never by value, from its own list (`src/variables.ts`), which `packages/guards` holds equal to what
the backend reads and to this table. Each name has a level per tier: **required** (unset fails),
**owed by launch** (listed; fails only under `--launch`, production's last check), **optional**
(listed with what is off without it), or **never** (set fails: the knobs below). On dev,
`R2_BUCKET` and `FLY_APP` are required: dev names its own bucket and app since the cutover's
handover, and the switch that let dev write the shared data until then is gone from the code (B07
§14), so the preflight only warns if it is still set somewhere. A name the backend doesn't read
yet (`NAIP_MANIFEST_URL`) joins the list the day it does. `CUT_EXPECTED_BUCKET`, named in the R2 row,
is a Fly Machine variable, not a Convex one.

| Variable | Dev | Prod | Secret? |
| --- | --- | --- | --- |
| `DEPLOYMENT_TIER` | ⬜ owed — `dev`, set **before** B07-1a merges, so no dev deploy of main runs without it (B07 §2.3, D465): the one reader of the tier (`convex/lib/deployment.ts`). Only an exact `production` is production; unset, blank, anything else, or a value the deployment's own host contradicts (`production` on dev's host, `dev` on prod's) is no tier: mail marked dev's, test groups only, no production-only cron, the Inbox seed refused (it runs on an explicit `dev` only) — logged once by name, never by value | ⬜ `production`, before its first deploy | no |
| `CLERK_JWT_ISSUER_DOMAIN` | ✅ | ✅ exactly `https://clerk.skate.report`, set 2026-12-19 (the founder's report; the runbook's step 1.4 preflight confirms it by name) | no |
| `CLERK_SECRET_KEY` | ✅ | ✅ 2026-12-19 (the founder's report; step 1.4's preflight confirms it) | **yes** |
| `CLERK_WEBHOOK_SIGNING_SECRET` | ✅ 2026-09-15 | ✅ 2026-12-19, its own endpoint's secret (the founder's report; step 1.4's preflight confirms it) | **yes** |
| `EXPO_ACCESS_TOKEN` | ✅ | ⬜ | **yes** |
| `ORS_API_KEY` | ✅ | ⬜ dev's key, copied at the runbook's step 1.4 (one daily quota for both, the founder's choice, 2026-12-20) | **yes** |
| `GEOAPIFY_API_KEY` | ✅ set (absent reads as `off`) | ⬜ dev's key, copied at step 1.4, as for ORS | **yes** |
| `YOUTUBE_API_KEY` | ✅ 2027-01-01 — Phase B10: dev's own key (B10 §10.1), read by the lake cams' checker and sent in a header, never in an address. Unset, no YouTube camera is checked or shown, each scheduled run is marked failed and says why, and still pictures go on | ❔ the founder says it's set (2027-01-01); not yet seen by name — production's own key, never dev's | **yes** |
| `RESEND_API_KEY` | ✅ the "Dev Send" key: **Sending Access**, all domains. Never widened; reading received mail has its own key, below | ⬜ prod key | **yes** |
| `RESEND_INBOUND_API_KEY` | ✅ 2026-12-14 — a second key, **All Access** (Resend offers only All Access or Sending Access), for fetching received email. Convex only: never in a local env file, on Vercel or in EAS. Read only by `convex/lib/resendInbound.ts`: `fetchReceivedEmail` (B06-2, one `GET /emails/receiving/{id}`), called by support's inbound ingest (`convex/supportInbound.ts`) and, since B08-3a, by the group archive's (`convex/groupMail.ts`, which imports it and never reads the variable itself), and, since B06-6 (2026-12-14), `fetchImageAttachment` — called by the image keep run (`convex/emailImagesKeep.ts`, an action in Convex's Node.js runtime, which imports it and never reads the variable itself) — which asks for one attachment's download address (`GET /emails/receiving/{id}/attachments/{attachment_id}`) and only that — the download itself goes to `cdn.resend.app` without the key, and nothing is followed through a redirect; a guard in `packages/guards` fails if any other file reads it, or if the module reads any other variable, exports anything but those fetches, or names another API address or host. An All Access key can also send and manage the account, and since dev and prod share one Resend account it can fetch any email received on it — which is why its reader is fenced | ⬜ its own key at cutover | **yes** |
| `RESEND_WEBHOOK_SECRET` | ⬜ owed — the signing secret of the Resend webhook for `email.received` pointed at dev's `https://<deployment>.convex.site/resend-inbound` (B06-2). Unset, every delivery is answered 500 (the route reads as misconfigured in Resend's log, and Resend's retries hold the mail until it is set) | ⬜ its own endpoint + secret | **yes** |
| `SUPPORT_INBOUND_EMAIL` | ⬜ owed — `support+dev@skate.report` (B06-2): the address whose mail this deployment files as tickets — exactly it, or it carrying a reply token. Unset or blank, nothing is routed to support and every delivery is acknowledged with nothing stored. Also the domain whose senders are refused as our own | ⬜ the bare `support@skate.report` at cutover | no |
| `GROUP_MEMBER_EMAIL` | ⬜ owed — `gli@post.skate.report` (B08-3a, D452): Gli's member address, which joins the four skating groups; mail addressed to it exactly (`to`, `cc` or `received_for`, no tag) goes to the group archive. Unset or blank, nothing is archived. Dev and prod share the Resend account and both receive every webhook, so only one deployment may hold an address: dev holds it until the cutover | ⬜ `gli@post.skate.report` at cutover, unset on dev the same day | no |
| `RESEND_FROM_EMAIL` | ✅ an address at `updates.skate.report`, as set up 2026-12-14 | ⬜ | no |
| `AUTH_FROM_EMAIL` | ⬜ owed — `Gli <auth@skate.report>` (B08-2, D444): the sender of sign-in, sign-up and new-address codes and the account notices, sent in place of Clerk's. Unset or blank, every `email.created` is acknowledged and Clerk's own delivery is the only one, so it is set before Clerk's per-template delivery is turned off, never after | ⬜ the same address at cutover | no |
| `OPERATOR_ALERT_EMAIL` | ✅ | ⬜ | no |
| `POSTHOG_PERSONS_KEY` | ✅ set 2026-12-20 from dev's project; `analyticsErasure:sendOwed` then answered `queued: 0` — B07-4: a PostHog **project secret API key** (`phs_…`) on this deployment's own project (`POSTHOG_PROJECT_ID`), with the one scope `person:write`, the narrowest credential PostHog offers for this (such a key may take no person action but the bulk delete). Read only by `convex/analyticsErasure.ts`, which sends one `POST https://us.posthog.com/api/projects/<POSTHOG_PROJECT_ID>/persons/bulk_delete/` per finalized account deletion: the person PostHog knew by that Clerk user id, with their events. Unset or blank — or `POSTHOG_PROJECT_ID` unset — each deletion's PostHog step is recorded `owed` (never failed, never done) and the deletion finishes; run `analyticsErasure:sendOwed` once both are set. Each deployment has its own: production has a PostHog project of its own (made 2026-12-20), ending D235's single project, so a key from dev's project must never be set on prod | ✅ set 2026-12-20 from prod's own project (the founder's word) | **yes** |
| `POSTHOG_PROJECT_ID` | ✅ set 2026-12-20 — B07-4: the numeric id of the PostHog project this deployment's website sends to (dev's today is 717021), read beside `POSTHOG_PERSONS_KEY` by `convex/analyticsErasure.ts` to say which project's person to delete. No default on purpose: a wrong project answers the delete with success and leaves the person's data where it is. Unset, blank or not a number, the step is `owed` | ✅ set 2026-12-20, prod's own project's id (the founder's word), which the web's production `VITE_POSTHOG_KEY` must match at step 4.4 | no |
| `SUPPORT_FROM_EMAIL` | ✅ 2026-12-14 — `Gli Support <support@skate.report>`, as set up that day (B01-5f, D284); absent, a support reply reads `failed`, never sent from `RESEND_FROM_EMAIL`. No real reply has gone end to end yet (backlog row In1) | ⬜ | no |
| `SUPPORT_REPLY_TO_EMAIL` | ✅ 2026-11-23; since 2026-12-14 a `+dev` form of the support address — optional: the mailbox a skater's answer to a support reply goes to (sent as the reply's reply-to); unset, blank or not one address, a reply goes with no reply-to, and sending doesn't wait on it | ⬜ | no |
| `STRAVA_CLIENT_ID` · `STRAVA_CLIENT_SECRET` | ✅ until the cutover; unset at the runbook's step 5.4, when the one Strava app's callback domain moves to production. Unset, Strava is off cleanly: Settings says uploads aren't available, and a push answers not configured | ⬜ the same app's id and secret, at step 1.4 (the founder's choice, 2026-12-20) | id no · secret **yes** |
| `STRAVA_WEBHOOK_SECRET` | ⬜ not set, and not owed: dev has no Strava app (its two Strava names are unset), and Strava allows one push subscription per app — optional, and the preflight lists it as off | ✅ set 2026-12-21, and the subscription made and proven by a real removal (`backlog/partnerships.md`) — optional, the founder's once the cutover's step 5.4 has moved the app to production — D487: Strava's deauthorization webhook lives at `https://<deployment>.convex.site/strava/webhook/?key=<this secret>` (in the query only: Convex's log shows a path; replaced 2026-12-25), and the same value is the subscription's `verify_token`. 32 to 128 letters, digits, `-` or `_` (`openssl rand -hex 32`), compared in constant time; unset, blank or any other shape, the route answers as a path nothing routes and `stravaWebhook:subscribe` refuses. Set on the dashboard, then subscribe once (`backlog/partnerships.md` *Strava's deauthorization webhook*). Changing it orphans the subscription until the steps there are finished. Needs `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET`; the preflight warns when it is set without them | **yes** |
| `GARMIN_CLIENT_ID` · `GARMIN_CLIENT_SECRET` | never: Gli has one app at Garmin and its sign-in returns to production's website, so the preflight fails with either set on dev. Unset, Garmin reads as not available | ⬜ the founder's, when he switches Garmin on (`docs/deployment-and-release.md` § *Switching Garmin on*) — B09 §10 | id no · secret **yes** |
| `GARMIN_WEBHOOK_SECRET` | never, as above | ⬜ with the two above — B09 §10: Garmin sends skates to `https://<deployment>.convex.site/garmin/notify/?key=<this secret>`. 32 to 128 letters, digits, `-` or `_` (`openssl rand -hex 32`), compared in constant time; unset, blank or any other shape, the address answers as a path nothing routes. Changing it means giving Garmin the new address | **yes** |
| `GOOGLE_PHOTOS_CLIENT_ID` · `GOOGLE_PHOTOS_CLIENT_SECRET` | ✅ 2026-09-28 | ✅ 2026-12-19, set by the founder ahead of the cutover's step 1.4 (his word; that step confirms them by name) | id no · secret **yes** |
| `WEB_APP_URL` | ✅ the Vercel deployment URL | ⬜ `https://skate.report`, the apex (B07 §12, 2026-12-18): email links and OAuth returns are built from it, and the email-image route answers only its origin | no |
| `IMAGERY_ARCHIVE_URL` | ⬜ owed — A06i live imagery; the same base as web's `VITE_IMAGERY_ARCHIVE_URL` | ⬜ `https://imagery.gliapp.co`, the website's own base (B07 §3.1) | no |
| `R2_ACCESS_KEY_ID` · `R2_SECRET_ACCESS_KEY` · `R2_ENDPOINT` · `R2_BUCKET` | ⬜ owed — A06i lists `frames/` and writes `index/` in `skating-imagery` (`R2_BUCKET` defaults to it). `skating-imagery` is production's: set or defaulted, it is refused on any deployment but production, the one that writes shared data (B07 §2.3, D465), so dev set a bucket of its own at the cutover. `R2_BUCKET` must be a plain bucket name, and `R2_ENDPOINT` exactly R2's account address — `https://<account>.r2.cloudflarestorage.com`, or a jurisdiction's (`<account>.eu.…`, `<account>.fedramp.…`), nothing after it but one slash, never the bucket-first `<bucket>.<account>.…` — or imagery is off here by the variable's name. A loopback address is accepted for a local stand-in. The pump passes its bucket to each cut as `CUT_EXPECTED_BUCKET`, a Machine env var, not a Convex one. Until the cutover dev's keys are a token for production's bucket; at the runbook's step 4.1, before the names change, they become a token of dev's own scoped to `skating-imagery-dev` alone (a second one, beside the one staged on dev's Fly app), and step 5.8 deleted the old one on 2026-12-21, after production's cutter, which used the same token, had a new one of its own staged and this Mac's loaders a new one in their rclone remote (the runbook's step 5.8); no key that sat in dev's Convex works anywhere now | ⬜ its own token, scoped to `skating-imagery` alone: neither the one staged on the Fly app nor dev's old one (step 1.4) | key id no · secret **yes** |
| `FLY_API_TOKEN` · `FLY_IMAGE` · `FLY_APP` · `FLY_REGION` | ⬜ owed — A06i spawns cut Machines; `FLY_IMAGE` is the pinned cutter image, `FLY_APP`/`FLY_REGION` default to `skating-imagery`/`sjc`. The `skating-imagery` app is production's: set or defaulted, it is refused on any deployment but production (B07 §2.3, D465), so dev set an app of its own at the cutover. `FLY_APP` must be a plain app name, or imagery is off here by the variable's name. Dev's `FLY_API_TOKEN` is a deploy token scoped to dev's own app from the runbook's step 4.1; the one it held before is revoked at step 5.8 | ⬜ a new deploy token for `skating-imagery` (step 1.4): made 2026-12-20 under flyctl's default name, `flyctl deploy token`; a rerun names it `production-convex`. Dev's old one, `convex-dev-live-imagery`, was revoked at step 5.8 on 2026-12-21 | token **yes** |
| `NAIP_MANIFEST_URL` | ⬜ planned — Phase B05 (building): the public URL of the published summer aerial's manifest, which the July check diffs against; set at publish beside the web's `VITE_NAIP_PMTILES_URL` | ⬜ | no |
| `FLY_API_URL` | a knob, **never set on dev or prod** — B01-8b-2: replaces both of Fly's hosts (the Machines API and the log API) with a local stand-in, for a proof on a throwaway backend only | never | no |
| `IMAGERY_STAC_URL` | a knob, **never set on dev or prod** — B01-8b-2: replaces Earth Search (the poll's STAC catalog) with a local stand-in, for a proof on a throwaway backend only | never | no |
| `OPEN_METEO_BASE_URL` | a knob, **never set on dev or prod** — B01-8c-1: replaces Open-Meteo's hosts with a local stand-in — since D355 for every Open-Meteo request, both `/v1/forecast` and `/v1/archive` (the archive, the weather-since fetch, the hazard refresh, a report's conditions, the season watch and its history fill, the imagery gate), and ahead of `OPEN_METEO_PROXY_URL` — for a proof on a throwaway backend only; honored only when it is a plain `http:` loopback URL (`127.0.0.1`, `localhost`, `::1`) **and** the deployment is local (`CONVEX_CLOUD_URL` unset or loopback), so a cloud deployment ignores it and logs the name | never | no |
| `OPEN_METEO_PROXY_URL` | ✅ set (read by name 2026-12-24) — D355: the deployed Worker's `https://open-meteo-proxy.<subdomain>.workers.dev`; set **after** the key. Unset or blank: Open-Meteo direct, as before. Set wrong (not `https`, credentials, a query): every Open-Meteo request fails as a misconfiguration, never quietly direct; loopback `http` only on a local backend. Rollback: unset it | ✅ set 2026-12-24 (the preflight confirms it by name); required there since D504, so the preflight fails for as long as a rollback lasts | no |
| `OPEN_METEO_PROXY_KEY` | ✅ set (read by name 2026-12-24) — D355: the Worker's shared key (≥ 32 visible characters, `openssl rand -hex 32`), sent only to the Worker in `x-om-proxy-key`; the same value is the Worker's own secret of the same name (§ 2e). Alone, it routes nothing | ✅ set 2026-12-24, before the address (the preflight confirms it by name); required since D504 | **yes** |
| `NWS_BASE_URL` | a knob, **never set on dev or prod** — B01-8c-1: replaces NWS's alerts host with a local stand-in, under the same loopback-and-local-deployment guard as `OPEN_METEO_BASE_URL` | never | no |
| `LAKE_CAMS_BASE_URL` | a knob, **never set on dev or prod** — B10: sends every request the lake cams make, to YouTube and to every camera's owner, to a local stand-in, as `<base>/<host>/<path>`, under the same loopback-and-local-deployment guard as `OPEN_METEO_BASE_URL` | never | no |
| `CLOUDFLARE_ACCOUNT_ID` · `CLOUDFLARE_ANALYTICS_TOKEN` | ✅ both set on dev (read 2026-12-17: the R2 meter has rows for 16 days from 2026-12-02, the newest updated 2026-12-17T03:20Z) — B01-8f (D361, Ma124): the Cost Ledger's R2 meter. The founder creates an **account API token** in the Cloudflare dashboard (the path as of 2026-12-20, per Cloudflare's *Create API token* and *Account API tokens* docs read that day; the older *My Profile › API Tokens › Create Custom Token* screens are gone): the profile icon → **Settings** → **Account settings** → **Access management** → **Account API tokens** → **Create token**; a name; under **Policies** (or **Permission policies**), **Start from scratch** → **Start with an Account policy**, scope **Entire Account** (the one account that holds the R2 buckets); the one permission **Account Analytics**, **Read**, no zone, no other permission; no expiry or a long one; create, and copy the secret, which shows once. A user token (**User settings** → **API credentials** → **API tokens**) would work too, but on 2026-12-20 the founder's user-token list was empty, so dev's is an account token, and production's is made the same way. Then he sets both on dev. The meter reads `r2StorageAdaptiveGroups` from `https://api.cloudflare.com/client/v4/graphql` once a metrics-rollup tick (four a day). Unset or blank (either one): R2 is inert — no schedule, no row, no error. Rollback: unset either | ⬜ at cutover, if prod meters R2 | account id no · token **yes** (read-only) |
| `REFRESH_DISPATCH_TOKEN` | ⬜ owed when refreshes are switched on — B07-5: a **fine-grained** GitHub token for this repository alone, with **Actions: read and write** and nothing else, a 30-day expiry. GitHub has nothing narrower, so it can do far more than start a refresh: start any workflow by hand with any inputs, re-run, cancel or delete runs and their logs, delete artifacts and caches, turn workflows off or on, approve a fork's run; it can't approve a `convex-production` deployment, touch secrets or variables, or push (`docs/deploy-settings.md` 5.2, which says how to revoke it). Read by the server alone (`devRefresh.start`), which asks GitHub to run `refresh-dev.yml` on main with the press's row id; never sent to a browser, never logged. Unset: the Refresh page says it isn't set up and the press is off. Rollback: unset it | **never** — the preflight fails while it is set on production, and every refresh function refuses there regardless | **yes** |
| `CONVEX_CLOUD_URL` · `CONVEX_SITE_URL` | provided by Convex | provided | no |

### 2b. Mobile — EAS environments (`development`, `preview`, `production`) and local `apps/mobile/.env.local`

`eas config --profile preview --platform android` shows what a build will see. Public unless marked.

| Variable | Notes |
| --- | --- |
| `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` | `pk_test_…` on dev/preview; `pk_live_…` for production |
| `EXPO_PUBLIC_CONVEX_URL` | the deployment URL |
| `EXPO_PUBLIC_PMTILES_URL` · `EXPO_PUBLIC_WORLD_PMTILES_URL` · `EXPO_PUBLIC_BATHYMETRY_PMTILES_URL` · `EXPO_PUBLIC_IMAGERY_ARCHIVE_URL` | R2 archive URLs; blank = layer never mounts (basemap blank falls to the expiring demo bucket) |
| `EXPO_PUBLIC_OFFLINE_BASEMAP` | the Layer-3 device spike, off by default |
| `EXPO_PUBLIC_SENTRY_DSN` | public |
| `GOOGLE_SERVICES_JSON` | EAS **file** variable; local copy gitignored |
| `SENTRY_AUTH_TOKEN` | **secret** — build-time source-map upload; `SENTRY_ORG` / `SENTRY_PROJECT` are committed in `app.config.ts`, not env |
| `FONTAWESOME_NPM_AUTH_TOKEN` | **secret** — `eas-build-pre-install` writes it to `~/.npmrc` on the builder |

### 2c. Web — Vercel project env and local `apps/web/.env`

| Variable | Notes |
| --- | --- |
| `CLERK_PUBLISHABLE_KEY` · `CLERK_SECRET_KEY` | server-side (no `VITE_` prefix); secret key **secret** |
| `VITE_CONVEX_URL` | |
| `VITE_PMTILES_URL` · `VITE_WORLD_PMTILES_URL` · `VITE_BATHYMETRY_PMTILES_URL` · `VITE_IMAGERY_ARCHIVE_URL` | same values as mobile's on Preview (the buckets' `r2.dev` addresses). Production, set at the cutover (the runbook's step 4.4): the basemap and the bands on `https://tiles.gliapp.co`, the winter imagery's base `https://imagery.gliapp.co`; plain config, not secrets. Production sets no `VITE_WORLD_PMTILES_URL`: unset, the map draws the regional archive alone, ending at its edge (`apps/web/src/lib/waterMap.ts`) |
| `VITE_NAIP_PMTILES_URL` | ✅ Production on `https://imagery.gliapp.co` since the cutover (the runbook's step 4.4), plain config — read by the web (`env.naipPmtilesUrl`, Phase B05-2, building), set at the cutover (B05 §10.19): the summer aerial archive's public URL (its `-cells.json` date index is derived from it by core's `naipIndexUrl`, never set apart); local `apps/web/.env.local` in both checkouts and Vercel Preview and Production; web only (mobile has no console); blank ⇒ no *Summer aerial* row and no layer |
| `VITE_SENTRY_DSN` | public |
| `VITE_POSTHOG_KEY` | public project token (write-only). Unset ⇒ analytics inert — no init, no network (D235). Read at build time, so it is per Vercel environment: at the cutover, Production's must be the token of prod's own project — the project whose id is prod Convex's `POSTHOG_PROJECT_ID` — or a deleted account's data sits in a project the deletion never asks |
| `VITE_POSTHOG_HOST` | optional override; blank ⇒ `https://us.i.posthog.com`. Only point it at a reverse proxy that strips `Cookie` — same-origin ingestion sends Clerk's session to PostHog (D235) |
| `VITE_APP_VERSION` | optional; unset → `web` in the support form |
| `SENTRY_ORG` · `SENTRY_PROJECT` · `SENTRY_AUTH_TOKEN` | build-time; token **secret**; without it the plugin skips upload and builds still succeed |
| `VERCEL_ENV` | Vercel's own, already present — `vite.config.ts` reads it at build time and injects it as `VITE_DEPLOY_ENV`, which tags every analytics event (D235) |
| `VITE_DEPLOY_ENV` | not set by hand: build-injected from `VERCEL_ENV`. Set it in local `.env` only to simulate a preview build |

### 2d. GitHub Actions secrets and variables

CI pushes Convex functions to a throwaway local backend, so it needs no deployment credential. The
deploy and refresh workflows (B07-5, D466, D469) hold their keys in GitHub environments that only a
run on main can enter; `docs/deploy-settings.md` sets each one, in order.

| Name | Where | What |
|---|---|---|
| `FONTAWESOME_NPM_AUTH_TOKEN` | repository secret, and the same value as a Dependabot secret | the private icon registry, for every install; Dependabot's pull requests read only Dependabot secrets |
| `CONVEX_DEPLOY_KEY` | `convex-dev` environment secret | dev's deploy key (`dev:agile-bee-397\|…`): the dev deploy and every refresh step that acts on dev. The workflows refuse any other prefix. Made with `deployment:deploy` alone (2026-12-19), and widened for the refresh before it is switched on (`docs/deploy-settings.md` 5.1 lists the permissions) |
| `CONVEX_DEPLOY_KEY` | `convex-production` environment secret | production's deploy key (`prod:diligent-guanaco-965\|…`), behind the founder's approval; `deployment:deploy` alone |
| `REFRESH_SOURCE_KEY` | `convex-dev` environment secret | production's read key, made with `deployment:data:view` alone (its prefix can't show that), given to the refresh's read step alone (§ 2e) |
| `REFRESH_STAFF_IDS` | `convex-dev` environment secret, optional (a secret, not a variable: GitHub prints a step's variables in its public log) | production profile ids whose drawn bodies a refresh brings to dev, or `none`; unset means `none`. Read by the refresh's read step alone; supplying a list waits on the founder |
| `DEPLOY_DEV`, `DEPLOY_DEV_WEBSITE`, `DEPLOY_PRODUCTION`, `REFRESH_DEV`, `DEV_DEPLOY_HOLD`, `PRODUCTION_DEPLOY_HOLD` | repository variables | the switches and the two holds (a campaign on dev or the cutover; a campaign against production); not secrets, and a hold's text shows in public logs |

The environments are named `convex-dev` and `convex-production`, apart from Vercel's **Production**
and **Preview** environments that the repository already holds (GitHub's environment names ignore
case).

### 2e. Local-only and pipeline credentials (all gitignored)

| Where | What |
| --- | --- |
| `~/.npmrc` | the FontAwesome token |
| `packages/convex/.env.local` | `CONVEX_DEPLOYMENT` (which deployment the CLI targets); `CONVEX_DEPLOY_KEY` for loaders that run as admin (never for a deploy: production's code deploys only from the Deploy production workflow) |
| The operator's shell or `packages/convex/.env.local`, never set by us | `CONVEX_SELF_HOSTED_URL` and `CONVEX_SELF_HOSTED_ADMIN_KEY` — the Convex CLI's way to a self-hosted backend. We run none; `@skating/run-log` reads both only to choose a loader's deployment once and pin every call to it (B07-6, D473), as it reads `CONVEX_DEPLOY_KEY`, `CONVEX_DEPLOYMENT_TOKEN` and `CONVEX_DEPLOYMENT`. Never printed |
| The refresh job's secret (B07-5) and the operator's shell | `REFRESH_SOURCE_KEY` — the key the refresh reads production with: `deployment:data:view` only. Read by `scripts/deployment-data`'s `refresh` and `tables` commands alone, never passed to a child process; never named `CONVEX_DEPLOY_KEY`, which the Convex CLI prefers over `--prod` in a job that also imports into dev |
| `scripts/wind-climate/.env` | `WIND_TOOLKIT_API_KEY`, `WIND_TOOLKIT_EMAIL` |
| `scripts/lake-depth/.env.local` → operator's shell | `SCRIPT_SENTRY_DSN` — optional public ingest DSN for `gli-data-scripts`; export it before running `snapshot-elevation` (D278). Not read by Convex, Vercel, or CI. |
| `scripts/basemap/RCLONE_SETUP.md` + each `mirror-r2.sh`'s rclone remote | R2 API tokens (Object Read & Write, scoped per bucket) |
| Cloudflare Worker `open-meteo-proxy` (D355), a Worker secret set by `pnpm dlx wrangler@4.162.0 secret put` — never in `wrangler.toml` or the repo | `OPEN_METEO_PROXY_KEY` (the same value as Convex's) |
| Fly app `skating-imagery`, staged secrets | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_BUCKET` (**required** since B07-1: the cutter no longer defaults it, and refuses a cut whose `CUT_EXPECTED_BUCKET` names another), `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` (empty — anonymous), `FLY_API_TOKEN` local for `flyctl`. Dev's own app (B07 §3.1) stages the same names, its R2 token scoped to dev's bucket alone |
| The summer aerial (Phase B05), `scripts/aerial/.env.local` — documented by its `.env.example`, loaded by `run-aerial.sh` and `spawn.sh` (not secrets) | `AERIAL_IMAGE` (the aerial image pinned by digest; never the cutter's `FLY_IMAGE`) · `R2_BUCKET` (`skating-imagery`) · `R2_REMOTE` (the laptop's rclone remote, default `r2`) · `R2_PUBLIC_BASE_URL` (the bucket's public origin, which verify reads) · `NAIP_MANIFEST_URL` (the published manifest a `--from-current` select diffs against, its URL or a local copy; the same name Convex dev gets in § 2a) · `spawn.sh`'s placement and sizes: `FLY_APP`, `FLY_REGION` (default `ams`), `FLY_ASSEMBLE_REGION` (default `iad`), `MAX_PARALLEL`, `FLY_VM_SIZE`, `FLY_VM_MEMORY`, `FLY_ASSEMBLE_VM_SIZE`, `FLY_ASSEMBLE_MEMORY`. A pilot's `CONVEX_DEPLOYMENT` (a `local:` backend) may go here too. On the Machines: the app's staged `R2_*` above, and Fly's own `FLY_MACHINE_ID` (the assembler's sign that it is on one). |
| The summer aerial's local runs and proofs (not secrets, local only) | `AERIAL_LOCAL_BUCKET` (assemble against a directory, no rclone, no Fly, no row) · `RCLONE_CONFIG` (rclone's own; the assembler's entrypoint writes one from the staged secrets) · the stream proof's `AERIAL_STREAM_PROOF`, `AERIAL_SCALE_PROOF`, `AERIAL_INDEX_PROOF` (each a scratch directory; unset, the proof is skipped) and rclone's own `RCLONE_LOG_FILE`, `RCLONE_VERBOSE` · `AERIAL_ENV_FILE` (another env file than `.env.local`; the tests') |
| The summer aerial's shell knobs (not secrets; defaults are the image's, set for a local run or a test) | `cut-aerial.sh`: `AERIAL_PACK`, `AERIAL_COUNTS`, `AERIAL_PYTHON`, `AERIAL_SAS_MARGIN` (seconds a SAS token must have left, default 180), `AERIAL_WORKDIR`, `PC_STAC`, `PC_SAS` (Planetary Computer's STAC and anonymous SAS endpoints), `GDAL_HTTP_MAX_RETRY`, `GDAL_HTTP_RETRY_DELAY`, `VSI_CACHE_SIZE` · `assemble-aerial.sh`: `AERIAL_ASSEMBLE` · `spawn.sh`: `SPAWN_TIMEOUT`, `POLL_SECONDS`, `CAPACITY_TRIES`, `DRAIN_TRIES`, `ASSEMBLE_TRIES` · `run-aerial.sh`: `AERIAL_TSX`, `AERIAL_SCRATCH_DIR` · `bundle.sh`: `ESBUILD` · the warp proof: `ONLY`, `SKIP_CUT`, `CUT_AERIAL` |
| Imagery / pipeline knobs (not secrets, read from env) | `STAC_URL`, `STAC_COLLECTION`, `STAC_COLLECTION_S1`, `THALWEG_RATIO`, `NODE_TLS_REJECT_UNAUTHORIZED` (the ALSC scraper's expired certificate, one run, archived) |
| Pipeline shell wrappers — each `scripts/*/.env.local`, documented by its `.env.example` (not secrets) | the `mirror-r2.sh` family: `RCLONE_REMOTE`, `RAW_BUCKET`, `ELEVATION_BUCKET` · `basemap/upload-r2.sh`: `R2_REMOTE`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL` · `imagery/fan-out.sh`: `FLY_APP`, `FLY_REGION`, `FLY_IMAGE`, `MAX_PARALLEL`, `MASK_SEASON` (⚠ the masks' season, never the frame's — the example file says why) |
| Test knobs (not secrets, read from env, local only) | `ERASURE_PROPERTY_RUNS`, `ERASURE_PROPERTY_SEED` — widen or replay the erasure property (`packages/convex/convex/erasure.test.ts`) · `SHEET_PROPERTY_RUNS`, `SHEET_PROPERTY_SEED` — the same for every property on the report sheet's seed policy (`apps/web/src/lib/sheetStore.propertyRuns.ts`: `sheetStore.properties.test.ts`, `sheetRemoval.properties.test.ts`) · `UNMERGE_PROPERTY_RUNS`, `UNMERGE_PROPERTY_SEEDS` — widen the unmerge's property (`packages/convex/convex/unmerge.property.test.ts`: runs a seed, default 4; seeds, default 1) · `CORPUS_PROPERTY_RUNS` — widen the Corpus tasks' one-writer property (`packages/convex/convex/corpusTasks.property.test.ts`: multiplies its runs, default 1); `PASS_PROPERTY_RUNS` — widen the rollover's model-based property (`packages/convex/convex/corpusPasses.property.test.ts`: multiplies its runs, default 1); `PEOPLE_UNDO_RUNS`, `PEOPLE_UNDO_SEED` — widen or replay the People offered-is-accepted property (`packages/convex/convex/peopleUndo.test.ts`: its runs, default 60; a seed to replay, default random); unset on CI, which runs each property's pinned seeds and one random seed |
| The UX lab's shell (`scripts/ux-lab`; not secrets, local only) | `UXLAB_WEB_ENV` — the path of dev's `apps/web/.env.local`, whose development `CLERK_SECRET_KEY` and `VITE_CONVEX_URL` the lab uses and refuses for any other instance or deployment · `UXLAB_ACCOUNT_EMAIL` — the test accounts' address, `{n}` for the number, wanted only by `lab accounts` and `lab check-accounts` · `UXLAB_PORT`, `UXLAB_APP` — a second server's port, and the checkout it builds from · `LAB_RUN`, `LAB_ACCOUNT` — whose browser a shell's commands are for |
| macOS Keychain | `eas credentials` stores an Apple password as an internet password, server `deliver.<apple-id>`; `EXPO_NO_KEYCHAIN=1` skips it |
| Seed operator identity (not a secret, read from env) | `CONVEX_RUN_AS` — **the operator's own Clerk user id**: the person running the script, who must hold a moderator or admin profile on the target deployment — never just any admin's. `seed-destinations --apply` runs `setCuratedBoost` as that person via `convex run --identity`, so the audit rows name them as the actor, and records `via: seed-destinations` beside them, so the console reads "Teagan via seed-destinations" (D256; A10 corpus seed, 2026-09-19) |

**Secrets rule:** client secrets (Clerk secret, Strava secret, Resend, ORS, Expo token) live in
Convex env vars, never in a client bundle; `.env.example` files document names, never values; the
Convex MCP server has `envGet` / `envSet` / `envRemove` / `envList` disabled (`envList` returned
values, not just names — disabled 2026-09-20; "is `X` set yet?" is `pnpm exec convex env list`,
whose output is also values). **Public-by-design identifiers** — deployment names, the Clerk
instance domain, publishable keys — may appear in docs where they help tell dev from prod: they ship
in every client bundle, and the deployment URL grants nothing on its own (every function checks
auth). Nothing else does; an identifier that doesn't help someone act (an OAuth client id, a
hostname of a service that isn't ours) stays out.

---

## 3. Setup notes worth keeping — the parts that were hard-won

### 3a. OpenRouteService — the portal moved and the limits were measured (2026-08-13)

**The API's address is `https://api.heigit.org/openrouteservice/v2/…`** (`@skating/core`'s
`openRouteService.ts`, the one place it's written). `api.openrouteservice.org` answers `410` since
2026-11-24. Only the address changed: the same key, header, paths and answers
([HeiGIT's announcement](https://ask.openrouteservice.org/t/deprecating-api-openrouteservice-org-in-favour-of-api-heigit-org/7912)).

Dashboard: <https://account.heigit.org> (`openrouteservice.org/plans` 301s there). Its free plan is
published as **500 isochrones a day, 20 a minute**, and 2,000 directions a day, 40 a minute (read from
a search engine's copy on 2026-12-29, since the page itself needs a browser: check it in the
dashboard). The app holds itself to 450 isochrones a day on that figure (`ISOCHRONES`, D514). What A06d's routing pass measured, on the old address:

| | observed |
|---|---|
| `directions/foot-hiking` per minute | **40** — a 700 ms gap (~85/min) got exactly 40 through, then `429` |
| `directions` per day | **~2,000** — two consecutive days stopped dead at 2,000 |
| daily reset | not 24 h and not midnight UTC — refused at +24 h and again at +26½ h |
| quota exhausted signal | **`403 {"error":"Quota exceeded"}`**, *not* 429, no rate-limit headers |
| `isochrones` while `directions` was exhausted | **HTTP 200** — the pools are **per-endpoint** |

The last row is the one that matters: an ETL cannot starve the drive-time bands a skater waits on.
The operational rule it bought (`scripts/etl/src/accessCli.ts`): three consecutive 403s trip a
circuit breaker — before it existed one run sent 2,978 requests to an endpoint that had already
said no. Hosted isochrones cap at 60 min, so the 90-min band is a radius
([`backlog/self-hosted-ors.md`](./backlog/self-hosted-ors.md)).

### 3b. Push — Firebase / FCM and APNs (done for dev 2026-09-14)

The code is credential-blind (`pushRegistration.ts` mints an Expo token; `notificationDelivery.ts`
posts to `exp.host`). What the one-time setup hit, recorded so the prod cutover doesn't re-derive it:

- The Firebase project must sit **under the Google Cloud organization**, not "No organization", or
  the console can't override org policies for it (Resource Manager → Migrate).
- New orgs enforce `iam.managed.disableServiceAccountKeyCreation`, so *Generate new private key*
  fails. Override it **at the project** (needs Organization Policy Administrator on the org),
  generate the key, then re-enforce — existing keys keep working.
- New orgs also enforce *Domain restricted sharing* (`constraints/iam.allowedPolicyMemberDomains`),
  so a Google account outside the organization's domain can't be added to a project: *IAM policy
  update failed: The 'Domain Restricted Sharing' organization policy … is enforced* (met
  2026-12-19, adding `support@skate.report`'s own account to the production project so the consent
  screen can name it as its support email). As walked 2026-12-19, to be corrected by the founder's
  walk: Organization Policies → *Domain restricted sharing* → *Manage policy* → *Override parent's
  policy* → *Replace* → a rule allowing all → *Set policy*, **at the project** (needs Organization
  Policy Administrator on the org; it can take a few minutes to apply); grant the account
  **Editor**, which can edit the consent screen and, unlike Owner, needs no emailed invitation for
  an outside account; then set the policy back to inherit, as for the key policy above.
- The Apple-login path in `eas credentials` died on `iTunes service key is empty` — an Apple-side
  error, not a bad password. The APNs key was created by hand at developer.apple.com and pasted in.
  One key per Apple team covers every app.
- Steps, per environment: Firebase → Android app with package `com.teaganatwater.gli` →
  `google-services.json` into `apps/mobile/` (gitignored) and as the EAS file var
  `GOOGLE_SERVICES_JSON`; Service accounts → key → `eas credentials` → Android → *Set up FCM V1*.
  New EAS build (the native fingerprint changes). Verified end to end with a direct POST to
  `exp.host/--/api/v2/push/send` + `getReceipts` → `status: ok`.

### 3c. Clerk webhook — per instance, once (dev 2026-09-15; prod 2026-12-19)

`user.updated` → `POST /clerk-webhook` on the Convex HTTP router keeps `profiles.email` /
`profileImageUrl` current the moment they change (the app-open `syncFromClerk` only catches up on
the next open, and the person the email channel serves is exactly the one not opening the app).

1. Clerk Dashboard → *Configure* → *Webhooks* → **Add endpoint**: the deployment's `.convex.site`
   host + `/clerk-webhook` (dev: `https://agile-bee-397.convex.site/clerk-webhook`). Subscribe to
   `user.updated` (`user.created` harmless: `http.ts` runs it through the same mirror write, which
   finds no profile for a new user; `user.deleted` acknowledged with a log line and ignored —
   finalization deletes the Clerk user itself).
2. The endpoint's signing secret → `CLERK_WEBHOOK_SIGNING_SECRET` on the matching deployment. Until
   set, the route answers **500** on purpose; Svix retries, nothing is lost.
3. Verify: change your email in Settings (web) or the You tab (mobile); the endpoint's *Messages*
   tab shows a 200 and the profile row moved.

Prod needs its own endpoint (`diligent-guanaco-965.convex.site`) and its own secret; neither
carries over. Made on 2026-12-19: `https://diligent-guanaco-965.convex.site/clerk-webhook`,
subscribed to `user.updated`, `user.created` and `user.deleted`, its secret on production's Convex
(the runbook's step 1.4).

### 3d. Resend — three domains at `skate.report`, and two of them receive (2026-12-14)

Mail moved to `skate.report` (DNS at Vercel, § 1). Resend holds three domains, each set up by its
*Auto Configure*: a TXT `resend._domainkey` and the CNAMEs `send` / `rsend`, on the name or its
subdomain:

- **`skate.report`**, the root — support sends from here (`SUPPORT_FROM_EMAIL`), and it **receives**;
- **`updates.skate.report`** — notifications send from here (`RESEND_FROM_EMAIL`);
- **`post.skate.report`** — also **receives**.

**There is an MX record now**, on the root and on `post.`: `10 receive.forge.rmta.net`, checked with
`dig`. Resend receives for **every address** at a receiving domain, not only the support address;
the code acts on the support address alone and ignores the rest without storing it (Phase B06 §3.2).
Received mail counts toward Resend's quota the moment it arrives, before our code runs.

**DMARC** on the root and on `post.` is `v=DMARC1; p=none;` with **no report address** (`rua`): a
report mailed to an address on a receiving domain would arrive as inbound mail and count against the
quota.

The earlier sending domain (CNAME-verified, no MX, DNS at Squarespace; its
checklist was [`phases/07-operator-surface.md`](./phases/07-operator-surface.md) § *Resend
checklist*), was deleted from Resend by 2026-12-14. The email variables still ship unset on a fresh
deployment on purpose — `lib/resend.ts` logs and returns rather than blocking every deploy on a
founder task.

### 3e. Fly — secrets are staged, and that is the finished state

`fly secrets set --app skating-imagery --stage KEY=value`; ignore flyctl's advice to `fly secrets
deploy` — this app has no long-lived Machines, every job's Machine is born with the staged set. The
rest of the traps (never plain `fly deploy`, `machine run` needs `--detach`, region `sjc` because
`sea` is dead) are in [`scripts/imagery/README.md`](../scripts/imagery/README.md).

---

## 4. The prod cutover — the account column

Every line is a provisioning act, not code; the ordered checklist is
[`docs/deployment-and-release.md`](../docs/deployment-and-release.md) § *Prod cutover*. By account:

1. **Clerk** — a production instance; its issuer domain + secret key on prod Convex; a `pk_live_`
   key in the `production` EAS environment and on Vercel; its own webhook endpoint + secret.
2. **Convex** — the first deploy, from the Deploy production workflow (never by hand); every § 2a variable on prod; the
   `--prod` corpus load and `backfillCells`.
3. **Resend** — a prod sending key and its own inbound key (`RESEND_INBOUND_API_KEY`, never dev's);
   the email variables (`RESEND_FROM_EMAIL`, `SUPPORT_FROM_EMAIL`, `SUPPORT_REPLY_TO_EMAIL`,
   `OPERATOR_ALERT_EMAIL`), and Phase B06's inbound webhook and its variables when they land.
4. **Cloudflare R2** — `upload-r2.sh … prod/<key>` for each of the four archives (regional, world,
   bathymetry, imagery base) or reuse the dated `dev/` objects, then all four URLs per surface on
   Vercel and in EAS `production`; a Cloudflare zone for the custom domain (`upload.sh --prod` is
   the retired Convex-storage host).
5. **Expo / EAS** — fill the `production` environment; `EXPO_ACCESS_TOKEN` on prod Convex.
6. **Strava** — the one API app moves: its id and secret on prod (step 1.4), its callback domain to
   `diligent-guanaco-965.convex.site` and dev's two names unset (step 5.4); `WEB_APP_URL` on prod
   (`https://skate.report`).
7. **Sentry** — prod DSNs if they're to be separate projects (or keep one per surface).
8. **Google Play** (when there is a store track) and **Apple** (the first iOS build).
9. **PostHog** — production's own project, made 2026-12-20, its two Convex names set that day
   (step 1.4); its website token on Vercel's Production variables at step 4.4, never before.

When a line lands, its row in § 1 flips to ✅ and its variables in § 2 gain a prod column entry — in
the same PR, so the register and the deployment never disagree about which tier exists.
