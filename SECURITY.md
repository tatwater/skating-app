# Security policy

Gli is a free, volunteer-run app with one maintainer. Reports of security problems are welcome and
taken seriously.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately, either way:

- **GitHub's private vulnerability reporting** (preferred): the repository's
  [Security advisories](https://github.com/tatwater/skating-app/security/advisories/new) page,
  *Report a vulnerability*. Only the maintainer sees it.
- **Email** to **support@skate.report**, with "Security" in the subject.

Helpful to include: what is affected (a page, an API function, a file in this repository), how to
reproduce it, and what someone could do with it.

While you look into a problem, please:

- use only your own account, or accounts you made for the purpose;
- don't read, change or delete anyone else's data beyond the least needed to show the problem, and
  tell us what you saw;
- don't run anything that degrades the service for others: load tests, mass sign-ups, spam through
  the app's email;
- give us a reasonable time to fix it before you talk about it publicly.

## What happens next

You'll get a reply as soon as the maintainer can, saying whether the problem is confirmed and what
will be done. When a fix ships, you'll hear about it, and you'll be credited in the advisory if you
want to be.

## Scope

- **In scope:** the web app at `skate.report` and its backend, and the code in this repository.
- **Also welcome:** problems in the development deployment (`skating-app-eight.vercel.app`), which
  runs the same code on test data.
- **Out of scope:** the services the app is built on (Convex, Clerk, Vercel, Cloudflare, Resend and
  others) — please report those to the provider — and findings that need a compromised device or
  browser.

Only the newest code is supported: the live site and the `main` branch. There are no older releases
to patch.

## Not a security issue

A **dangerously wrong ice report** in the app isn't a vulnerability: flag it in the app, where
moderators see it quickly. Reports are people's observations at a time and place, never a verdict on
whether ice is safe.
