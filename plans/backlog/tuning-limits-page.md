# Tuning: a console page for limits

> **Backlog.** Noted at the founder's request (2026-12-17) during B07-2, so the Tuning phase finds
> it. The limits themselves shipped in B07-2 (`plans/phases/B07-web-launch.md` §6); this is the page
> that would show them.

**The mock:** Paper file *Gli · Admin console · Review 5*, page *Tuning · Limits*; the HTML source
is `skating-mockups/admin-variants/tuning-limits-v5.html`.

**What building it needs that isn't recorded today:**

- **History of use.** `personLimits` keeps only the timestamps inside each current window, so
  nothing says what a typical or a heaviest person uses. A typical and a heaviest figure per limit
  need a small rollup of each person's peak per limit.
- **A log of refusals** (person, limit, time). Being turned away writes nothing today, for the
  per-person limits and the service-wide ceilings (`CEILINGS` in `packages/core/src/rateLimits.ts`)
  alike.

The ceilings' typical and busiest day could come from the existing per-day call counts, if address
search (Geoapify) is counted there too. Health's quotas panel shows nothing per person and nothing
for address search.
