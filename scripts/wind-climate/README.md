# @skating/wind-climate — winter wind roses (A06c-1 / §1.4b)

A manual, run-on-demand ETL that gives each qualifying water body a **winter wind rose**: how often
wind blows from each of 16 compass sectors between December and March. Like the other `scripts/`
tools this is **not** built or deployed with the apps — you run it by hand.

Combined with the fetch profile, it answers the question a skater actually has: *which shore gets
hammered here?*

---

## Why this exists

The lake caption originally said Lake Willoughby is **"most open to wind out of the south-southeast"**
— on the basis that its longest fetch runs SSE. That is a claim about **geometry** wearing the
clothes of a claim about **wind**, and a direction with five miles of open water that wind never
blows from is not an exposed shore.

Founder catch, 2026-08-02:

> *"I am almost certain Lake Willoughby never gets wind out of the south… the terrain (mountains)
> around lakes drastically impact the chance that wind could come from particular directions."*

So we measured it. Willoughby, Dec–Mar, from the WIND Toolkit:

| From | Share of winter hours |
| --- | --- |
| SE | **19.4%** |
| NW | **18.6%** |
| SSE | **16.1%** |
| NE | 0.8% |

A strongly **bimodal** rose along the lake's NNW–SSE trough, with the E/NE quadrant essentially
blocked by Mount Pisgah and Mount Hor. The specific prediction was wrong — wind out of the south is
common here — and the **reasoning was exactly right**: terrain dominates, and it funnels wind *along*
the valley rather than excluding half of it.

Hence **D90**: exposure is `winterFrequency[k] × fetchM[k]`, and **a lake with no rose says nothing
about wind at all**. There is deliberately no fallback to fetch-alone, because that fallback is the
claim this pipeline exists to stop making — and its failure mode is a plausible sentence, not an
empty one.

---

## Source: NREL WIND Toolkit

WRF on a **2 km grid** over the contiguous US, hourly, wind speed and direction at 10 m.

**Why not the Global Wind Atlas**, which resolves 250 m and would see more terrain — three reasons,
in increasing order of how much they settle it:

1. Its public `/api/*` paths all return the site's HTML shell; the real services sit on a
   contractor's *staging* host. Depending on an undocumented endpoint is the fragility D71 argues
   against.
2. Its published climatology is **annual**. Prevailing December wind is not prevailing July wind, and
   only the WIND Toolkit's hourly data lets us filter to the skating season.
3. Decisively: its downloadable GIS layers are `wind-speed`, `power-density`, `capacity-factor`,
   `air-density`, `RIX` and `combined-Weibull-A`/`-k` — where **"combined" means combined *across*
   sectors**. There is no directional layer to build a rose from at all.

---

## Setup

```bash
cp .env.example .env.local
```

Then fill in a **free** API key from <https://developer.nlr.gov/signup/> (instant, emailed):

```
WIND_TOOLKIT_API_KEY=<your key>
WIND_TOOLKIT_EMAIL=you@example.com
```

Both are required — the API wants an active email on **every request**, not only at signup.
`.env.local` is gitignored.

> **Why `WIND_TOOLKIT_*` and not `NREL_*`:** the API's host moved from `developer.nrel.gov`, which no
> longer resolves at all, to `developer.nlr.gov`. Naming the credential after the **dataset** rather
> than the provider means it survives the next move too.

---

## The two commands

### 1. Dry run — always do this first

```bash
pnpm --filter @skating/wind-climate snapshot --dry-run
```

**Costs zero API requests.** It walks the corpus, folds the qualifying bodies onto the WIND Toolkit's
native 2 km grid, and prints the arithmetic before you commit to it:

```
[wind] 116070 bodies scanned · 3184 qualify · 1902 distinct 2 km cells
[wind] 9510 requests (5 winters x 1902 cells), ~175 min at 1/s
[wind] the grid dedupe saves 6410 requests
```

Read those numbers against the budget — **10,000 CSV requests/day, one per second**. Requests are the
scarce resource here, not storage, which is the whole reason the dedupe exists: many lakes share a
2 km cell, and a rose is a property of the cell rather than of the lake.

Only bodies whose **longest fetch clears the caption's own floor** qualify. Anything smaller would
spend requests on a number nothing will ever render.

### 2. The real run

```bash
pnpm --filter @skating/wind-climate snapshot
pnpm --filter @skating/wind-climate derive
```

`snapshot` archives five years (2010–2014) per cell under `.raw/`. `derive` reads that archive,
accumulates Dec–Mar hours into 16 sectors, normalizes to frequencies, and writes each body's rose
to Convex without calling the WIND Toolkit.

**Resume by rerunning `snapshot` without `--refresh`.** It skips cell-years already on disk rather
than restarting the multi-hour pass.

