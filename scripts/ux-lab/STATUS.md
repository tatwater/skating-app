# Keeping the register's status up to date

The register is the list of issues a session's testers found. Its data, and the scripts that hold its
findings, are in `scripts/ux-lab/.runs/`, which git ignores: this page is only how to work on it. File
names below are from that folder.

Edit `status.json`, then run, from the repo's root:

```
node scripts/ux-lab/register.mjs
```

That rebuilds `register.json`, then `register.md`, then `register.html`. It stops, and says what is wrong, if
`status.json` doesn't parse, names an issue that doesn't exist, or a slate and its issues don't agree. It prints a
line beginning *Check* when a run on a build with the fix met an issue marked fixed.

Set `asOf` each time: it is the date and time shown on the page.

## The slates

`currentSlates` is a list, so several can be in flight. Each has a `key` (one short word), a `name` (what the badge
says), a `branch`, a `pr` (`null` until it opens), a `note`, and `items`: one line per change, with the ids it answers.
`nextSlate` is the same without the key, for what is approved and not started; its key on an issue is `"next"`.
A slate that is built and can't go on without the founder has `waits: "founder"`.

**A slate's PR opens.** Add it to `prs` (`number`, `title`, `state: "open"`, `url`) and put its number in that slate's
`pr`. Every badge of that slate then shows the number. `note` is free text, so bring it up to date too.

**It merges.** Change its `state` to `"merged"` in `prs`. Every issue of that slate becomes *Fixed in #N, not yet
verified*, or *Partly fixed in #N* where it has `slatePart: true`. Nothing else is needed.

**A verifier has tried it.** Give each issue of the slate a `fixedBy` with that PR and the verdict (below), beside the
one it may already have. An issue is `fixed` only if no run found it partly fixed. Then take the slate out of
`currentSlates` and its key off the issues. Move the lines that answer no issue to the PR's `also`, so the page keeps
them.

**A new slate starts.** Add it to `currentSlates` and its key to each issue it answers.

## One issue

```json
"R1": {
  "fixedBy": [
    { "pr": 353, "verified": "partly", "verifiedIn": "fixcheck2-phone", "note": "What remained, in plain words." },
    { "pr": 354, "verified": "partly", "verifiedIn": "fixcheck3-phone", "note": "What remains now." }
  ],
  "slate": "identity",
  "slatePart": true,
  "slateNote": "What the slate does for it, or leaves.",
  "decision": { "closes": false, "note": "What was decided, by whom and when." },
  "held": "Why it waits for the founder."
}
```

- `fixedBy`: one, or a list when several PRs worked on it; the last one sets the badge. `verified` is `"fixed"`,
  `"partly"`, `"not verified"` or `"still there"`; `"partly"` needs a `note`. Whether the PR is open or merged is read
  from `prs`. `pr: null` means it got better and nobody knows which PR did it.
- `slate`: a slate's `key`, `"next"`, or a list of them when two slates touch one issue. The id must also be on a line
  in that slate's `items`. A line with no ids is a change no tester asked for.
- `held`: not being built because the founder has to decide first. Either a few words, or a list of questions, each
  `{ "n": 16, "title": "…", "asks": "…", "pictures": [{ "shot": "RUN/shots/012.jpg", "shows": "…" }] }`, a picture
  being the same as in an issue's `evidence`. In `asks`, say what happens now, then "Either …", "Or …" and
  "Suggested: …": the page letters the options, and an answer can be "16 B". `n` is the question's for good.
- `decision`: for something settled without a fix. `closes: false` when only part of the issue is settled; the badge
  then says so and the issue stays open.
- An issue that isn't in the file is open.

## The two rows at the top

Each severity 1 and 2 issue is counted once, in the first place that fits: fixed and verified; in a slate now (even
when an earlier PR fixed part of it); held for the founder; fixed, not yet verified; partly fixed with no slate; open
with no slate.

## Adding a run

The findings, and which issue each belongs to, are in `register-build/second.py` (`RUN` for testers, `VRUN` and `VF`
for verifiers, `BUILD` for the last PR in the build, and the `a(...)` entries). `register.py` refuses to build while a
finding is on no issue. Ids never change; a new issue takes the next number.
`node scripts/ux-lab/.runs/register-build/check.mjs` opens the built page and checks the filters, the counts against
`status.json`, the console and both themes; it takes about three minutes.

## A new session's register

`register-build/` belongs to the session that wrote it. For another one, start from its `register.py` and `status.py`
and replace the findings. What the page needs from it is `register.json`: `register-page.mjs` reads that, the
screenshots it cites, `scenarios/matrix.md`, and `ideas.md` if there is one, and warns when the counts disagree.

In `register.json`, a session of readers adds to an issue `raisedBy` (`who`: `"tester"`, `"verifier"`, `"code"` or
`"founder"`; `on`, and `run` or `words`), `people` (everybody who met it, testers or not) and `seenOn` (viewports), to
a run its `card`, and to the file `beliefs` (what each run came away believing: `yes`, `unsure`, `no`, and the `wrong`
ones). Any of the lists at the page's end may be left out.

**What the page says about one session is in `session.json`.** Without it the page is the first session's. Every part
may be left out:

| Key | What it gives |
|---|---|
| `title`, `intro` | The page's name, and its opening paragraphs |
| `idPrefix` | The letter its issues begin with, when it isn't `R` |
| `severities` | What each severity means here, by number |
| `stands` | *Where this stands*, for somebody coming back: `intro`; `ready` (the order to merge in); `first` (`what`, `ids`); `read`; `hand` (`pr`, `what`); `after`. The table in it is counted |
| `target` | The sentence over the count of severity 1 and 2 |
| `phone` | What only a real phone can show: `title`, `intro`, `lists` (`name`, `items` of `pr` and `what`) |
| `answered` | The founder's answers: `n`, `title`, `issue`, `answer`, `then` (what follows), `state` (`"building"`, `"built"`, `"merged"` or `"done"`) |
| `questionsNote`, `issuesNote`, `left` | A line over the questions, a line over the issues, and the words for what was left on dev (`title`, `intro`, `unit`) |
