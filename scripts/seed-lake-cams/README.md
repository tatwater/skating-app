# `@skating/seed-lake-cams`

The lake cameras we launch with (Phase B10), as data, and a dry run that matches each to its water
body.

```bash
pnpm --filter @skating/seed-lake-cams seed
```

**It writes nothing yet.** It checks `cameras.json`, reads the named water bodies, says what it would
add, and leaves the detail in `.report.json`. `--apply` is refused until the phase's contract
(`plans/phases/B10-contract.md`) says which mutation it calls. `--corpus=<bodies.ndjson>` matches
against the ETL merge's output instead, and reaches no deployment.

## `cameras.json`

- `cameras`: every camera a skater can see, as `show`, `link` or `off`.
- `notGoingIn`: the ones kept for staff, with the reason, so a suggestion of one is recognized.

`src/types.ts` says what each field means, and `src/validate.ts` what each must hold to. Four are easy to
get wrong:

- **`waterBody.near` is a point on the lake, never the camera.** It tells two lakes of one name apart.
  There is no database id, because dev's and production's differ.
- **A YouTube camera is its channel, and our words for picking out its stream.** A live stream is the
  camera when its title has all of them. Never write down a video's id or title, or use a title as a
  camera's name: those are YouTube's data, to refresh or erase within 30 days. Keep the numbers in: two
  of Boston and Maine Live's streams differ only in "cam 1" and "cam 2".
- **A pin, a direction and a width each say where they came from:** `published` by the camera's owner,
  or our `guess`, with a confidence and what it rests on. The founder checks the guesses in the console,
  so the loader must record them as guesses, never as a person's placement. A camera that is, or may be,
  at somebody's home is marked `privateHome` and gets neither a pin nor a direction.
- **`expectedMinutes` is what we measured or its source states,** not a promise.

## Running it twice

A run adds what's missing and **never writes to a camera that's already there**. That's how a pin, a
direction, an owner's "no", a hidden camera or a name staff corrected survives a second run. A camera is
known by its `key`, or by its source if staff added it by hand.

A camera whose lake can't be settled is **held and named**, never guessed at. Today that's the two at Old
Forge Pond, which has no row, and Inlet's, whose lake the list doesn't name.