**Effect trial (D279):** only the cell-year fetch uses Effect. The CLI still fetches serially and
paces the next cell-year separately from retry backoff. A network error or 5xx gets four total
attempts unless that cell-year has seen a 429, which raises the total budget to eight. On a 429,
honor `Retry-After` (seconds or HTTP-date), up to four minutes; otherwise use the usual backoff.
Permanent HTTP refusals and failed CSV body reads aren't retried. Wind keeps its existing RunLogger
reporting; the elevation Sentry setup isn't enabled for wind.

| Command | Flag | Effect |
| --- | --- | --- |
| `snapshot` | `--dry-run` | Report the plan, spend nothing, write nothing |
| `snapshot` | `--limit=N` | Limit the run to N cell-years, not N lakes or cells |
| `snapshot` | `--refresh` | Re-fetch existing cell-years instead of resuming |
| `derive` | `--prod` | Write to production; without it the deployment must answer dev (it is asked its tier and name before the first write, D473) |

---

## Where this sits in the A06c run order

It is **step 4 of 5**, and the order is load-bearing:

1. canonical water re-import — geometry, shape stats, `interiorPoint`
2. depth + elevation — `pnpm --filter @skating/lake-depth load-elevation`
3. `pnpm --filter @skating/run-log call regionStats:recompute` (`call --prod` on production)
4. **this** — needs `fetchProfileM` from step 1 to know which bodies qualify
5. *(A06c-2's data, then)* `pnpm --filter @skating/etl backfill-cells` — **one** re-score at the very end

Running this before step 1 finds nothing to do, because no body has a fetch profile yet.

---

## What lands, and what it is worth

One field per body: `waterBodies.windRose`, sixteen frequencies summing to 1, indexed by the
direction wind blows **from** — the same convention every forecast API reports and the same sector
order as `fetchProfileM`, so the two multiply elementwise. Plus `windRoseSource: 'wtk_2km'`.

Nothing is fetched at read time. The caption reads the stored column.

**Two denominator guards**, the same discipline as D78 and D86:

- A cell with fewer than **4,000 winter hours** stores **nothing**. A rose renders as *"about 19% of
  the time"*, which reads identically whether it summarizes 300 hours or 14,000.
- The caption always states the **percentage**, never a bare superlative. *"Most exposed to the
  northwest"* is a claim with nothing behind it.

**Honest limits**, worth knowing before anyone reads too much into a rose:

- **2 km, so a small pond inside a tight valley gets its valley's wind, not its own.** That is the
  right resolution for the question and the wrong one for a hollow.
- **2010–2014.** A climatology, not a trend, and it says nothing about this winter.
- **One point per lake**, from the same `interiorPoint` the fetch profile is cast from. Wind varies
  across a big lake; this characterises the body.

---

## Levers we deliberately left on the table

Each of these is a **choice we made**, not a limit of the dataset. They are written down because the
moment to reach for one is a winter from now — when a rose reads wrong and nobody remembers what was
ever adjustable.

**Height is not one of them.** `winddirection_10m` / `windspeed_10m` is 10 m above ground: standard
anemometer height, and the level every forecast is quoted at. WTK also serves 40–200 m, but those are
turbine hub heights describing wind no skater ever feels. Settled.

### 1. Three more winters

WTK covers **2007–2014**. `WTK_YEARS` takes 2010–2014 — five of the eight available.

| | |
| --- | --- |
| Cost | 9,553 cells × 3 winters = **28,659 requests** |
| Wall clock | ~3 days, pacing under the 10,000/day cap |
| Reach for it when | five winters turn out not to wash out an anomalous one |

### 2. Finer than hourly

`interval` accepts **5, 15, 30 or 60** minutes. We send 60, which is what makes every cell-year
exactly 8,760 rows.

The quota is on **requests, not bytes** — so 5-minute data costs *the same number of requests*, but
returns 12× the rows and turns a 3.3 GB archive into roughly 40 GB.

Reach for it if the question ever becomes about gusts or squall timing. It is not what a seasonal
rose describes, which is why hourly is right here.

### 3. The strong-wind threshold

`STRONG_WIND_MIN_MPS = 8.94` m/s in `packages/core/src/windRose.ts` — **exactly 20 mph**, picked to
be a number a person can picture rather than a round figure in metric.

This is the cheap lever, and the whole reason the archive exists: **re-deriving at a different
threshold costs minutes of local compute and zero requests.**

```bash
pnpm --filter @skating/wind-climate derive --campaign=<id>
```

Lower it to 6.71 m/s and 15 mph hours start counting as strong. The value used is stored per row as
`strongWindMinMps`, so a corpus that mixes thresholds is detectable rather than silently incoherent.

### What is *not* cheap

Re-fetching. The 47,765 cell-years behind these roses cost days against a 10,000-a-day cap, which is
why `.raw/` is archived byte-faithfully and mirrored to R2 rather than reduced on the fly. Anything
answerable from **speed and direction at 10 m, hourly, 2010–2014** is a `derive` away. Anything else
is a fetch.
