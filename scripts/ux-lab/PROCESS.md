# The usability QA process

How a part of the app is tested and fixed with agents for skaters, written down so it can be run again on
another part and improved. `README.md` explains the lab's commands and `TESTER.md` is the brief a tester
reads; this page is for whoever runs the session.

| | Writing a report | Reading one |
|---|---|---|
| When | December 2026 | December 31, 2026 to January 2, 2027 |
| What | The report sheet and the hazard form | Latest, an open report, ratings, comments, flags, blocks, a moderator's tools |
| Runs | 21 testers and 6 verifiers in the first wave | 14 testers, 206 verifiers |
| Issues | 153 in the first wave | 288, 42 of them severity 1 or 2 |
| Fixed | 9 of the first PR's 13 fixes held | 38 of the 42 verified, 3 fixed and not all tried, 1 left as decided |

What follows was written from the first. *A session on reading* is what the second did differently.

## The idea in one paragraph

Agents play skaters. Each gets a card (who they are, what happened on the ice), a signed-in headless
browser, and nothing else: no source code, no plans. They try to share what the card says, then read
their own post back as a stranger would and write down what was lost. Many runs with different people,
devices and starting points are merged into one register of issues, ranked by harm and by how many
testers met each one. Fixes are built in groups, merged, and then **checked in the same browser by a
verifier**, because a fix that passes its tests is still only partly right about a third of the time.

## Who does what

