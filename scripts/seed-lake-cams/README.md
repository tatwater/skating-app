# `@skating/seed-lake-cams`

The lake cameras we launch with (Phase B10), as data, and the loader that adds the ones a deployment is
missing.

```bash
pnpm --filter @skating/seed-lake-cams seed                  # a dry run on dev: writes nothing
pnpm --filter @skating/seed-lake-cams seed --apply          # adds what's missing on dev
pnpm --filter @skating/seed-lake-cams seed --prod           # a dry run on production
pnpm --filter @skating/seed-lake-cams seed --apply --prod   # adds what's missing on production
```

It checks `cameras.json`, and the deployment says which it is before anything else is asked of it. Then it
finds each camera's lake, says what it would add, and leaves the detail in `.report.json`. That's about a
minute. The functions it calls and the row each camera becomes are in `plans/phases/B10-lake-cams.md` §1.4,
*The launch data*.

`--corpus=<bodies.ndjson>` matches against the ETL merge's output instead. It reaches no deployment, so it
takes neither of the other two.

## `cameras.json`

- `cameras`: every camera a skater can see, as `show`, `link` or `off`.
- `notGoingIn`: the ones kept for staff, with the reason in our words and as
  the `hidden` the console shows, so a suggestion of one is recognized.

`src/types.ts` says what each field means, and `src/validate.ts` what each must hold to. Four are easy to
get wrong:

- **`waterBody.near` is a point on the lake, never the camera.** The loader asks which lake is at that
  point, and its name must be exactly ours. There is no database id, because dev's and production's differ.
- **A YouTube camera is its channel, and our words for picking out its stream.** A live stream is the
  camera when its title has all of them. Never write down a video's id or title, or use a title as a
  camera's name: those are YouTube's data, to refresh or erase within 30 days. Keep the numbers in: two
  of Boston and Maine Live's streams differ only in "cam 1" and "cam 2". A camera without words is never checked, so it has to be `off`
  and its `notes` have to say why.
- **A pin, a direction and a width each say where they came from:** `published` by the camera's owner,
  or our `guess`, with a confidence and what it rests on. The founder checks the guesses in the console,
  so the loader must record them as guesses, never as a person's placement. A camera that is, or may be,
  at somebody's home is marked `privateHome` and gets neither a pin nor a direction.
- **`expectedMinutes` is what we measured or its source states,** not a promise. `checkEveryMinutes` is how
  often we look, and only for a camera that needs its own pace. None does now.

A camera that's a link only because a filter sent our server a check page (Lake Morey, West Pond and Lake
View Landing) keeps `nothingForbids`, since its owner never said no. `pictureWas` is its picture's address, so a
suggestion of it is recognized and nobody starts asking for it again. Its pace is in `notes`, for showing it again.

## Running it twice

A run adds what's missing and **never writes to a camera that's already there**. That's how a pin, a
direction, an owner's "no", a hidden camera or a name staff corrected survives a second run. It never brings
back one staff deleted, either. A camera is known by its `key`, or by its source if staff added it by hand. A link is known by
the picture it showed before (`pictureWas`), if it has one.
The server decides both again as it writes.

So a correction to `cameras.json` doesn't reach a camera that's already loaded: make it in the console.

A camera whose lake can't be settled is **held and named**, never guessed at. Two always are: Inlet's, whose
lake the list doesn't name, and the entry that stands for 29 road cameras at once. A lake that's been renamed
in the console holds its cameras until the list has the new name.
