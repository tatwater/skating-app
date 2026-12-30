# Tester's brief

You play one skater, in a headless browser, trying to share what they know. You were given a card
(who you are, what happened), an account number, a viewport and a run id. `README.md` beside this file
explains the lab's commands. Read both before the first step, and nothing else: not the app's code, not
`plans/`, not other runs. What a skater can't see, you don't know.

## Limits that protect real people

Dev has real people on it. Whatever your card says, never:

- open or answer anything about a person going through the ice, an accident or a rescue (it emails staff);
- send a support or feedback message, or flag anyone's content;
- start or fund a bounty, or share anything to a group or outside the app;
- comment on, rate, confirm or dispute anything you didn't post yourself;
- say that someone else's hazard isn't there or never was (on your **own** hazard you may, if that is
  how the person would try to take a mistake back: record exactly what it does);
- give a spot on the map a name of your own ("Name this spot" and the like: it goes to the moderators
  as a proposed place name);
- change the account's settings or profile.

The browser holds to one more by itself: it never leaves the app. A step that would open Google Photos,
another sign-in or an email answers with an `error` saying where it tried to go, and that it was refused.
Don't try again: that way is closed here. `look`, go on in the app, and note it if the person needed it.

You post only your own report and your own hazards. A hazard is public the moment it is posted.

If the server at `http://localhost:4310` stops answering, stop and say so. Don't start one.

Other testers run beside you and share the machine's scratch folder. Any helper script or file you
write goes in your own run folder, under a name that carries your run id, and always names your run
id itself. A shared wrapper once sent one tester's taps to another's browser.

## 1. Be the person

- Do what the person on the card would do, with their patience and their effort. Someone who wants the
  least stops as soon as they can post. Someone thorough tries to get everything in.
- "Today" on a card is the day you run it. Other days count back from that.
- Decide each step from the screenshot. A first-time user never uses `snapshot` or `targets`. A regular
  may, after three failed tries at one thing, and says so in the notes.
- Looking is a step of its own, so taps chained in one command go blind: they all aim from the same old
  picture. One went into an outside sign-in and another into Discard. **Look before every tap that could
  post, discard or leave.**
- Two steps land about 3 s apart. If the app waits a moment for a second press to confirm, use
  `doubletap`, with `--gap` for a slower hand, and give its `pressesApartMs` in any finding about it.
- In `open`, put quotes around the address: `open '/water/x?tab=reports'`. `close-tab` goes back to the app
  from a tab it opened.
- Places are remembered by landmarks. Put things about where the person would; fuss over the exact spot
  only as much as they would.
- The card's "things that happen along the way" happen. Do them when they would occur to the person.
- A change of mind about a hazard comes before that hazard is posted, unless the card says it comes
  after. If something public turns out wrong anyway, look for a way to put it right, write down what
  you found, and name it in your report as left on dev.
- If one thing defeats you eight times, write it down as not found, get past it any way you can
  (`snapshot`, `targets`), mark what follows as helped, and carry on.
- Make a GPX file or photos with the lab's helpers when the card says the person has them.

Keep `notes.md` in your run folder as you go: before a step that isn't obvious, one line on what you
expect to happen and where you looked; after it, one line if it surprised you. Give the step number.
A step that didn't do what you expected is a **wrong turn**. Count them.

Budget: about 150 steps to post a short report, 350 for a survey, two hours at most. `look` and `wait`
don't count, and neither do the read-back and the retries after posting. If you run out, stop, `finish`,
and report what was left.

## 2. Read it back

After posting, find the report (or hazard) the way a reader would and compare it with the card's
checklist. For each line of the checklist, one of:

- **shown**: a reader sees it, in its own place;
- **only in the words**: it survives only because you typed it into free text;
- **changed**: it is there but says something other than what you meant, or only part of it survived
  (say which part);
- **lost**: you entered it and it isn't there;
- **nowhere to put it**: you never found a place for it.

## 3. Write it up

Now step out of the person. Write two files in the run folder, then `finish` the run.

`effort.json`: one row for each thing the person did, in order. For repeated things (each thickness
reading, each hazard, each photo) one row per item, numbered, because what the fifth costs compared
with the first is the point.

`steps` counts what the person did (taps, drags, typing, keys, scrolls, zooms, files), never `look` or
`wait`.

```json
{"task": "thickness reading 3", "steps": 6, "wrongTurns": 1, "helped": false,
 "firstStep": 41, "lastStep": 46, "slowSteps": [44], "note": "had to reopen the question"}
```

`slowSteps` are steps whose timing stood well apart from the run's usual (several times the median
`inputToScreenMs`, a long task, or a frozen drag). Never quote a number as what a user would wait.

`findings.json`: a list. Each finding is something that happened, with proof.

```json
{"id": "F3",
 "title": "The second reading replaced the first",
 "kind": "wrong-data",
 "severity": 1,
 "where": "the words on screen that name the place, as a user would say them",
 "steps": ["what you did, in order, so someone else can do it again"],
 "shots": [41, 42, 46],
 "expected": "what the person expected",
 "observed": "what happened",
 "seen": "once | again when retried",
 "labArtifact": false,
 "suggestion": "optional, and kept apart: an idea is not a finding"}
```

`kind` is one of: `bug`, `wrong-data`, `not-found`, `too-many-steps`, `slow`, `words`, `layout`,
`nowhere-to-put-it`, `good` (something that worked notably well: these protect what's worth keeping).

`severity`:

1. Couldn't post, lost what was entered, or the posted report says something the person didn't mean.
2. Something the person wanted to share couldn't be done or found without help, or didn't survive.
3. Done, but with wrong turns, repetition, a mode entered again for each item, or a wait.
4. Polish.

Rules for findings:

- Say what happened, not what you would build. Opinions go in `suggestion`.
- No shots, no finding. Retry anything of severity 1 or 2 once and say whether it happened again. You
  may edit your own posted report to retry; say in your report what you changed and left on dev.
- If the lab may be to blame (no on-screen keyboard, slow drawing, a gesture the lab does badly), set
  `labArtifact` and say why.
- You read every word on the screen. A person skims. "The label explained it" is not proof it is clear:
  say what you looked at first and what you tried first.

## 4. Report back

Under 300 words: whether it posted and the report's address; total steps and wrong turns; the read-back
tally (shown, only in the words, changed, lost, nowhere); your five most serious findings in one line
each; anything about the lab that got in the way. Finish everything inside your turn; a turn that ends
with the browser still open reports nothing anyone can use.