| Role | Sees the code? | Does |
|---|---|---|
| Lead (the session's main agent) | reads, never edits | plans, writes every brief, checks every claim, talks to the founder |
| Inventory writer | yes | lists everything the screen under test can do, from the code |
| Scenario writer | no (inventory only) | writes the cards and the coverage matrix |
| Tester | **no** | plays one card in one run; writes notes, effort, findings |
| Verifier | yes | reproduces named issues, or checks a merged fix claim by claim |
| Analyst | yes | merges findings into the register; keeps its status current |
| Builder | yes | builds one slate of fixes in its own worktree |
| Integrator | yes | joins builders' branches, reviews, opens the PR, sees it through CI and review |

All delegates ran on the strongest general model at high effort. The lead does no hands-on work: its
context is the only place the whole picture lives, and it is spent fastest by file dumps and tool output.

## The loop

1. **Inventory.** One agent reads the code and lists every field, mode, limit and exit of the screen
   (`plans/research/report-sheet-capability-inventory.md`). Cards are checked against it so that every
   capability is exercised by someone, and "nowhere to put it" findings can be told from "didn't find it".
2. **Cards and matrix.** 14 report cards, 4 hazard-only cards, 1 accident card, in
   `.runs/scenarios/` (gitignored: half paraphrase a private email archive). Each card varies viewport,
   starting situation, effort (minimum, typical, detailed, pro), behavior (straight, changes of mind,
   interrupted, mistake) and experience. `matrix.md` shows every pair of those is covered. A card has
   the story, "things that happen along the way", and a checklist for the read-back.
3. **Pilot pair.** Two runs first (one phone, one desktop). They found the lab's own faults before 17
   more runs could inherit them.
4. **Waves.** Three or four testers at a time, each on its own account. After each wave the lead reads
   the reports and updates `known.md`, a one-line list of what has been seen. Testers read it only at
   write-up, so a second sighting costs them one line and a first sighting gets the full treatment.
5. **Verify the worst.** A verifier (not blind) reproduces the severity 1 and 2 findings that only one
   tester saw, and settles disputes about cause. It writes `results.json`.
6. **Register.** The analyst merges every finding into issues (`R1`…), each with severity, who met it,
   whether it was replicated (two testers, or a verifier), evidence shots, suspected cause, and what the
   capability inventory says. `node scripts/ux-lab/register.mjs` builds `register.json`, `register.md`
   and one self-contained `register.html`, which is published as an artifact for the founder. The step
   that merges the findings is half findings itself, so it stays in `.runs/register-build/`, out of git;
   a new session writes its own (`STATUS.md` says what it must produce).
7. **Rulings.** The lead brings the founder decisions, each as a whole question with options and a
   recommendation. Answers arrive as comments on the lead's messages. Ideas the founder raises go in
   `.runs/ideas.md` with the date.
8. **Slates.** Fixes are grouped by code area, not by severity, so builders can work at once without
   touching the same files. One slate is one PR. Each fix is its own commit so any one can be dropped.
9. **Merge, deploy, rebuild.** The founder merges. Dev deploys itself. The lab's checkout is
   fast-forwarded to main and the founder restarts `serve.sh`.
10. **Fix check.** Two verifiers (phone, desktop) check the merged PR claim by claim, including edges,
    and list new problems the fix caused. A few of the original cards are rerun as a before/after.
11. **Status.** The register's `status.json` gets each verdict (`STATUS.md` says how). Leftovers
    become the first items of the next slate. Back to 8.

## A session on reading

The loop was the same. These parts were not.

- **Somebody has to have written what is read.** The first session's posts were still on dev. What was
  true of each, from the card it was written from, went into an answer key no tester sees, beside the cards.
  Cards that answer each other ran in order: one leaves a question, a later one finds it.
- **A reader says what they believe, then looks again.** After each report they wrote down from memory what
  they now thought was so, and checked it on the page. Of 274 beliefs, 192 were right, 25 wrong and 57
  unsure. The wrong ones were the best findings: nobody complains of what they misread.
- **Most issues came after the testers.** Testers raised 128, verifiers 97, agents reading the code 59, and
  the founder 4. So every verifier lists new problems, and a reading of the code is a wave of its own. What
  it finds is marked as not seen in a browser until somebody has.
- **One verifier, several accounts.** A rating, a comment, a flag or a block needs a writer, a reader and
  sometimes a moderator. One verifier held a run for each at the same time, and looked at the page as each.
  A test account's moderator role is given for this and taken back at the end.
- **A web-only branch was checked before it merged**, on a second port. One that changes the backend was
  checked on dev, after the merge's deploy.
- **Briefs were shared files.** One for everybody (the limits, the env rule, the machine), one for each role,
  and then a short one for the slate or the check. A new ruling was added in one place.
- **Questions to the founder kept a number** on the register's page, each with its options and a
  suggestion. An answer was written down in his own words, with the question, before anything was built.
- **Some things can't be tried on dev**: an accident that is being shown, a place weak every season. Tests
  cover them, and the PR says nobody has seen them.

**Two sessions ran at once**, on one server and the eight accounts. It worked because these were agreed
first: four accounts each, and a word before borrowing one; a letter each for issue ids (`R`, `L`); a range
of decision numbers each; and a word before restarting the server, or building in files the other is in. A
finding on the other's ground is sent to it, never fixed in passing.

## Setting up a session

- **Backend.** Everything runs against dev. Before the first post, find out who a post can notify:
  email groups, push, in-app notices, staff alerts. On dev the real email groups were switched off and
  only test groups left on. Feature flags the flow depends on must be on for the test accounts (a flag
  query answers "off" when signed out, so check it signed in).
- **Accounts.** Eight Clerk dev users (`.runs/accounts.json`), one run per account at a time. Sign-in is
  by sign-in token; a password can never complete on dev.
- **Server.** `scripts/ux-lab/serve.sh` builds `apps/web` for production and serves it on port 4310
  against dev, with Sentry and PostHog off. The first run names dev's web env file with `UXLAB_WEB_ENV`
  (`README.md`). The founder runs it in their own terminal: a server started by an agent dies with that
  agent's time limit. **It builds from the checkout the lab lives in**, so after a merge that checkout
  must be moved to main first, then the server restarted. Check the build, don't assume:
  `grep -rlF "<a string the merged PR added>" apps/web/.output/public/assets`.
- **Dates.** Cards say "today" and give clock times. Tell each tester the real date and how to read the
  card's times against it. Run a card after the time its story ends.
- **What testers must never touch** is in `TESTER.md`. Repeat the list in every brief anyway.

## What a brief must carry

A delegate knows only what its brief says, and its report is all the lead gets back.

**Every brief:** the working folder; what to read first, in order; the run id, account and viewport;
that the server is not theirs to start or stop; no git; no files outside their run folder; the real
date; the limits that protect real people; "finish inside this turn"; the exact shape of the report.

**Tester:** the card and nothing about the code or other runs. Corrections happen before posting. Post
once. `known.md` only at write-up, and then a section "Known items I did not hit". Never tell a tester
that a fix was made: a primed tester stops being evidence.

**Verifier:** the claims as numbered statements, each with its edges. Where to post, and to begin every
free text with `TEST`. The most it may post, as a hard cap: at the cap it stops and reports. A lake, or a
corner of one, that no other run uses. For each claim, the ruling it rests on. Only take back what you
posted; only answer on hazards by test accounts. Verdict per claim from a fixed list (`fixed`, `partly`,
`still there`, `not tested`), with the steps and shots for every case tried. A separate list of new
problems, each marked "likely caused by the fix" or not. What was not tested and why.

**When a claim is about things going wrong** (no signal, a crash, a sign-out nobody answers), name the lab's
command for it: `offline`, `crash`, `block` (`README.md`, *Breaking it on purpose*). Say that a crash in
`crashedByTheLab` is the lab's and never a finding, while what the app does next is. Check that the server was
built from the commit with the fix in it. If the claim needs somebody who signed in on that very page, say not
to use `open` or `reload` before it. These go to verifiers; a tester with a card has no use for them.

**Builder:** read `CLAUDE.md` first. The base commit and the branch name. The founder's ruling in his
own words, then what to build. The standing rules (safety invariant, refusals as toasts, relaxed copy,
no decision numbers in the UI, widen-only schema, never reach dev or production, the env-file rule
verbatim). Which areas belong to sibling builders. A decision-number range of its own. Review your own
diff with named lenses. Gates waited for inside the turn. The report: per fix what was built, every
judgment call in one line, questions for the founder as whole questions, real gate numbers, size.

**Integrator:** how to join the branches; the seams to check between them, each named; docs written
once; push; open the PR; watch CI to the end; one review round, read by the rules below; never merge.

## What gets measured

- **Steps** a person takes (taps, typing, drags, scrolls), per task and per repeated item, in
  `effort.json`. Budgets set before testing: a minimum report in 6 inputs, each further thickness
  reading in 2, moving a reading in 1, a hazard with n points in n+1. Measured at the start: 16 to 22
  for a minimum report, 6 to 19 for a reading.
- **Wrong turns:** steps that didn't do what the person expected.
- **Read-back:** for each line of the card's checklist, shown / only in the words / changed / lost /
  nowhere to put it.
- **Severity 1 to 4** (`TESTER.md`), set by the tester and settled by the analyst. **Replicated** means
  two testers or one verifier.
- **Fix verdicts** per claim, and how many fixes were only partly right. #353: 9 of 13 held.

Step counts from a headless browser with a slowed processor are comparable with each other. They are
not what a person on a phone would feel, and timings are never quoted as waits.

## Rules that protect people

- Nothing that could email or notify real people: check the recipients on dev before the first post
  and again before anything unusual. The accident section was run exactly once, with the founder's
  say-so, every text beginning `TEST - NOT A REAL INCIDENT`, and is never edited or repeated.
- The private email archive is design input only. Cards are paraphrases, stay gitignored, and nothing
  from it goes into the repo, the app, dev or any outside service.
- No real names or addresses in test data or in anything sent outside.
- A hazard is public the moment it is posted. A wrong one is taken back at once and reported.
- Never display an env file or a variable's value. The lab loads what it needs itself.
- Testers do not use outside sign-ins ("From Google Photos"), support messages, flags, bounties, group
  sharing or place naming. The lab itself refuses the first; the rest is still the brief's to say.

## What went wrong, and the rule that came from it

| What happened | Rule now |
|---|---|
| A shared wrapper script sent one tester's taps to another's browser | `LAB_RUN` and `LAB_ACCOUNT` guards; helper files only in the run's own folder |
| Testers changed their mind about a hazard after posting, leaving false public hazards | A change of mind comes before posting |
| The lab server died at an agent's two-hour limit, mid-wave | The founder runs `serve.sh` |
| The founder restarted the server and it served the old build | Move the lab's checkout to main first; check the build for a new string |
| Cards were launched before the time their story ends | Run a card after its story's end time, or tell the tester how to read it |
| A double-tap bug made a verifier publish two unlabeled hazards | Verifiers cancel instead of posting where they can, and take back at once |
| A blind tap opened an outside sign-in page and text was typed into it | Outside sign-ins are named in the limits; leave at once, type nothing |
| It happened again in the next session, though every brief forbade it | The lab enforces it: the browser never leaves the app, and the step that tried is refused (`README.md`, *It stays in the app*) |
| Taps chained in one command went blind; one hit Discard | Look before every tap that could post, discard or leave |
| Two steps about 3 s apart missed the app's 3 s window for a second press, and nobody could say how far apart a `doubletap`'s presses were | Use `doubletap` for a confirm; it says its interval, and `--gap` sets it |
| A verifier made 11 hazards against an aim of 6 | The brief gives a hard cap, not an aim; at the cap the verifier stops and reports |
| A verifier reported as severity 1 something that was the founder's own earlier ruling | The lead checks each "still broken" against the decisions before passing it on, and a claim cites the ruling and its edge |
| Three verifiers shared one lake, and each other's marks changed the counts | Each verifier gets its own lake, or its own corner of one |
| Clicks landed 40 px off after a wheel turn, and it read as the app's fault | It was the lab's browser bouncing the page; fixed. Try an odd gesture on the control page before reporting it |
| Fixes passed every test and 4 of 13 were only partly right in the browser | Every merged PR gets a fix check before its issues are called fixed |
| A size estimate of "about 300 lines" became 98 files | Don't estimate size before a builder has read the code; report the real number |
| A status note said a PR was waiting when it had merged | Read the PR's state before reporting on it; run `gh pr checks` yourself |
| A review comment on an older commit was read as a finding on the head | Read a re-review only when its summary names the head; judge inline comments by the commit they were made on; never reply; ask for a re-review only if it hasn't started |
| Local suites timed out with several builders running | Rerun a timed-out suite alone; a wrong value is always real; CI decides |
| Gates in several worktrees at once slowed every one until they timed out | `--maxWorkers=3`, and one heavy gate at a time in each |
| Two agents wrote their PR's words to one file in the shared scratch folder | Name such a file after its branch |
| A day of checks used up an account's daily limit on reports | Count the posts a day's checks need, and spread them over the accounts |
| A delegate ended its turn with gates still running | "Finish inside this turn" in every brief |
| Verifiers ran read-only git despite the brief | Harmless so far; keep saying it, and never give a tester a reason to need it |
| A sub-thread on another billing path stopped on a spending limit, mid-build | Start builders from the session itself; small partial work is cheaper to redo than to rescue |
| Parallel PRs all append to the same plan docs | Give each a decision-number range; expect a docs-only conflict fix as each merges |

## What it costs

Rough figures from the first session, per delegate: a minimum-report tester 5 to 9 minutes; a detailed or
pro card 20 to 40; a verifier 45 to 60; the analyst 20 to 40 per rebuild; a builder 40 to 45; an
integrator through CI and one review round about 105. Three or four run at once comfortably on this
machine. A wave of four cards plus triage is about an hour. A slate from ruling to open PR is two to
three hours.

## What to improve next time

- **Check a fix with backend changes before it merges.** A web-only fix can be: a second server on another
  port serves the branch against dev (`README.md`, *A branch, before it merges*). One that changes the
  backend needs a backend of its own, which doesn't exist yet, so it is checked after it merges.
- **A real phone.** The lab has no time wheel, no on-screen keyboard, and a pinch that is only an
  approximation. Each PR lists what to try on a real device; someone has to try it.
- **Metric units and a second time zone**, which no run covered because settings are off limits.
- **Before/after effort as a routine**: the same three or four cards rerun after every slate, with the
  numbers side by side in the register.
- **Keep the shared briefs.** They are in `.runs/briefs/`, with one session's rulings among them, so the next
  session writes its own. What is the same each time belongs beside `TESTER.md`, a reader's brief first.
- **A lake's own page**, which neither session tested as a whole.
- **Run the lab's browser tests in CI.** `test:browser` proves the fence and the hands, but only on a machine
  with the full Chromium.
- **Separate the register's code from its findings.** The merge step (`.runs/register-build/`) mixes the
  two, so it can't be committed and the next session can't reuse it as it is.
