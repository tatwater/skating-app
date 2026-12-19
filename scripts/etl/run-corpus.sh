#!/usr/bin/env bash
#
# One unified-corpus campaign, end to end (A07a).
#
# The OSM-per-state path has had `run-canonical.sh` since A06c, for a stated reason: the interesting
# arguments are the ones that are easy to forget, and a run row missing its provenance is the failure
# that whole workstream was about. The A07a path — the one that decides every row in the corpus — had
# no wrapper at all. It was four commands typed by hand, and the 2026-08-07 campaign is what that
# costs: a `corpus_merge` run with an empty Path, and a `canonical_water` run labeled "unscoped
# canonical water" for the load of all 25,050 bodies.
#
#   ./run-corpus.sh <campaign-id> [--refresh] [--apply-sub-areas --actor=<profileId>]
#                   [--mentions=<mentions.csv> | --without-corpus] [--skip-landmarks]
#
# The loaders now discover `.scratch/merge/merge-manifest.json` on their own, so this script is a
# convenience and an ordering guarantee rather than the only way to get a full record. What it adds
# that discovery cannot: the load order (bodies BEFORE sub-areas — a bay needs its parent to exist),
# one campaign id across every pass, and a refusal to load a merge that did not finish.
#
# **Landmarks ride the campaign (D202).** After the bodies and the bays, the landmark pass matches
# OSM + GNIS to the bodies just loaded (it re-exports their outlines — new bodies need their names
# too) and loads them, then loads the community corpus's unplaced names into the moderator queue
# (/admin/water/place-names). Applied, like the bodies: both loads are idempotent (what the landmark
# load retires comes back with the catalogs), a moderator's edits and removals survive them, and a
# decided queue name is never reopened. The
# corpus inventory is gitignored input; the default path is the one the inventory tool writes, and
# a campaign without it must say `--without-corpus` (a landmark load without the corpus would
# erase every corpus count). `--skip-landmarks` leaves the stage out.
#
# **Which deployment** (B07-5): dev, unless `--prod` is given. Before anything else runs — before the
# log, the campaign's row or the first pass — `confirm-target` asks the deployment `convex run` reaches
# what it is: without `--prod` it must say dev, with it production, and one that states no
# `DEPLOYMENT_TIER` (or can't be asked) refuses the campaign with what to set. The answer is exported
# as `RUN_TARGET_TIER` with the name it gave as `RUN_TARGET_NAME`, and every pass and every
# campaign-row call is given the same `--prod` and held to both: a pass that reaches another
# deployment (a key or `.env.local` changed mid-campaign) refuses before it writes. Within a pass,
# every call is pinned to the deployment that pass proved (run-log's `openTarget`, D473).
#
# ## It logs itself, so you never have to pipe it — and you must not
#
# ⚠ **`./run-corpus.sh … | tee run.log` reports SUCCESS for a run that failed.** A pipeline's exit
# status is its *last* command's, so `tee` returning 0 masks this script returning 1 — and `pipefail`
# does not help, because it governs pipelines *inside* a script rather than one a caller wraps it in.
# That happened on 2026-08-09: the sub-area step refused a missing `--actor`, the script exited 1,
# and the wrapper reported exit 0. The prune correctly did not run; nothing else said so.
#
# The known half of this trap was already written down — *"piping a long run through `tail` hides its
# progress until the pipeline ends; log to a file"* — and the fix for both halves is the same, so the
# script now does it. Output goes to stdout **and** `.scratch/merge/run-<campaign>.log`, which means
# there is no reason left to wrap it and no way for a wrapper to eat the status.
#
# **Every line is stamped** (B01-7a, D218): `2026-11-25T13:26:04-0500 ══ load bodies`. The log was a
# record that could say what happened but never when, so a pass that went quiet for forty minutes
# read the same as one that finished in four. The stamp is added inside the script's own logger,
# so the status rule above is untouched; `runCorpus.test.ts` runs this file against a failing pass.
#
# **Every pass carries the campaign id**, the region masks and the landmark match included, so the
# campaign's run rows group as one (`importRuns.by_campaign`).
#
# **The campaign keeps its own row** (B01-8a, D341), so Machinery can draw it live: opened before the
# first pass with the flags and the plan (each skipped pass with why), beaten as each pass starts, and
# closed from the `EXIT` trap with the script's real exit status and the pass it was in — on success,
# on a failing pass, on a refused merge, and on a signal (below). Each pass's row points at it through
# `RUN_CORPUS_PARENT` and names itself through `RUN_CORPUS_PASS`. The row is bookkeeping: if it can't
# be opened (a deployment from before it) the campaign runs exactly as before, and nothing here can
# change the exit status. A stop asked in the console is honored between passes (exit 130).
#
# ## A signal stops the campaign at the pass it interrupted (D369)
#
# A pass's status reaches this script through `pnpm`, and on the operator's laptop `pnpm` is a
# version-switching launcher that **reports 0 when the pass under it is interrupted** (measured in
# B05's first full aerial run). So an interrupt is never read from a pass's status: a Ctrl-C, a
# SIGTERM and a closed terminal (SIGHUP) are each trapped, and once the pass has returned the script
# stops with the signal's status (130, 143, 129), saying so, running nothing after it; the campaign's
# row closes with that status. A Ctrl-C and a hang-up reach the pass too (the terminal sends them to
# the whole job), as does a `kill` of the job's process group (`kill -TERM -<pgid>`); **a `kill` of
# this script's PID alone does not**, so the pass runs to its own end — a merge, forty-five minutes —
# before the script stops. Until 2026-11-30 only the Ctrl-C was trapped: a SIGTERM or a hang-up
# ended the script with its row closed **succeeded** (the `EXIT` trap read 0), and each of the three
# killed the log's writer (see the logger below).
#
# **And the campaign's row can't be left open by a signal's timing** (the same day, later). The row's
# open and close run outside the terminal's process group, each bounded, so a Ctrl-C pressed again
# while the close runs no longer kills it; and a signal that lands during the open is held until the
# row's id is read, then honored, so the row it made is closed with the signal's status rather than
# left open under an id the script never learned (`shielded_campaign`, below).
set -euo pipefail

