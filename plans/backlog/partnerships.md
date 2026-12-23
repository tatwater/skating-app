# Next-gen — GPS-provider partner applications: the longest pole nobody has confirmed is in

> **Jotted 2026-09-16 at the founder's ask, as a reminder rather than a scope.** The roadmap has said
> *"apply for Garmin / COROS / Polar partner programs now"* since Phase 00, and `05-accounts-and-
> credentials.md` records the answer: **not submitted** (founder, 2026-09-17). Everything downstream
> (watch capture adapters, the watch-wins ingest path) is gated on access. This is a backlog note that
> will most likely become a `B`-era phase; until then it exists so the reminder outlives the roadmap
> rewrite that removes the "Start now" block it used to live in.
>
> **Checked against each provider's own pages on 2026-12-19.** The September per-provider notes were
> written before Phase 08 and verified nothing; they are replaced below. Every claim carries its link,
> and the page's date where the page shows one. A claim from the press or a forum is labeled as such
> and is never the provider's word. Each gap is named as *could not confirm*.
>
> **The founder ruled on 2026-12-20 and 2026-12-21** (*Founder rulings* below). Gli was accepted
> into Garmin's developer program on 2026-12-20. What follows his
> rulings is labeled for what it is: the open design points are questions for the phase's scoping,
> and the build order is a proposal for him, not a ruling.

## The reminder

**Start the applications.** Each is a form and a wait, not engineering. What each one takes, and
where its track lands:

| Provider | Access gate | Cost to us | Where the track lands | Per-point times |
| --- | --- | --- | --- | --- |
| Garmin | Starter request form, for organizations (the form: "intended for businesses, organizations and other commercial entities") | free up to about 1,000 users (press); Enterprise has a fee | our server (push webhook) | yes, in FIT files |
| Apple Watch | HealthKit entitlement and App Review; no partner approval | none beyond the Apple developer account | the phone (HealthKit) | yes |
| Fitbit and Pixel Watch, server | Google Health API: restricted scopes, OAuth verification and a yearly CASA assessment; 100 users until verified | $500 to $4,500 a year to the assessor | our server (webhook, then a TCX export) | unconfirmed (TCX trackpoints carry times; not read on Google's pages) |
| Fitbit and Pixel Watch, phone | Health Connect permissions and Play's Health apps declaration | none beyond the Play account | the phone (Health Connect) | yes |
| Polar | open self-registration at admin.polaraccesslink.com | free "at the moment" | our server (webhook, then GPX, TCX or FIT) | yes in the files; the route JSON gives offsets from the start |
| COROS | Partner API: a registered company and an existing user base | not published | our server (webhook and FIT, per third parties only) | unconfirmed |
| Suunto | partner application, companies only; answer within two weeks | none mentioned | our server (webhook, then FIT) | yes, in FIT files |
| Whoop | — | — | not checked again; `07-roadmap.md` rules it out (no route data, no write API; 2026-09-20) | — |

## Garmin

**Tiers.** Garmin's overview page (<https://developer.garmin.com/gc-developer-program/overview/>,
no date, ©2026) lists three:

- **Personal**: one person's own data, pull only. Not a route for an app with other users.
- **Starter**: "the starting point for organizations building apps". Push only, no historical
  data, a limited number of users. It includes the Activity API (JSON and .FIT).
- **Enterprise**: push or ping/pull, "1 month +" of history, unlimited users, technical support,
  and "commercial terms … tailored based on business and technical requirements".

