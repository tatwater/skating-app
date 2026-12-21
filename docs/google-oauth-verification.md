# Google OAuth verification

What Google asks for before the web's *From Google Photos* stops showing the "unverified app"
screen, and the words to submit. Until it is verified, that screen appears and Google caps the
app at "100 new users in total". The requirements below were read from Google's own pages on
2026-12-13; read them again before submitting, because they change.

The scope is `photospicker.mediaitems.readonly`, on the OAuth clients listed in
[`plans/05-accounts-and-credentials.md`](../plans/05-accounts-and-credentials.md).

## Where it stands (2026-12-21)

- **Production has its own Photos client**, in its own Google Cloud project (*Gli Production*),
  with the Photos Picker scope added; Google labels the scope sensitive. Dev keeps its client in
  the Firebase project, so dev and production hold different client ids and secrets
  (`GOOGLE_PHOTOS_CLIENT_ID` and `GOOGLE_PHOTOS_CLIENT_SECRET` on each deployment).
- **A pick works on production:** *From Google Photos* on `skate.report` was proven on
  2026-12-21.
- **Still owed, all the founder's:** `skate.report` verified in Google Search Console, the branding
  page filled in, and the video. The video is a screen recording the founder makes himself: an
  automated recording isn't acceptable, since it captures the page without the address bar and
  Google usually refuses a sign-in inside an automated browser. Then the submission.

## The scope justification

A draft to put in your own words. Google also asks why a narrower scope would not work, which
the last sentence answers.

> Gli is a free community app where ice skaters share reports of conditions on lakes and ponds.
> A report can include photos. On the web, "From Google Photos" opens Google's own picker so a
> skater can choose photos from their skate. Gli uses `photospicker.mediaitems.readonly` only to
> read the photos the person picks in that session. It keeps only the ones they post, holds no
> ongoing access, and requests no refresh token. No narrower scope exists: the Picker scope
> already limits access to user-selected items, and Gli never requests library-wide access.

## Before submitting

- **Home page.** At the root of `skate.report`, visible without signing in, with no redirect. It
  must describe what Gli does; Google's words are that it "can not be only a login page". It
  links the privacy notice.
- **Privacy notice.** On the same domain, at the same link the consent screen uses. It must say
  how Gli handles Google user data.
- **Domain.** `skate.report` verified in Google Search Console by an owner or editor of the Cloud
  project. Every domain in a redirect address or JavaScript origin has to be covered.
- **Project.** Google recommends separate projects for testing and production, and asks that
  clients that aren't production-ready be removed from the one being verified. Production's
  project holds only production's clients, so it is the one submitted.
- **Addresses settled.** Adding a redirect address or changing the app's name after approval
  means verifying again.
- **Scope label.** Google's Data Access page lists this scope as sensitive (seen 2026-12-21), so
  the sensitive-scope review applies.

## The video

- In English, uploaded to YouTube as unlisted.
- Recorded against production at `skate.report`, with the same name and branding as the
  submission.
- Shows the whole flow: tapping *From Google Photos*, the consent screen with the app's name,
  picking photos, and those photos landing in a report.
- The browser's address bar is visible on the consent screen, so the OAuth client ID can be read.

Any photos already in the account will do.

## Timing

Google says brand review usually takes 2 to 3 business days, and that a sensitive-scope review
"can take up to 10 days".

## Not confirmed

- Whether the 100-user cap ever resets. Google's pages say only "100 new users in total". Plan
  as if it is permanent.