# Where the caller stood, so a relative --mentions= path means what they typed.
CALLER_PWD="$PWD"
cd "$(dirname "$0")"

CAMPAIGN="${1:?usage: ./run-corpus.sh <campaign-id> [--prod] [--refresh] [--apply-sub-areas --actor=<id>] [--mentions=<csv> | --without-corpus] [--skip-landmarks]}"
shift
# What the script was asked, verbatim, for the campaign's row.
FLAGS=("$@")

REFRESH=""
APPLY_SUB_AREAS=""
ACTOR=""
# The corpus inventory's aggregate — gitignored, written by training_data/tools/corpus-mentions.
MENTIONS="$(cd ../.. && pwd)/training_data/google_group/mentions/mentions.csv"
WITHOUT_CORPUS=""
SKIP_LANDMARKS=""
PROD=""
for arg in "$@"; do
  case "$arg" in
    --prod) PROD="--prod" ;;
    --refresh) REFRESH="--refresh" ;;
    --apply-sub-areas) APPLY_SUB_AREAS="--apply" ;;
    --actor=*) ACTOR="$arg" ;;
    --mentions=*)
      MENTIONS="${arg#--mentions=}"
      case "$MENTIONS" in /*) ;; *) MENTIONS="${CALLER_PWD}/${MENTIONS}" ;; esac
      ;;
    --without-corpus) WITHOUT_CORPUS="--without-corpus" ;;
    --skip-landmarks) SKIP_LANDMARKS="1" ;;
    *) echo "unknown argument: $arg" >&2; exit 1 ;;
  esac
done

# The same rule as the sub-area check below: a cheap argument refuses at second two, not after the
# merge. A landmark stage with neither the corpus nor an explicit `--without-corpus` would load
# landmarks with no community names — erasing every corpus count the last campaign attached.
if [ -z "$SKIP_LANDMARKS" ] && [ -z "$WITHOUT_CORPUS" ] && [ ! -f "$MENTIONS" ]; then
  echo "the landmark stage needs the corpus inventory, and ${MENTIONS} is not there." >&2
  echo "pass --mentions=<mentions.csv>, --without-corpus to build landmarks without it," >&2
  echo "or --skip-landmarks to leave the stage out (D202)." >&2
  exit 1
fi

# ⚠ **An explicit `--apply-sub-areas` must never be silently skipped**, and this is the only place
# that can say so cheaply. The sub-area step below treats a missing `--actor` as "skip and carry on",
# which is right for a plain `./run-corpus.sh <id>` — but an operator who typed `--apply-sub-areas`
# asked for a write, and answering that with a SKIP line and exit 0 is the same class of lie as the
# `| tee` trap in the header: a run that reports success for something it did not do.
#
# Checked HERE rather than at the step, because the rule this campaign already paid to learn is that
# *a cheap argument must not be able to fail an expensive campaign at its last step*. Two seconds in
# is the honest place to refuse; forty-five minutes and 25,000 bodies later is not.
if [ -n "$APPLY_SUB_AREAS" ] && [ -z "$ACTOR" ]; then
  echo "--apply-sub-areas needs --actor=<profileId>: every sub-area write is audited (A02/D60)" >&2
  exit 1
fi

# The target, proven before anything runs or logs (see the header); the refusal is on stderr. It
# answers the tier and the name (`-` for none given) on one line.
CONFIRMED="$(pnpm --silent --filter @skating/run-log confirm-target ${PROD:+$PROD})" || {
  echo "refused: the campaign's target is not confirmed — nothing ran" >&2
  exit 1
}
# Only `dev <name>`, `dev -` (a dev that gave no name: a local or older backend, held to its tier
# alone) or `production <name>` is an answer (`confirm-target`'s `CONFIRMED_ANSWER`). Empty output, a
# tier alone or anything else is refused before anything is exported: a launcher can exit 0 with
# nothing printed (an interrupt), and an empty tier would turn the campaign's hold off.
CONFIRMED_ANSWER='^(dev ([a-z]+(-[a-z]+)*-[0-9]+|-)|production [a-z]+(-[a-z]+)*-[0-9]+)$'
if [[ ! "$CONFIRMED" =~ $CONFIRMED_ANSWER ]]; then
  echo "refused: confirm-target answered no tier and name to hold the campaign to — nothing ran" >&2
  exit 1
fi
RUN_TARGET_TIER="${CONFIRMED%% *}"
RUN_TARGET_NAME="${CONFIRMED#* }"
[ "$RUN_TARGET_NAME" = "-" ] && RUN_TARGET_NAME=""
export RUN_TARGET_TIER RUN_TARGET_NAME

SCRATCH=".scratch/merge"
MANIFEST="${SCRATCH}/merge-manifest.json"

# **Self-logging, via process substitution rather than a pipe.** `exec > >(tee …)` redirects this
# script's own stdout; the script still exits with its own status, where `./run-corpus.sh | tee`
# would exit with `tee`'s. That difference is the whole point — see the header.
mkdir -p "$SCRATCH"
LOG="${SCRATCH}/run-${CAMPAIGN}.log"

# One stamp per line: ISO 8601 with the offset, so a campaign across midnight or a clock change
# still reads in order. Bash's own clock (4.2+) where it has one — a `date` per line forks — and
# `date` on the macOS system bash (3.2). A last line with no newline is stamped, never dropped.
if (( BASH_VERSINFO[0] > 4 || (BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 2) )); then
  stamp_lines() {
    local line
    while IFS= read -r line || [ -n "$line" ]; do
      printf '%(%Y-%m-%dT%H:%M:%S%z)T %s\n' -1 "$line"
    done
  }
else
  stamp_lines() {
    local line
    while IFS= read -r line || [ -n "$line" ]; do
      printf '%s %s\n' "$(date '+%Y-%m-%dT%H:%M:%S%z')" "$line"
    done
  }
fi

# The logger outlives a Ctrl-C, a SIGTERM and a hang-up sent to the job: the signal is the script's to
# handle, and a `tee` killed by it would lose the last lines — the stop line and the campaign row's
# close among them — exactly when they matter. Bash already keeps a script's background jobs from a
# Ctrl-C, and **an explicit `trap '' INT` here undoes that for the `tee`** (measured 2026-11-30, bash
# 5.3 on macOS: the `tee` then dies on the Ctrl-C and the script's next line ends it by SIGPIPE, 141 —
# this line said `trap '' INT` until then). So only the other two are named, as in `run-aerial.sh`.
exec > >(trap '' TERM HUP; stamp_lines | tee "$LOG") 2>&1
TEE_PID=$!

# ── The campaign's own row (D341) ─────────────────────────────────────────────────────────────────
# Every call is best-effort and its failure ignored: bookkeeping never breaks the thing it books.
campaign() { pnpm --silent --filter @skating/run-log campaign ${PROD:+$PROD} "$@"; }
CAMPAIGN_RUN=""
CURRENT_PASS=""
# Where the open's answer lands, so a signal can't lose it (below); removed once read, and at exit.
OPEN_OUT="${SCRATCH}/.campaign-open-$$"

# **The row's open and close land whatever the terminal sends meanwhile** (D369, amended). Each runs
# outside the terminal's process group, as the run logger's own close on the way out does: `set -m`
# starts a background job in a group of its own (bash 3.2 and 5 alike, with a terminal or none), so a
# Ctrl-C, a hang-up or a `kill` of the job's group reaches this script but not the call — `pnpm` and
# Node, which reset any signal a shell ignored, never see it.
#
# **Each is bounded, behind the CLI's own bounds.** The campaign CLI gives each of its calls one beat
# (60 s, then its tee's 5 s of grace: 65 s) and makes at most four a verb (the proof of its target,
# then, for the close, its finish, a finish without the exit code should the first be refused, and
# its log line), and it prints the open's id the moment the start answers. Four calls are 260 s; so
# `RUN_CORPUS_CAMPAIGN_CALL_LIMIT` (300 s unless a test says otherwise: the 260 and 40 s for pnpm's
# and Node's start-up) is a backstop past all of them, never reached while the CLI's own limits
# work: a hung deployment costs each call its beat, and the script goes on. Reached, the call's group gets a
# SIGTERM first — the CLI's tee passes it on to the `convex` command it started in a group of its
# own, which a SIGKILL of the tee would leave running — and a SIGKILL 5 s later. `$1` is the file the
# call's stdout goes to, or empty for the log; the rest are the campaign CLI's arguments.
CAMPAIGN_CALL_LIMIT="${RUN_CORPUS_CAMPAIGN_CALL_LIMIT:-300}"
# Whole seconds, else the default: a value bash can't count with would end the script inside the
# `EXIT` trap, before the row's close and with the wrong status.
case "$CAMPAIGN_CALL_LIMIT" in
  '' | *[!0-9]*) CAMPAIGN_CALL_LIMIT=300 ;;
  *) CAMPAIGN_CALL_LIMIT=$((10#$CAMPAIGN_CALL_LIMIT)) ;;
esac
shielded_campaign() {
  local out="$1"
  shift
  set -m
  if [ -n "$out" ]; then
    campaign "$@" </dev/null >"$out" &
  else
    campaign "$@" </dev/null &
  fi
  local pid=$!
  set +m
  # By the shell's own clock (whole seconds), so the limit is what the line below says it was.
  local began=$SECONDS
  while kill -0 "$pid" 2>/dev/null; do
    if [ $((SECONDS - began)) -gt "$CAMPAIGN_CALL_LIMIT" ]; then
      # A SIGTERM first, so the CLI's tee ends the command it started in a group of its own; the
      # whole group is waited on (its leader may go first), five seconds at most, then killed.
      kill -TERM -- "-$pid" 2>/dev/null || true
      local grace=0
      while kill -0 -- "-$pid" 2>/dev/null && [ "$grace" -lt 100 ]; do
        sleep 0.05 || true
        grace=$((grace + 1))
      done
      kill -KILL -- "-$pid" 2>/dev/null || true
      echo "══ the campaign's row: ${1} gave no answer in ${CAMPAIGN_CALL_LIMIT} s, so it was given up" >&2 ||
        true
      break
    fi
    # A signal ends this nap (it is in the terminal's group), never the wait: the loop goes on.
    sleep 0.05 || true
  done
  local status=0
  wait "$pid" 2>/dev/null || status=$?
  return "$status"
}

# **And the script waits for its own logger.** Bash does not wait for a process substitution at exit,
# so `tee` can be torn down with the pipe still holding the last lines — which on a FAILING run are
# exactly the lines worth keeping. Closing both descriptors gives `tee` its EOF, `wait` reaps it, and
# the original status is re-raised explicitly so the trap itself cannot become the thing that eats the
# exit code the header is about. The campaign row closes first, with that same status, while the log
# is still open to say so; nothing it does can touch `$status`.
#
# **A second Ctrl-C can't leave the row open.** Until 2026-11-30 the close ran in the terminal's group
# with the traps reset, so a Ctrl-C pressed again while it ran (the operator's usual answer to a stop
# that seems slow) killed the close and the script with it, and the row read *running* until the stall
# rule called it. Now every further signal is ignored while the close runs, and the close runs
# shielded and bounded; once it has, a signal ends the wait for the logger below as it always did, so
# a logger held open by something left running can't make the script deaf.
finish() {
  local status=$?
  trap '' INT TERM HUP
  rm -f "$OPEN_OUT"
  if [ -n "$CAMPAIGN_RUN" ]; then
    shielded_campaign "" close "$CAMPAIGN_RUN" --exit="$status" --last-pass="$CURRENT_PASS" || true
  fi
  trap - INT TERM HUP
  exec 1>&- 2>&-
  wait "$TEE_PID" 2>/dev/null || true
  # Bash before 4.4 can't `wait` for a process substitution ("not a child of this shell"), so on the
  # macOS system bash (3.2) the `wait` above returns at once and the last lines — the stop line and
  # the row's close among them — could miss the file. There the logger is polled until it ends, for
  # five seconds at most; where the `wait` worked it has already ended and this costs nothing.
  local polls=0
  while kill -0 "$TEE_PID" 2>/dev/null && [ "$polls" -lt 100 ]; do
    sleep 0.05
    polls=$((polls + 1))
  done
  exit "$status"
}
trap finish EXIT
# A signal ends the script with its own status through the trap above, whatever bash would do alone
# and whatever the pass under `pnpm` reported: bash runs these once the pass in the foreground has
# returned, so nothing after it starts. The stop line names the last pass begun, which is the one
# the signal cut short unless it came between passes (the row's `--last-pass` reads the same way).
# It must not be able to change the status: a logger that is somehow gone would otherwise end the
# script by SIGPIPE (141) — the old Ctrl-C failure — and the row would close with that instead.
# A signal repeated from here on changes nothing: the first one's status stands.
stopped() {
  trap '' PIPE INT TERM HUP
  echo "══ stopped by a signal (status ${1}), the last pass begun ${CURRENT_PASS:-none}: nothing after it runs" >&2 ||
    true
  exit "$1"
}
# **Until the row's id is known, a signal waits** (D369, amended): the open runs shielded (above), so
# a Ctrl-C can't kill it after Convex made the row and before its id came back — a row this script
# could never close. The signal is held here, and honored the moment the id is read: the script stops
# with its status, and the row closes with it.
PENDING=""
held() {
  if [ -z "$PENDING" ]; then
    PENDING="$1"
    trap '' PIPE
    echo "══ stopping as soon as the campaign's row is open, so it can be closed; pressing again changes nothing" >&2 ||
      true
  fi
}
trap 'held 130' INT
trap 'held 143' TERM
trap 'held 129' HUP
echo "══ logging to ${SCRATCH#./}/run-${CAMPAIGN}.log — do NOT pipe this script; it eats the exit code"

# The plan, as this script will run it: a pass it will skip says why, decided by the same flags the
# steps below read. (Sub-areas can also be skipped later, when the merge emits none.)
PLAN_ARGS=(--plan=build-region,merge,load,load-sub-areas,landmarks,load-landmarks,load-landmark-names,backfill-cells
  --hand=prune-floor,seed-standing,retire-absorbed)
if [ -z "$ACTOR" ]; then PLAN_ARGS+=("--skipped=load-sub-areas:no --actor given"); fi
if [ -n "$SKIP_LANDMARKS" ]; then
  for pass in landmarks load-landmarks load-landmark-names; do
    PLAN_ARGS+=("--skipped=${pass}:--skip-landmarks")
  done
elif [ -n "$WITHOUT_CORPUS" ]; then
  PLAN_ARGS+=("--skipped=load-landmark-names:built without the corpus")
fi
shielded_campaign "$OPEN_OUT" open "$CAMPAIGN" "${PLAN_ARGS[@]}" -- ${FLAGS[@]+"${FLAGS[@]}"} || true
# Its last line, read by this shell itself: a `$(tail …)` runs in a subshell, which takes the default
# for every trapped signal, so a signal held through the open would kill it and lose the id.
CAMPAIGN_RUN=""
if [ -f "$OPEN_OUT" ]; then
  while IFS= read -r OPEN_LINE || [ -n "$OPEN_LINE" ]; do CAMPAIGN_RUN="$OPEN_LINE"; done <"$OPEN_OUT"
fi
rm -f "$OPEN_OUT"
# A Convex id or nothing: whatever else came back is not a row to point the passes at.
case "$CAMPAIGN_RUN" in *[!a-z0-9]* | "") CAMPAIGN_RUN="" ;; esac
export RUN_CORPUS_PARENT="$CAMPAIGN_RUN"
trap 'stopped 130' INT
trap 'stopped 143' TERM
trap 'stopped 129' HUP
# A signal held through the open: honored now that the row (if any) can be closed.
if [ -n "$PENDING" ]; then stopped "$PENDING"; fi
if [ -z "$CAMPAIGN_RUN" ]; then
  echo "══ the campaign's own row could not be opened — its passes still record their own rows"
fi
echo "══ on ${RUN_TARGET_TIER}${RUN_TARGET_NAME:+ (${RUN_TARGET_NAME})} — watch it at /admin/machinery/corpus?campaign=${CAMPAIGN}"

# Each pass: named for its row, a heartbeat on the campaign's, and the console's stop honored here,
# between passes — the only place the script can stop without cutting a pass in half.
begin_pass() {
  if [ -n "$CAMPAIGN_RUN" ]; then
    local said
    said="$(campaign pass "$CAMPAIGN_RUN" "$1")" || said=""
    if [ "$said" = "stop" ]; then
      echo "══ asked to stop in the console — stopping before ${1}" >&2
      exit 130
    fi
  fi
  CURRENT_PASS="$1"
  export RUN_CORPUS_PASS="$1"
}
skip_pass() {
  if [ -n "$CAMPAIGN_RUN" ]; then campaign skip "$CAMPAIGN_RUN" "$1" "$2" || true; fi
}

# The region masks come first and are not optional: the merge clips against `boundaries.ndjson` and
# `downstate-ny.geojson`, and a stale mask moves tens of thousands of bodies across the region line
# without changing anything else about the run.
echo "══ region masks (TIGER)"
begin_pass build-region
pnpm --filter @skating/admin-areas build-region --campaign="$CAMPAIGN" $PROD

echo "══ merge — three catalogs, one filter"
begin_pass merge
pnpm --filter @skating/etl merge --campaign="$CAMPAIGN" $REFRESH $PROD

# **The merge is not a step that can be half-done.** It writes `bodies.ndjson` before the manifest,
# so a manifest on disk is the merge's own statement that it reached the end — and loading a corpus
# from a truncated artifact is the one mistake here that is invisible afterwards.
if [ ! -f "$MANIFEST" ]; then
  echo "merge did not write ${MANIFEST} — refusing to load a corpus it did not finish producing" >&2
  exit 1
fi

echo "══ load bodies"
begin_pass load
pnpm --filter @skating/etl load "${SCRATCH}/bodies.ndjson" --campaign="$CAMPAIGN" $PROD

# Bays after bodies, always: `importBaySubAreas` resolves a parent by catalog id and refuses a bay
# whose lake is not in the table yet. Dry by default — seeding sub-areas is audited to a person, so
# it needs an explicit actor and an explicit --apply-sub-areas.
if [ ! -s "${SCRATCH}/sub-areas.ndjson" ]; then
  echo "══ no sub-areas emitted — skipping"
  skip_pass load-sub-areas "the merge emitted no sub-areas"
elif [ -z "$ACTOR" ]; then
  # ⚠ **Skipped, not failed** (2026-08-09). `load-sub-areas` requires `--actor` *unconditionally* —
  # even for a dry run — while this script only ever guarded the `--apply` case. So a plain
  # `./run-corpus.sh <id>` reached that command with no actor and exited 1 at the **last** step, after
  # a 45-minute merge and a 25,000-body load had both succeeded. The campaign read as a failure, and
  # the non-zero exit then suppressed the prune the operator was meant to run next.
  #
  # Bays need an actor by design (A02/D60 audits every sub-area write to a person), and this script's
  # own comment already said it needs *both* an actor and `--apply-sub-areas`. So the honest
  # behavior when neither is present is to say what was not done and carry on — the bay lane is
  # idempotent and can be run on its own afterwards, which is exactly what the message tells you.
  #
  # This branch is reachable only when the operator asked for **neither**. `--apply-sub-areas` with no
  # actor is refused up at the argument parse, because a skip is an honest answer to a request that
  # was never made and a dishonest one to a request that was.
  echo "══ sub-areas: SKIPPED — no --actor given, and every sub-area write is audited (A02/D60)"
  echo "   the bodies above are loaded and this changes nothing about them. To seed bays:"
  echo "   pnpm --filter @skating/etl load-sub-areas ${SCRATCH}/sub-areas.ndjson \\"
  echo "     --campaign=${CAMPAIGN} --actor=<moderatorProfileId> [--apply]${PROD:+ $PROD}"
else
  echo "══ load sub-areas${APPLY_SUB_AREAS:+ (applying)}"
  begin_pass load-sub-areas
  pnpm --filter @skating/etl load-sub-areas "${SCRATCH}/sub-areas.ndjson" \
    --campaign="$CAMPAIGN" "$ACTOR" $APPLY_SUB_AREAS $PROD
fi

# Landmarks last: they are matched to the bodies this campaign just loaded (so the body outlines are
# re-exported), and a name a live bay already carries is skipped (so the bays go first).
if [ -n "$SKIP_LANDMARKS" ]; then
  echo "══ landmarks: SKIPPED (--skip-landmarks). To run the stage on its own:"
  echo "   pnpm --filter @skating/etl landmarks --refresh-bodies --mentions=<mentions.csv> --campaign=${CAMPAIGN}${PROD:+ $PROD}"
  echo "   pnpm --filter @skating/etl load-landmarks --campaign=${CAMPAIGN} --apply${PROD:+ $PROD}"
  echo "   pnpm --filter @skating/etl load-landmark-names --campaign=${CAMPAIGN} --apply${PROD:+ $PROD}"
else
  echo "══ landmarks — OSM + GNIS matched to the bodies just loaded (D202)"
  begin_pass landmarks
  if [ -n "$WITHOUT_CORPUS" ]; then
    pnpm --filter @skating/etl landmarks --refresh-bodies $REFRESH --without-corpus \
      --campaign="$CAMPAIGN" $PROD
  else
    pnpm --filter @skating/etl landmarks --refresh-bodies $REFRESH --mentions="$MENTIONS" \
      --campaign="$CAMPAIGN" $PROD
  fi
  echo "══ load landmarks"
  begin_pass load-landmarks
  pnpm --filter @skating/etl load-landmarks --campaign="$CAMPAIGN" --apply $WITHOUT_CORPUS $PROD
  if [ -n "$WITHOUT_CORPUS" ]; then
    echo "══ place-names queue: SKIPPED — built without the corpus"
  else
    echo "══ load the corpus's unplaced names into the moderator queue"
    begin_pass load-landmark-names
    pnpm --filter @skating/etl load-landmark-names --campaign="$CAMPAIGN" --apply $PROD
  fi
fi

# **Prominence last** (B01-7b, D332): the load carries each body's stored richness term (it can't
# afford to read it), so only `waterBodies:backfillCells` re-reads it (put-ins, depth, contours,
# activity), re-cells each body by it and re-ranks its open Corpus tasks; it then checks every open
# task ranks by its body's score, repairing any that don't (any still drifting is a warning, left to
# the drift repair — never a failed campaign). n7-4 left it to a hand that never ran it (and its load
# still reset the term: 14,199 scores fell, 499 tasks sorted low for hours). After the landmarks; safe
# to re-run whole, and a failed page fails the campaign here.
echo "══ prominence — each body's score and map cells, re-derived after the load"
begin_pass backfill-cells
pnpm --filter @skating/etl backfill-cells --campaign="$CAMPAIGN" $PROD

echo
echo "campaign ${CAMPAIGN} complete — its record is at /admin/machinery/corpus?campaign=${CAMPAIGN}"
echo "Still manual, and deliberately so — all four change what the map shows, so all are dry by"
echo "default (add --apply to write) and none runs without you. Order does not matter; skipping any"
echo "is silent."
echo
echo "  pnpm --filter @skating/etl prune-floor --campaign=${CAMPAIGN}${PROD:+ $PROD}"
echo "      A dry run; --apply demotes the rows the current admission rules refuse — to dormant,"
echo "      never deleted (A07b)."
echo
echo "  pnpm --filter @skating/seed-destinations seed-standing --campaign=${CAMPAIGN} \\"
echo "    --gazetteer=training_data/google_group/gazetteer.csv${PROD:+ $PROD}"
echo "      A dry run; --apply shelves the bodies this campaign inserted with no evidence of access"
echo "      or use (A07b) — a fresh import lands ACTIVE, and this is what puts a new region's 5,000"
echo "      unskated ponds to sleep."
echo
echo "  pnpm --filter @skating/etl retire-absorbed \\"
echo "    --campaign=${CAMPAIGN}${PROD:+ $PROD}"
echo "      A dry run; --apply folds the duplicate rows this merge collapsed (D136). REQUIRED after"
echo "      any merge that absorbed pairs: the load is an upsert, so it never removes a row it simply"
echo "      stopped emitting."
echo
# Bodies this campaign's merge no longer emits (B01-7b, the founder's ruling): the load never removes
# a row it stopped emitting. `waterBodies:pruneNotInCampaign` sets each to dormant — never deletes;
# Activate, or new evidence, brings it back — and skips user-drawn, curated, by-request,
# duplicate-flagged or merged, delisted and attached bodies; a page mostly unstamped (a failed load
# batch, not a changed catalog) is refused. Paged, so it is a loop; run it after this load, never
# after one with failed batches.
echo "  Shelve the bodies this campaign no longer emits — a DRY RUN; the apply form sets"
echo "  \"apply\":true. Dormant, never deleted; protected bodies skipped; blast-radius guard. Each"
echo "  call proves the deployment again and is held to the one this campaign proved. Paste from"
echo "  the args line on:"
echo "  args='{\"campaignId\":\"${CAMPAIGN}\",\"apply\":false}'"
echo "  prod='${PROD}'"
echo "  tier='${RUN_TARGET_TIER}'"
echo "  name='${RUN_TARGET_NAME}'"
cat <<'STEPS'
  while :; do
    out=$(RUN_TARGET_TIER="$tier" RUN_TARGET_NAME="$name" pnpm --silent --filter @skating/run-log call $prod waterBodies:pruneNotInCampaign "$args") || break
    printf '%s' "$out" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));for(const b of d.sample)console.log((d.applied?"shelved ":"would shelve ")+(b.name||"(unnamed)")+" "+b.externalId+" "+b.acres+" ac")'
    args=$(printf '%s' "$out" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const a=JSON.parse(process.argv[1]);process.stdout.write(d.isDone?"":JSON.stringify({...a,cursor:d.cursor}))' "$args")
    [ -z "$args" ] && break
  done
STEPS