**The program's history.** It was closed to new applicants from March 2026 and reopened on
2026-10-21 with these tiers. That is the press's account: DC Rainmaker
(<https://www.dcrainmaker.com/2026/10/garmin-connect-api-revamps-connect-developer.html>, 2026-10-21)
and the5krunner (<https://the5krunner.com/2026/10/22/garmin-personal-api/>, updated 2026-12-16).

**Who may apply.** Garmin's enterprise FAQ
(<https://developer.garmin.com/gc-developer-program/enterprise/program-faq/>, no date) says the
program serves everyone "from individual developers and startups to companies operating at
significant scale". It states no eligibility rule, no fee and no review time. Its "1 and 4 weeks"
is the time to build an integration, not to be approved. The rest is press, not Garmin:

- Starter is free up to 1,000 users and its approval "should be virtually instant" (DC Rainmaker).
  Commenters there report both same-day approval and silence after a day or more.
- Enterprise has a $1,000 entry fee credited against a bill per monthly active user, and billing
  starts 2027-04-01
  (<https://garminrumors.com/garmin-connect-developer-program-personal-starter-enterprise/>,
  2026-10-21).
- Applicants need "a public website and a published privacy policy", and a Starter app carries an
  "unverified" label until Garmin reviews it, which may limit new user connections (the5krunner).
- Garmin's own FAQ answer "only for business use" appears in a search summary only. The page that
  would hold it returned 404.
- Before the closure, forum posters reported tickets marked "verified" and then rejected without
  notice, and weeks without a reply
  (<https://forums.garmin.com/developer/connect-iq/f/discussion/434542/>, March to May 2026).

**The Starter form itself**
(<https://www.garmin.com/en-US/forms/StarterGarminConnectDeveloperAccess/>), as the founder's
screenshot of it showed on 2026-12-20. It replaces the press's account of the form where they
overlap. Its heading says the form "is intended for businesses, organizations and other commercial
entities" and "must be submitted by the organization that owns, operates, or distributes the
application". It asks for:

- the company's name, website URL and privacy policy URL;
- a contact's name, job title, email address and postal address;
- the company's primary business service and the industry it serves;
- an overview of the application and how it will use the APIs;
- the business model;
- each third party that will process, analyze or store Garmin device-sourced data, analytics and AI
  providers included;
- which APIs: Activity, Courses, Health, Training, Women's Health;
- how many users it expects to connect in the next 12 months;
- whether there has been contact with Garmin already.

*Could not confirm:* whether a sole proprietor or an unincorporated project qualifies. The wording
above expects an organization.

**What Starter gives, and what it does not.** The Activity API page
(<https://developer.garmin.com/gc-developer-program/enterprise/activity-api/>, no date) offers "JSON
summaries or FIT files" and "Activity data files (.FIT, GPX, .TCX formats)", with "Push or Ping/Pull
Architecture". Backfill of past activities is "Supported with Enterprise Access only", so Starter
delivers only activities recorded after a user connects, and only by push. FIT `record` messages
carry a `timestamp` (field 253) beside `positionLat` and `positionLong` (Garmin's FIT SDK profile
21.223, <https://github.com/garmin/fit-javascript-sdk>, committed 2026-12-01), so the files hold a
time per point.

*Could not confirm:* the fields of the JSON activity details and their per-sample times (from memory,
unverified: `startTimeInSeconds`, `latitudeInDegree`); the rate limits; deregistration and
permission-change webhooks. The technical specification sits behind the developer portal, and the
public copy on Scribd would not load.

**The ice-skating type.** In FIT files the sport is `iceSkating`, value 33 (the profile above).
*Could not confirm* Garmin Connect's JSON activity-type string: `ICE_SKATING`, which the September
note gave, is unverified, and a third party's mapping (Validic,
<https://developer.validic.com/changelog/garmin-connect-data-metrics-expanded>, 2024-03-04) lists
`SKATING_WS` instead. Current watches do have the activity: the Forerunner 970 manual lists Ice
Skating under Winter Sports
(<https://www8.garmin.com/manuals-apac/webhelp/forerunner970/EN-SG/GUID-F9CFCAC6-274D-4BAE-A3E0-46A4282A0640-4662.html>),
where in December 2022 Garmin had no skating profile at all
(<https://dcrainmaker.com/2022/12/skating-watches-tidbits.html>). *Could not confirm* whether the
profile records GPS.

**What Gli does with Garmin data, and why.** Garmin's program terms are the founder's to keep; this
public note doesn't quote or cite them, and his private notes hold them. In plain words, what Gli
does:

- **Only with the skater's say-so.** A Garmin-delivered skate is shown to its owner, and reaches
  other skaters only on a report its owner chose to post from it.
- **No money from it.** Gli earns nothing from the data Garmin delivers. If that were ever to
  change, the founder would talk to Garmin first.
- **The "Garmin [device model]" credit.** The API Brand Guidelines
  (<https://developer.garmin.com/downloads/brand/Garmin-Developer-API-Brand-Guidelines.pdf>,
  v6.30.2025) require a "Garmin [device model]" credit directly beside the title of any feed, card
  or summary view, "above the fold", never in a tooltip or footnote, and in every detail view. Maps
  and images shared beyond the app carry it "visible in every image". Data blended with other sources
  or fed to "analytics, algorithms, machine learning models, artificial intelligence" carries a Garmin
  credit too. Gli shows the credit wherever Garmin data appears, to its owner or to anyone else. I
  found no requirement for a "Works with Garmin" badge.
- **A Garmin mark where no Garmin data is present: it stays (founder, 2026-12-20).** B03's disabled
  *Coming soon* rows draw a Garmin wordmark though no Garmin data exists yet. The founder ruled to
  keep it, and to remove it only if Garmin objects. The web's report sheet draws it in the GPX
  card's foot on the *Which lake?* view
  (`apps/web/src/components/skater/sheet/WhichLakeCards.tsx`, as a CSS mask over
  `apps/web/src/assets/brands/garmin-mark.svg`). That view opens on the live skater layout
  (`ReportSheetHost` in `SkaterLayout.tsx`) for any Report with no lake yet, whatever the
  `gpx-import` flag says. *Settings › Reports and tracks* (`/settings/reporting`) draws it too, through
  `GarminMark` in `apps/web/src/components/skater/settings/brandMarks.tsx`, in
  `ReportingSection.tsx`. Both are Simple Icons' Garmin path, not a file from Garmin's kit, with
  the viewBox cropped to the wordmark (`0 8.74 24 6.52`) and recolored to the ink
  (`apps/web/src/assets/brands/README.md`). The phone app shows no Garmin mark: its `TrackImport.tsx`
  names Garmin in text only. The guideline it may run against: "Do not use the Garmin tag logo in
  instances where Garmin device-sourced data is not present." *Could not confirm* that this wordmark
  counts as the "Garmin tag logo" the guideline names.
- **Advance notice, with mockups.** Before Gli introduces a screen that shows Garmin data or uses
  Garmin's marks, the founder gives Garmin advance notice with mockups of it, so Garmin sees how its
  data and marks will look before skaters do. The support address for that is in his private notes.
  If Garmin points out a problem with how its brand is shown, Gli fixes it straight away.
- **No AI.** No Garmin-delivered skate, or anything derived from one, goes to an AI system (the
  founder's rulings below), so there is nothing about AI for the privacy notice to disclose for it.
- **Erasure.** Gli gives a skater their Garmin data in their export and deletes it when they ask or
  delete their account; disconnecting deletes every skate not yet posted. If Gli ever left the
  program, it would delete the Garmin data it holds and take down Garmin's marks.

## Apple Watch, through HealthKit

- **No server or web route.** Apple documents none, and says "The user's device stores all HealthKit
  data locally", which may be unreadable while the phone is locked
  (<https://developer.apple.com/documentation/healthkit/protecting-user-privacy>). I found no
  2024–2026 announcement of a web API; that is an absence of sources, not Apple's denial.
- **The workout type.** `HKWorkoutActivityType.skatingSports` covers "ice skating, speed skating,
  inline skating, and skateboarding"
  (<https://developer.apple.com/documentation/healthkit/hkworkoutactivitytype/skatingsports>). The
  watch's Workout app offers "Skating (Indoor/Outdoor)" (<https://support.apple.com/en-us/105089>,
  2025-05-14), and an Apple engineer wrote in June 2024 that "Outdoor skating" is among the
  activities that have GPS data (<https://developer.apple.com/forums/thread/756737>).
- **Reading a route.** Find the `HKWorkoutRoute` with an anchored object query, because an app can
  add or replace a route after the workout is saved. Then read its points in batches with
  `HKWorkoutRouteQuery`. Each point keeps "timestamp, coordinate, altitude, speed, course" and their
  accuracies, "accurate within 50 meters"
  (<https://developer.apple.com/documentation/healthkit/reading-route-data>). Routes take their own
  read permission, `HKSeriesType.workoutRoute()`.
- **Background delivery.** `HKObserverQuery` with `enableBackgroundDelivery`, which since iOS 15
  needs the `com.apple.developer.healthkit.background-delivery` entitlement. The system wakes the app
  at most once per period (some types hourly), and stops after three unacknowledged deliveries
  (<https://developer.apple.com/documentation/healthkit/hkhealthstore/enablebackgrounddelivery(for:frequency:withcompletion:)>).
- **Entitlement and App Review.** The HealthKit capability, `NSHealthShareUsageDescription`, a privacy
  policy, and use "for health or fitness purposes" only. Information from HealthKit may not go to a
  third party without the user's express permission (the privacy page above). Guideline 5.1.3
  (<https://developer.apple.com/app-store/review/guidelines/>, updated 2026-10-16) bars use "for
  advertising, marketing, or other use-based data mining" and storing "personal health information
  in iCloud". *Could not confirm* how App Review treats a route shown publicly to other users with
  its owner's consent; neither text names the case.
- **The library.** `@kingstinct/react-native-healthkit` 16.2.0 (released 2026-10-12) has an Expo config
  plugin and `getWorkoutRoutes()`, whose locations carry a `date`. It doesn't run in Expo Go. The
  older `react-native-health` was last released 2024-10-15.

## Fitbit and Pixel Watch

**The Fitbit Web API is gone.** Support ended 2026-09-30 and the API was turned off on 2026-11-02; its
endpoints return HTTP 410. The Google Health API replaces it and covers "All Fitbit devices and
Google Pixel watches, current and previous" (<https://developers.google.com/health/about>, no date).

**The Google Health API.** `exportExerciseTcx` returns an exercise's route as TCX and needs both the
`googlehealth.activity_and_fitness.readonly` and `googlehealth.location.readonly` scopes
(<https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints/exportExerciseTcx>).
A webhook subscription to the `exercise` data type tells a backend when a new workout is available
(<https://developers.google.com/health/data-types/workouts>). The exercise types include
`ICE_SKATING` (<https://developers.google.com/health/reference/rest/v4/users.dataTypes.dataPoints>).
*Could not confirm* on Google's pages that the TCX carries a time per trackpoint; TCX trackpoints
normally do (from memory).

**Its restricted-scope verification.** "All Google Health API scopes are categorized as Restricted",
and an unverified app "is limited to 100 users". Verification is Google's OAuth review plus a yearly
CASA security assessment by a third-party firm, which "can take 2-3 weeks for tier-2 applications and
4-6 weeks for tier-3" and costs "$500 to $4,500 USD" paid to the assessor
(<https://developers.google.com/health/app-verification>, no date). The page states no business
requirement.

**Health Connect's exercise routes.** Reading a route takes `READ_EXERCISE_ROUTES` (plural) and the
exercise-session read permission. Another app's route is read "through a dialog that allows the user
to grant a one-time read of a route". In the background the read returns `ConsentRequired` "even if
your app has **Always allow** access", so another app's route can be read only while the user is in
our app (<https://developer.android.com/health-and-fitness/health-connect/features/exercise-routes>).
Route points carry a `time`. The ice-skating type is `EXERCISE_TYPE_ICE_SKATING`, value 39
(<https://developer.android.com/reference/kotlin/androidx/health/connect/client/records/ExerciseSessionRecord>).
`react-native-health-connect` 6.0.0 (released 2026-12-11) has `requestExerciseRoute`.

**Does a Fitbit or Pixel Watch route reach Health Connect?** Google's help page lists "Exercise
route" among the data the Google Health app (the name Google's help pages now give the Fitbit app) writes to Health Connect
(<https://support.google.com/fitbit/answer/14506680>, no date). *Could not confirm* that a skate
recorded with GPS on a Fitbit or a Pixel Watch arrives there with its route. A forum post from
April 2026 reports some exercise types not syncing
(<https://community.fitbit.com/t5/Android-App/Exercise-data-no-longer-synching-to-Health-Connect/td-p/5824599>).

**Play's review.** The Health apps declaration form on Play Console's App content page, with a
justification per data type and the same privacy policy Health Connect shows
(<https://developer.android.com/health-and-fitness/health-connect/publish>). Every request is
"subject to review", and the policy forbids "Publicly displaying or socially sharing sensitive data
without explicit user consent", which allows it with consent
(<https://support.google.com/googleplay/android-developer/answer/12991134>). No review time is
stated.

**The September ruling.** The note said Fitbit was not a v1 provider because "Health Connect doesn't
reliably expose Fitbit GPS routes", with no source. Google's docs no longer support that reason: the
Google Health app writes exercise routes to Health Connect, and the Google Health API serves a route
as TCX. Whether either works for a skate is untested. The founder reopened Fitbit and Pixel Watch on
2026-12-20, through Health Connect on the Android app only (ruling 4 below).

## Polar, COROS, Suunto

**Polar AccessLink** (<https://www.polar.com/accesslink-api/>, latest changelog entry 2026-11-20).
Any registered Polar Flow user creates a client at <https://admin.polaraccesslink.com>, and the docs
describe no approval step. One webhook per client. FIT, TCX and GPX downloads per exercise; with
`route=true` the points carry a time as an offset from the start (`PT210.026S`), not a clock time.
Only exercises uploaded in the last 30 days, and after the user connected, are available. The rate
limit is 500 + 20 × users per 15 minutes. The sport list has `ICE_SKATING`. The license
(<https://www.polar.com/en/legal/polar-api-agreement>, 2025-08-22) is free "at the moment" (§6),
requires crediting Polar when displaying data (§3.1.5), allows sharing outside only with the member's
explicit permission (§3.1.1), and requires revoking and deleting tokens and data when a member leaves
or the agreement ends (§3.3, §8.4). It has no AI clause. A reader comment on DC Rainmaker, not
Polar, says Polar's ice-skating profile doesn't record GPS by default.

**COROS.** COROS's support pages refused automated reads (HTTP 403), so this is from search excerpts
only of <https://support.coros.com/hc/en-us/articles/53181766856724-Partner-API-Access>. The Partner
API needs an "established platform" with an existing user base, a registered company with an
authorized technical representative, and agreement to the COROS API Terms of Use; the application
goes to api@coros.com with a form. A self-service OAuth route serves one authorizing user at a time.
Third parties only, not COROS: no webhooks on the self-service route, webhooks and FIT downloads on
the Partner API, 1,000 calls a minute. COROS had no skating mode in December 2022 (DC Rainmaker), and I
found none added since. *Could not confirm* any of this on a page I could open.

**Suunto** (<https://apizone.suunto.com/faq>, no date). Access is for "companies/organizations that are
building tools/apps/services for commercial & non-commercial usage", not personal use, through the
partner application; "you should get the response in within two weeks". A webhook fires for each
new workout synced, and FIT files "can contain GPS tracks". No fee is mentioned. *Could not confirm*
the display terms, which are in an agreement shown only on application, or whether Suunto's
ice-skating mode records GPS (DC Rainmaker says the mode exists).

## Photos from Apple and Android libraries

The web app picks from Google Photos through Google's Photos Picker API. The placing of photos along
a track is recorded in the A10 phase doc
([`phases/A10-reporting-flow.md`](../phases/A10-reporting-flow.md)).

**No website picker for iCloud Photos exists.** CloudKit JS reaches only "your CloudKit app's
containers and databases" (<https://developer.apple.com/documentation/cloudkitjs>). Sign in with
Apple's scopes are the user's "name or email" only
(<https://developer.apple.com/documentation/signinwithapplejs/clientconfigi/scope>). An Apple forum
answer says there is no web access to the photo library
(<https://developer.apple.com/forums/thread/74434>), and I found no 2024–2026 announcement of one.

**An ordinary file input on iPhone Safari, a photo from the library.**

- *Original or copy.* Since iOS 17 the picker's Options menu has a format choice that defaults to
  "Automatic", the "best format for the destination", and `accept` doesn't steer it (a developer's
  forum post, December 2023, <https://developer.apple.com/forums/thread/743037>). So the page may get
  a transcoded copy. WebKit stopped converting every HEIC to JPEG on iOS in March 2024; it converts
  only when `accept` restricts the types and leaves HEIC out
  (<https://bugs.webkit.org/show_bug.cgi?id=267277>). A bug that turned PNG and JPEG into HEIC under
  `accept="image/*,image/heic"` was fixed on 2026-01-08
  (<https://bugs.webkit.org/show_bug.cgi?id=303803>).
- *Location and the Options switch.* Since iOS 17 the picker's Options menu "gives the user control of
  whether or not location is shared" (a WebKit engineer, 2023-06-09,
  <https://bugs.webkit.org/show_bug.cgi?id=257534>; also
  <https://bugs.webkit.org/show_bug.cgi?id=207088>). For the native picker Apple says "By default,
  all image metadata are included, but users can now choose to remove sensitive metadata, like
  location" (WWDC23, <https://developer.apple.com/videos/play/wwdc2023/10107/>). *Could not confirm*
  that Safari's picker has the same default; a Hacker News commenter suggests the default for web
  uploads changed.
- *Capture time.* Reporters on bug 207088 say timestamps survive from iOS 16.4.1 on. *Could not
  confirm* that `OffsetTimeOriginal` survives.

**A photo taken through the file input's camera on iPhone** loses its metadata: WebKit converts it to
JPEG and strips the EXIF, and an engineer wrote that a camera-path options menu is wanted "before
removing that logic" (2023-10-23, <https://bugs.webkit.org/show_bug.cgi?id=263192>, still open).

**On a Mac.** Only reporters' comments on bug 207088: EXIF "is not removed on macOS/Safari" for photos
picked from Media > Photos, and "on MacOS the EXIF is preserved" when HEIC is converted. *Could not
confirm* from Apple, or for Chrome on a Mac.

**Android's photo picker, from a browser.** "By default, the photo picker protects user privacy by
redacting EXIF location metadata". An app may request location only from API level 37.1, or
Android 13 with SDK Extensions version 23, and "the user's choice … is final"
(<https://developer.android.com/training/data-storage/shared/photo-picker/standard>). *Could not
confirm* whether Chrome requests it; a blogger reports browser uploads losing location in April 2026
(<https://shkspr.mobi/blog/2026/04/android-now-stops-you-sharing-your-location-in-photos/>). Only
location is documented as redacted; *could not confirm* that capture time is kept.

**The native pickers.** iOS's `PHPickerViewController`, which `expo-image-picker` uses, needs no
photo-library permission. "Retrieving metadata for an asset doesn't require special permission", but
"it may not include all properties because of the transcoding process"; loading the data
representation "allows for better metadata retrieval". Without a photo library in the configuration
there are no asset identifiers
(<https://developer.apple.com/documentation/photokit/selecting-photos-and-videos-in-ios>). The
`.current` encoding avoids transcoding, and the Options menu isn't offered to apps with full library
access or to the legacy `UIImagePickerController` (WWDC23 above). Expo's docs (SDK 58) say "On iOS the
EXIF data does not include GPS tags in the camera case", and `preferredAssetRepresentationMode`
defaults to Automatic (<https://docs.expo.dev/versions/latest/sdk/imagepicker/>). On Android an app
reading the media store needs `ACCESS_MEDIA_LOCATION` and the user's consent for unredacted location
(<https://developer.android.com/training/data-storage/shared/media>).

## Where the track lands

**At our server.** Garmin pushes to a webhook. The Google Health API sends a webhook, then serves a
TCX export. Polar sends a webhook, then serves GPX, TCX or FIT; its own route JSON gives times only as
offsets from the start. COROS's Partner API (per third parties) and Suunto send webhooks, then serve
FIT. Each hands a backend a file or JSON with a time on each point.

**On the user's phone only.** HealthKit, for Apple Watch, and Health Connect, for Fitbit, Pixel Watch
and the rest of Android. The app reads points that carry their own timestamps and uploads them
itself. On Android another app's route can't be read in the background, so each import needs the
user in the app. Photos picked in a browser or in the app reach the page or the app first, never our
server directly.

**The consequence.** A server-webhook provider hands the server per-point times, and the server
today drops them: `toGeoJsonLineString` in `packages/core/src/track.ts` keeps longitude, latitude
and elevation only, and `gpsActivities.ingestTrack` takes a track from our own client (`native` or
`gpx`) as that line plus its start and end times. Placing photos along such a track needs those
times kept somewhere.

## Strava: by invitation, until Strava reviews Gli

**Strava caps the app at 10 connected athletes** and reviews a request for more only once all 10
are in use. Strava's rate-limits page (<https://developers.strava.com/docs/rate-limits/>, read
2026-12-21) says an app starts with a capacity of 10 and to "submit your app for review" to raise it.
The review form is <https://share.hsforms.com/1VXSwPUYqSH6IxK0y51FjHwcnkd8>. It asks for screenshots
of everywhere Strava data is shown and of the Connect button.

- **Submitted: not yet, and not until 10 athletes are connected.** The founder's ruling,
  2026-12-21: Strava won't review the request until all 10 are in use. The form itself says so:
  it reviews only apps that have reached the 10-athlete limit, and an app below it is denied (seen
  on the form, 2026-12-21). So it waits for the tenth connection.
- **Who the ten are is the founder's choice.** He invites each one from their People page in the
  console (an admin's lever; moderators don't see it). Everyone else sees Strava as *Coming soon*,
  like Garmin, with no button. The founder's reason: "That way I don't run into a situation where 20
  people try to connect Strava on day 1 and half of them complain to me about it."
- **The count is the people invited or connected**, each once. A person connected before the gate
  holds a place without an invitation, and keeps their connection, their pushes and their
  Disconnect. The server refuses an invitation past 10 and says why. The cap is one constant,
  `STRAVA_ATHLETE_CAP` in `packages/convex/convex/lib/stravaGate.ts`.
- **A disconnect frees the place at Strava too** (D482): Gli revokes the token at Strava's
  `/oauth/revoke`, so the athlete stops counting against the cap. Strava's page doesn't say whether
  a revoke frees a capacity slot at once; the console's count is ours, not Strava's.
- **The screenshots the form wants**, taken when the form goes in (the rows may change before
  then):
  1. Settings › Reports and tracks › Connected accounts, not connected: the *Connect with Strava*
     button, ours around Strava's wordmark (D489).
  2. Strava's consent screen for Gli, with the two scopes it asks for.
  3. The same row connected: *Connected · Since …*, the *View on Strava* link to the person's own
     Strava profile, and *Powered by Strava*.
  4. A pushed activity on Strava, as it arrives in the person's own account.

  On the phone, the Settings Strava row too. **A caution for shot 1 and 3:** since D489 the web's
  *Connect with Strava* is our own button around Strava's wordmark, at our small button's height
  with square corners, not Strava's 48 px file. A reviewer could ask for Strava's own button back;
  that is a quick revert (the file is kept in `apps/web/src/assets/brands/`).
- **The Application Description**, drafted 2026-12-21 and checked against the code that day
  (`packages/convex/convex/strava.ts`: the scopes `read,activity:write`, the revoke at disconnect,
  D482; the webhook, D487; the Connect button, D489; the *View on Strava* link in
  `apps/web/src/components/skater/settings/ReportingSection.tsx`). Its third paragraph's last
  sentence holds since the deauthorization webhook went live on production (below, 2026-12-21):

  > Gli (skate.report) is a free community app for Nordic skaters in the northeastern US. Skaters
  > share reports of the ice conditions they found on lakes and ponds, shown on a map.
  >
  > Strava is optional and one-way. A skater can connect their Strava account so that a skate they
  > recorded with Gli's own GPS recorder is uploaded to their own Strava account as an activity
  > (scope `activity:write`). We request `read` only to identify the connected athlete and show
  > their name back to them in their own Settings, beside a link to their own Strava profile.
  >
  > Gli never reads activities from Strava, never shows Strava data to another user, and does not
  > use it for analytics or AI. The "Powered by Strava" mark is Strava's official asset, and the
  > Connect button carries Strava's own wordmark, unaltered. Disconnecting in Settings revokes Gli's access at Strava and deletes the
  > stored tokens and athlete identity. If a skater removes Gli in Strava's own settings, Strava's
  > deauthorization event tells Gli, and the same connection is forgotten.

The gate is D481. No personal address, athlete id or account id belongs in this file.

### Strava's deauthorization webhook

When someone removes Gli in Strava's own settings, Strava tells us (D487): one push subscription
for the app sends every event to `https://<deployment>.convex.site/strava/webhook/?key=<secret>`,
the secret being production's `STRAVA_WEBHOOK_SECRET`. A deauthorization for an athlete we hold starts
one check at Strava a minute later (a token refresh), at most once an hour per connection, tried
up to three times when Strava gives no clear answer; only Strava refusing the refresh token lets
the row go, revoked, which frees the place. Still authorized, or still no clear answer, and the row
stays for the next push to settle, as before.
Everything else Strava sends is answered and ignored. The code is
`packages/convex/convex/stravaWebhook.ts` and `lib/stravaWebhookRoute.ts`.

**Live on production since 2026-12-21.** Production deployed main at `32ff1b39d` that day; the
secret was set, the one-time subscribe ran, and Strava lists one subscription, pointing at
production, with a matching secret. The real handshake and a real removal are proven: the founder
removed Gli at Strava and his connection cleared within minutes, with no push, and connecting
again worked. Still unknown: whether a removal frees a place in Strava's own count of ten (the
console's count is ours). Dev has no Strava app and Strava allows one subscription per app, so dev
never subscribes; the rest is proven by the convex suite with Strava stubbed. The steps below are
kept for a rerun (a new secret, or a new app).

**The subscription made that day has its secret in the address's path**, which Convex's log prints
beside every line the route logs; the query, where new subscriptions carry it, isn't printed. It
gets a new secret and a new address by the steps just below. Until then the route takes both forms,
and no line of its log is pasted anywhere.

#### Giving Strava a new secret and address

On production, after a *Deploy production* run that has `stravaCallback` in
`lib/stravaWebhookRoute.ts`. From the repository's folder, in this order:

1. **Make a new secret and replace the old one.** This copies it to the clipboard and prints nothing:
   ```sh
   openssl rand -hex 32 | tr -d '\n' | pbcopy
   ```
   On production's Convex dashboard, **Settings** → **Environment Variables**, edit
   `STRAVA_WEBHOOK_SECRET`, paste over the old value, save. Then empty the clipboard:
   ```sh
   pbcopy < /dev/null
   ```
   **What stops, and for how long.** From this save until step 4 comes back, a few minutes, Gli
   doesn't hear of anyone removing it in Strava's settings: such a person's connection stays until
   their next push to Strava finds it gone. Nothing else stops. Connecting, pushing and disconnecting
   in Gli all go on as usual.
2. **Check that the old address is refused.** The one subscription should read `pointsHere: true`,
   `secretMatches: false` and `secretInPath: true`: it holds the old secret, and the route takes only
   today's:
   ```sh
   pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:viewSubscription
   ```
3. **Delete the old subscription.** Strava allows one, so it goes first:
   ```sh
   pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:unsubscribe
   ```
4. **Subscribe again.** Strava checks the new address before it answers, so `ok: true` means it
   validated:
   ```sh
   pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:subscribe
   ```
   Strava's documentation doesn't say whether an address may have a query of its own. If this
   answers with a fault about the callback, Strava won't take one: stop there and say so. Gli then
   goes on as in step 1's note until it is settled.
5. **Check the new one**, with step 2's command: `pointsHere: true`, `secretMatches: true` and
   `secretInPath: false`.

Then the path form comes out of the route (`addressSecret` in `lib/stravaWebhookRoute.ts`).

#### Setting it up from nothing

**One time, on production**, once a *Deploy production* run has carried the merge and the
cutover's step 5.4 has moved the Strava app's callback domain to production. From the repository's
folder:

1. **Make the secret and set it, without showing it.** This copies 64 random hex characters to the
   clipboard and prints nothing:
   ```sh
   openssl rand -hex 32 | tr -d '\n' | pbcopy
   ```
   On production's Convex dashboard, **Settings** → **Environment Variables** → **Add**: name
   `STRAVA_WEBHOOK_SECRET`, paste the value, save. `set-variables` refuses a secret, so the
   dashboard is the way. Then empty the clipboard:
   ```sh
   pbcopy < /dev/null
   ```
   The preflight lists it as set by name, and warns only if the two Strava names are missing:
   ```sh
   pnpm --filter @skating/deployment-data preflight -- --tier production --deployment diligent-guanaco-965
   ```
2. **Subscribe.** Strava checks the address with a request of its own before it answers. The
   answer is `ok: true` with the subscription's id and the host it points at; a refusal says why in
   words that are safe to share:
   ```sh
   pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:subscribe
   ```
3. **Check.** One subscription, with `pointsHere: true`, `secretMatches: true` and
   `secretInPath: false`:
   ```sh
   pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:viewSubscription
   ```
   The whole path, with the founder's own Strava account: connect Strava in Gli, then remove Gli
   at <https://www.strava.com/settings/apps>. A minute or two later Settings reads not connected,
   and production's logs hold `strava: the authorization is gone at Strava; the connection was
   forgotten`. Connect again afterwards. Either of two other lines means Strava's answer to a
   refresh after a removal isn't the one #307 expects (`refreshLost` in `strava.ts`), and the row
   stays: `strava.webhook: a deauthorization event, but Strava still holds the authorization`
   (Strava handed back tokens, or its revocation hadn't landed a minute after the event), or
   `strava.webhook: no certain answer from Strava`, followed by `strava: token refresh refused:`
   with Strava's fault in its schema words, which is the answer to read before changing
   `refreshLost`.
4. **To undo,** unsubscribe (it deletes only a subscription pointing at this deployment), then
   unset the secret, after which the route answers as a path nothing routes:
   ```sh
   pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:unsubscribe
   ```
   ```sh
   pnpm --filter @skating/deployment-data set-variables -- --tier production --deployment diligent-guanaco-965 --unset STRAVA_WEBHOOK_SECRET
   ```
   **To change the secret,** take the steps under *Giving Strava a new secret and address*.

If `subscribe` answers that a subscription already exists, `viewSubscription` shows its id and
where it points: one that points here is already done, and one that points anywhere else is
deleted by its id, then subscribe again. In the same terminal, first `SUBSCRIPTION_ID=` followed by
the id `viewSubscription` printed, then:
```sh
pnpm --filter @skating/deployment-data run-function -- --tier production --deployment diligent-guanaco-965 --function stravaWebhook:unsubscribe --args "{\"subscriptionId\": ${SUBSCRIPTION_ID:?set SUBSCRIPTION_ID first}}"
```

### Removing the Strava gate

Once Strava raises the cap, the gate comes out in two deploys, so the schema is never narrowed under
live data: widen (done when the gate went in) → deploy → backfill (here, empty the table) → narrow.

**PR 1: stop asking.** Delete or edit, then deploy:

- `packages/convex/convex/lib/stravaGate.ts`: delete it, except `PLACES_READ`, which
  `stravaGate.clearInvites` needs until PR 2 (move it into `stravaGate.ts`).
- `packages/convex/convex/stravaGate.ts`: delete `invite`, `withdraw` and `forPerson`; keep only
  `clearInvites`.
- `packages/convex/convex/strava.ts`: the `stravaConnectRefusal` check in `beginConnect`, the
  `notInvited` field in `consumeOAuthState`, the `claim.notInvited` branch in `completeConnect`, and
  `invited` in `connectionStatus`. The header's *By invitation, for now* paragraph.
- `packages/convex/convex/lib/undoHandlers.ts`: the `STRAVA_UNDO_HANDLERS` spread.
- `packages/convex/convex/lib/undoPolicy.ts`: `invite_to_strava` and `withdraw_strava_invite` become
  `{ kind: 'none', why: 'Strava is open to everyone now.' }`. **The verbs stay** in
  `lib/enums.ts`, `@skating/core`'s `historyFilter.ts`, and the console's words (`actionLabels.ts`,
  `overviewData.ts`, `feedWords.ts`) and the export's (`dataExport.accountDecisionWords`): the
  audit rows that name them outlive the gate.
- `packages/convex/convex/accountDeletion.ts`: the `eraseStravaInvites` drain (the
  `scheduleStravaRevoke` beside it is D482's and stays).
- `packages/convex/convex/dataExport.ts`: the `stravaInvite` field.
- `packages/core/src/capabilities.ts` and its test: `people.strava`, once the undo policy above no
  longer names it.
- `packages/core/src/stravaGate.ts`: keep only the words the verbs still need (`historyInvited`,
  `historyWithdrawn`, `labelInvited`, `labelWithdrawn`, `exportInvited`, `exportWithdrawn`), or move
  them beside the verbs' other words and delete the file. `oauthRedirect.ts`: the `'invite'` reason.
- Web: delete `apps/web/src/components/admin/people/person/stravaInvite.ts` and its test; the
  `strava` read in `PersonPane.tsx`, the `stravaRow` prop in `PersonView.tsx`, the `strava` action in
  `levers.ts`, `receipts.ts` and `usePersonWrites.ts`, and the `InviteToStrava` story. In settings:
  the `'soon'` Strava state in `AccountSection.tsx`, `ReportingSection.tsx` and `SettingsPage.tsx`
  (the callback toast keeps its plain *Couldn't connect Strava*), and the `StravaComingSoon` story.
- Mobile: the not-invited branch in `apps/mobile/src/components/StravaConnect.tsx`.
- Tests: `stravaGate.test.ts` down to `clearInvites`; the gate's describe in `strava.test.ts` and
  the `invited` option of its `seedUser`.

The deauthorization webhook (D487) isn't the gate's and stays: it lets go of a connection, which
the gate never touches, and nothing in it reads `stravaInvites`.

**Then empty the table**, on each deployment, until it answers `done: true`:

```sh
pnpm --filter @skating/deployment-data run-function -- --tier dev --deployment agile-bee-397 --function stravaGate:clearInvites
```

Production the same way, with `--tier production --deployment diligent-guanaco-965`, as the
cutover runbook's one-offs are (`docs/deployment-and-release.md`).

**PR 2: narrow.** Delete `clearInvites` (and `stravaGate.ts` with it), the `stravaInvites` table in
`packages/convex/convex/schema.ts`, its line in `packages/convex/rulings/tableRulings.ts` and its row
in `plans/06-data-model.md`. Run `pnpm codegen:check` in `packages/convex`, then deploy. Record the
removal as a decision that supersedes D481.

## Founder rulings, 2026-12-20

These are the founder's, as given on 2026-12-20.

1. **Garmin: apply after the cutover, once `skate.report` serves production.** Today the address
   serves the dev site, titled "[Dev] Gli" and hidden from search; he expects the cutover within
   about a day. The form asks for the company's website and privacy policy URLs (*The Starter form
   itself* above). He and the thread walk the form together.
   - Submitted, and accepted into Garmin's developer program on 2026-12-20 (*Founder rulings,
     2026-12-21* below).
   - Entered as the organization: not yet decided. The thread suggested "Gli (Teagan Atwater)" as the
     Company Name, `https://skate.report` as the website and `https://skate.report/privacy` as the
     privacy policy; the founder has not answered those suggestions.
2. **The product shape.** Garmin delivers a skate to our server. We notify the skater and ask them to
   write a report. If they accept, the sheet opens pre-filled from the route: the lake, the track and
   the day. Photos they add are matched to the track and placed while they write. Nothing from a
   watch is ever published unless the skater completes a report by hand.
3. **Which activities count: any activity, whatever it was recorded as.** Don't filter on Garmin's
   activity type. Many Garmin devices have no ice-skating activity, so people record a run or a
   cross-country ski and relabel it later. Take any activity whose track is on a known lake in the
   winter months, which ruling 6 defines. His reason: what matters is that someone was on the ice
   and saw things worth reporting. This makes Garmin's JSON activity-type string, unconfirmed above,
   irrelevant to which activities are taken.
4. **Fitbit and Pixel Watch are reopened, through Health Connect on the Android app only.** The
   Google Health API's paid yearly assessment is ruled out. The per-route approval prompt is
   accepted, for the same reason as ruling 2: the skater completes a report by hand anyway.
5. **Apple Watch waits for the iOS build** (HealthKit on the phone). **Strava as a hub stays ruled
   out.**
6. **The season window: an activity counts from when the sentinels trigger the imagery until we end
   our season.** This is what "the winter months" in ruling 3 means. The window decides only which
   activities we keep, never anything about the ice (D3). What marks the two moments in the code
   today is under *Open design points* below.
7. **The Garmin mark on the two *Coming soon* rows stays**, and comes off only if Garmin objects
   (*What Gli does with Garmin data, and why* above).

What the Starter form will promise (the founder's rulings, also 2026-12-20):

8. **Activities that aren't on a listed lake inside the season window are discarded on arrival and
   never stored.** The window is ruling 6's.
9. **No AI provider processes Garmin data, and none is trained on it.**
10. **The Activity API only.** No health, sleep or body data.
11. **The invitation to write a report names the lake and the day.** The email may also show a map
    of the skater's own track: he doesn't want to give up showing their track in an email. The map
    image is drawn and stored on Convex, and Resend carries the email. A push notification names
    the lake and the day.

The form's third parties, as the founder read and accepted them on 2026-12-20:

- **Convex** (US): the database and server functions. It receives the activity push and stores the
  track and the link to the skater's Garmin account.
- **Vercel** (US): hosts the website that shows a skater their track and, once they post, their
  report.
- **Sentry** (US): error monitoring, diagnostics only, with personal data and form contents removed
  before anything is sent.
- **Resend** (US): delivers the email inviting the skater to write a report, which names the lake
  and the day and may show a map of the skater's own track (the map image is drawn and stored on
  Convex).
- **Expo, with Google's and Apple's push services**: deliver the push notification, which names the
  lake and the day.

No analytics provider receives Garmin data. No AI provider processes it, and it trains no model.

## Founder rulings, 2026-12-21

These are the founder's, as given on 2026-12-21, after Gli was accepted into Garmin's developer
program on 2026-12-20.

1. **The agreement he accepted is newer than the two public texts** summarized under *The terms
   that bind display* above. Its terms are not recorded in this repo, which is public; a question
   about what it allows goes to the founder.
2. **A Garmin-delivered track is never pushed to Strava or any other service.** Built ahead of
   the connection (D485): `strava.pushActivity` refuses a track from a provider in
   `ACCOUNT_BOUND_TRACK_PROVIDERS` with the reason `account_bound`, before a token is refreshed or
   the app's quota is touched, and says "Skates from your Garmin watch aren't sent to Strava.
   Garmin Connect can do that for you." The phone's queue settles that answer for good, shows it
   as a toast and offers no retry. Nothing else in the code sends a track to a fitness service; the
   group-share email may show it as a map (ruling 4).
3. **A Garmin-delivered track is erased when account deletion is final**, even on a report that
   stays (D485, amending D62). The report stays as "Deleted skater". Its photos keep the positions
   they were posted with, a photo placed along the track included: that position was granted to
   the photo, and it stays when the track goes.
4. **The group-share email may show a Garmin-delivered track** on its map, with the Garmin credit
   visible in the map image itself.
5. **No AI extraction, evaluation set or path-clustering inference ever takes a Garmin-delivered
   track, or anything derived from one.** This covers A10's author-side extraction, its eval sets,
   and L9's path-cluster hazard deduction.
6. **Mockups go to Garmin before any Garmin screen ships.** The founder sends them with advance
   notice, and a screen waits on that notice, not on a date; Garmin may answer quickly.
7. **The invitation's answers.** Declining deletes the track. One left unanswered is deleted after
   14 days: people are meant to report within a week anyway.
   *Reversed the same day* by the founder's answers to the B09 plan: dismissing deletes nothing, the
   skate can still be posted from for 7 days and sits at the bottom of *New report*'s list, and
   anything not posted is deleted 14 days after it arrived ([B09 §4.3, §16](../phases/B09-garmin-connection.md)).
8. **Disconnecting Garmin** stops delivery and deletes the tracks not yet posted. Tracks on posted
   reports stay.
9. **Per-point times stay on the server for a Garmin-delivered skate** until its report is posted,
   declined or expired, because placing photos along the track needs them. Posting drops them; the
   report keeps when the skate started and ended. This changes D478's rule that timed tracks stay
   on the device, for Garmin-delivered skates, and gets its own decision when the Garmin build is
   scoped.
10. **A report's own pin and bays stay when its Garmin-delivered track is erased**, like its
    photos. A report filed from a track takes its pin from the track's first point and its bays
    from the track's points; both are the report's, not the track's (D485).

The privacy notice says all of this under *Garmin, if you connect it* (`PRIVACY.md`, 2026-12-21),
and the terms name Garmin among the third-party services (`TERMS.md`, 2026-12-21).

## Open design points

These are the planning thread's open points, not rulings. Each is a question for the phase's scoping.

- **Per-point times on the server (ruled: ruling 9 of 2026-12-21).** Placing photos along a track
  needs a time for each point. Under D478 (A10-10, decided 2026-12-19), timed tracks stay on the
  device and per-point times never reach the server. Today a `gpsActivities` row
  stores the provider and its activity id, `sportType`, `startTime`, optional `endTime` and
  `elapsedSeconds`, the `path` as a GeoJSON line of longitude, latitude and elevation with no times,
  the resolved water bodies and bays, `photoUrls`, `promptState` and `linkedReportId`
  (`packages/convex/convex/schema.ts`). `ACTIVITY_PROVIDERS` already lists `garmin`,
  `google_health_connect`, `apple_health`, `coros` and `polar`, but `ingestTrack` accepts only
  `native` and `gpx`. Under ruling 2 the server would hold a timed track from Garmin's push until the
  report is posted, dismissed or expired, and the posted report would still store no times. That
  amends D478, so it needs its own decision when the phase is scoped; the privacy notice already
  says it (*Garmin, if you connect it*).
- **Activities that aren't on a lake (ruled: ruling 8).** A connected Garmin account pushes every
  activity its owner records, runs from home and bike rides included. The ones that aren't on a
  listed lake inside the window are discarded on arrival and never stored, and the connect screen
  would say so. What the on-lake test could use is already in the code. `resolveTrackToBodies` in
  `gpsActivities.ts` samples 24 points of a track against the lake outlines (D44), and
  `listedBodiesNearCoord` in `waterBodies.ts` finds the lakes near a point within a `marginMeters`
  that every caller must pass, since an unbounded corpus read once disabled the deployment
  (`CLAUDE.md`). The test itself is not designed here.
- **What marks the season window in the code (ruled: ruling 6).** Both moments live on A06i's
  season-watch row, one per season in `imageryIngestSeasons` (`lib/seasonWatchValidators.ts`),
  written by the daily tick `imageryIngest.maybeCheckSeasonOpen`. Its dates are lake dates
  (`YYYY-MM-DD`, `machineryWeather.ts`), while a track's `startTime` is an instant, so the test
  needs a day convention. The tick runs only on the deployment that writes shared data
  (`continuesHere` in `lib/sharedJobs.ts`).
  - **When the sentinels trigger the imagery.** Three fields could mark it:
    - `opensOn` is the day the watch opened. It opens when any one sentinel freezes, or on the
      corpus-wide signal, and `openedBy` says which. The sentinels are Upper Lake of the Clouds,
      Eagle Lake and Kinsman Pond (`SENTINELS` in `seasonWatch.ts`; staff can edit the roster
      through `seasonWatchSettings`). The schema warns that this row is an ice watch, not a skating
      season (D212).
    - `imageryNudgeOn` is the first night on or after `opensOn` that a sentinel fell to the imagery
      line, 20 °F by default (`IMAGERY_NUDGE_F` in `packages/core/src/seasonWatch.ts`).
      `imageryNudgeSites` lists the sentinels that reached it, and it queues the staff email that
      asks for imagery to start (`recordImageryNudge`). This is the closest to "the sentinels
      trigger the imagery". One sentinel is enough: the code never waits for all three.
    - `imageryStartedAt` is when staff pressed *Start imagery* (D214, `machineryImagery.ts`). The
      imagery itself runs only from that press, so it is the day imagery actually began. It is an
      instant, not a lake date.

    Which of `imageryNudgeOn` and `imageryStartedAt` the ruling means is the founder's call at
    scoping.
  - **When we end our season.** `closesOn`, with `closedAt` for when it was written, is in the
    schema's words "the only 'the season is over' signal in the system". The same tick writes it
    once (`recordSeasonClose`), on the day every ordinary site has gone `thawRunDays` (10 by
    default) days in a row without an overnight freeze, and no later cold snap moves it. It is
    automatic. *Gap:* no staff action ends a season, so if "we end our season" means a person's
    decision, nothing stores one today. The only staff action on the row is *Reset*
    (`seasonWatch.resetSeason`, D213), which moves the row whole into
    `imageryIngestSeasonsSuperseded` and lets the next tick decide again, so it clears both markers
    until the watch reopens.

  D249's calendar window (1 October through 30 June) and the skated days staff record
  (`seasonFieldDates`) are no longer the test. The window decides only what we keep, never what we
  say about the ice (D3).
- **The notification (its wording ruled: ruling 11).** What's built (A08, D174) is the in-app inbox (the web's bell, the phone's
  bell and tab dot), Expo push to the phone, and email through Resend. Web push is deferred: the web
  has no service worker. `activity_detected` already prompts about our own recorder's unreported
  skates: an hourly sweep takes rows still `pending` three hours after `detectedAt`, files one
  notification, and flips the row to `prompted`. A row is `pending`, `prompted`, `converted` or
  `dismissed`. What a declined or ignored prompt does to a held Garmin track is ruled (*Founder
  rulings, 2026-12-21*, ruling 7) and not built: today an unreported row is kept, and a search of
  `packages/convex` found no expiry for one. Account deletion keeps a row only when it is linked to
  a visible report, and never a Garmin row (D485, `accountDeletion.ts`).
- **What the review of D485 found (2026-12-21), and where each stands.** None is reachable until a
  Garmin row exists.
  - *A report's pin and bays taken from the track* stay, by ruling 10; a redraw of a bay keeps the
    bays a report stamped from an erased track was given (`resolveReportSubAreas`).
  - *The dedup could move a report's link onto the Garmin copy* (`garmin` outranks `apple_health`,
    `google_health_connect`, `strava` and `gpx`), leaving the copy it was filed from unlinked, so
    account deletion would erase both. Closed: neither the sweep's move nor the report's redirect
    puts a link on a copy that goes with the account, so the report keeps the copy it was filed
    from and that copy draws on the lake.
  - *A pointer to a deleted Garmin winner.* The community layer and the report link read a missing
    winner as none, but the owner's own lists (`listMine`, the dedup's candidates, the sweep's due
    rows) read any `supersededByActivityId` as superseded. Harmless at account deletion, where the
    owner is gone; the build's deletes on a live account (decline, the 14-day expiry, disconnect)
    must clear the pointers to the row they delete, or the lower-ranked copy vanishes from the
    owner's history.
  - *A lake drawn from a track.* `waterBodies.create` can build a public lake outline from a skater's
    track, whatever its provider. An outline drawn from a Garmin-delivered track would outlive the
    track. Whether that is allowed, or `create` refuses one as Strava push does, is the founder's
    call before the build.
- **What Gli does with Garmin data still holds** (*What Gli does with Garmin data, and why* above):
  the "Garmin [device model]" credit, advance notice with mockups before any new screen, and no AI.

## Build order

A proposal for the founder from the thread that wrote this note, not a ruling.

1. **After the cutover:** the Garmin application (ruling 1).
2. **After launch:** one pending-import path shared by every provider: the held track, the
   notification, the pre-filled sheet, and placement while the skater writes. It is built first
   against Garmin's push.
3. **Health Connect on the Android app**, feeding the same path on the device.
4. **HealthKit**, with the iOS build.
5. **Polar and the rest**, only if someone asks for them.

## What it unblocks, and where that's written

- **Phase 08's deferred list** — third-party capture adapters (Garmin / HealthKit / Health Connect /
  COROS / Polar) and the **watch-wins ingest path**, each integrated individually. The A-input side of
  the A→B→C pipeline; the native recorder is A-input #1 and these are #2 onward. See
  [`phases/08-native-capture.md`](../phases/08-native-capture.md).
- **L8** in [`08-legal-feasibility-checklist.md`](../08-legal-feasibility-checklist.md) — per-provider
  ToS / brand / health-data review at integration time (D24).
- **`05-accounts-and-credentials.md`** — the account table, ordered by lead time; update its row
  once the applications are in.

## When it becomes a phase

**It has: Garmin is [Phase B09](../phases/B09-garmin-connection.md)**, scoped 2026-12-21 after
Garmin approved Gli's app that day. The phase plan answers this note's *Open design points* or puts
them to the founder (its §16); this note stays the record of the providers, the rulings and the
Strava gate.

Once at least one approval lands, this is a `B`-era phase: the shared adapter shape (normalize any
track → `gpsActivities`, resolve to water body, link to report — the B spine Phase 08 already built), one
provider at a time, in the order proposed under *Build order* above. Not before — building adapters
against APIs we can't call is the speculative work the register exists to hold back.
