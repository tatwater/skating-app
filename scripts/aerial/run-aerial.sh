#!/usr/bin/env bash
#
# The summer aerial, one campaign, by stage or whole (B05 §3.1).
#
#   scripts/aerial/run-aerial.sh <campaign> [--stage select|tiles|assemble|verify|cleanup|all]
#                                [--states NH,VT] [--cells <file>] [--from-current] [--pilot <name>]
#                                [--dry-run] [--old <key> --live-since <YYYY-MM-DD>] [--prod]
#
# `all` (the default) runs select → tiles → assemble → verify and stops at the first refusal; one
# stage re-runs that stage against the campaign's stored manifest; cleanup is only ever run alone.
# Every stage is its own `pnpm --filter @skating/aerial <stage>` CLI reading the same arguments
# through `stages.ts`' `parseStageArgs`, so a flag means one thing everywhere; each writes its own
# run row (`aerial_select`, `aerial_tiles`, `aerial_assemble`) under the one campaign id.
#
# **Every argument is checked before anything starts** (`src/tilesRunArgs.ts`): the flags, and where
# the run rows would go — a pilot (`--pilot`, a `naip-pilot-<YYYYMMDD>` campaign) writes them to a
# throwaway local backend only and refuses dev and prod (G-8 a); a build writes them to dev without
# `--prod` and to production with it, the deployment proven by its own answer (the founder's ruling
# of 2026-12-18, superseding F-4 a's dev only). A cheap argument must never fail an expensive build
# at its last step (run-corpus.sh's lesson).
#
# The heavy stages run on Fly and this laptop orchestrates them for the build's wall time (7–9 h for
# the region; the first full run, naip-20261130, took 7 h 24 min): run it under `caffeinate -i`. Every stage resumes — a sleep costs a re-run of the
# reconcile, not the work done. The README is the runbook, the gated steps and the Fly traps.
#
# ## It logs itself, so you never have to pipe it — and it refuses to be piped
#
# ⚠ `run-aerial.sh … | tee run.log` would report the pipe's status, `tee`'s 0, for a run that
# failed (run-corpus.sh's 2026-08-09 trap). So output goes to the terminal **and**
# `scripts/aerial/.scratch/run-<campaign>.log`, every line stamped, and a piped stdout is refused
# outright. The exit status is always the failing stage's own.
#
# ## A Ctrl-C stops the build at the stage it interrupted (D369)
#
# A stage's status reaches this script through `pnpm`, and on the operator's laptop `pnpm` is a
# version-switching launcher (pnpm 10 starting the workspace's pnpm 12) that **reports 0 when the
# stage under it is interrupted** — measured, and how campaign naip-20261130's first launch, stopped
# by a Ctrl-C during select, went on to `══ tiles`. So the script never takes a stage's status alone
# as the verdict on an interrupt: it traps SIGINT, SIGTERM and SIGHUP, lets the stage take the signal
# too (the terminal sends it to the whole job; each stage closes its run row and frees its lock), and
# once the stage has returned, stops with the signal's status (130, 143, 129) and runs nothing after it.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# The gitignored `scripts/aerial/.env.local` (the README's list: `AERIAL_IMAGE`, `R2_BUCKET`,
# `R2_REMOTE`, a pilot's `CONVEX_DEPLOYMENT`), loaded before anything reads it — the run rows'
# target check included (which asks the deployment what it is, `src/runTarget.ts`: a pilot's local
# backend must state `DEPLOYMENT_TIER=dev` like dev itself) — and never echoed. `spawn.sh` loads the same file the same way, so a value
# there wins over the shell's in both. `AERIAL_ENV_FILE` points elsewhere (the tests).
ENV_FILE="${AERIAL_ENV_FILE:-$HERE/.env.local}"
if [[ -f "$ENV_FILE" ]]; then set -a; source "$ENV_FILE" >/dev/null 2>&1; set +a; fi
USAGE="usage: run-aerial.sh <campaign> [--stage select|tiles|assemble|verify|cleanup|all] [--states NH,VT] [--cells <file>] [--from-current] [--pilot <name>] [--dry-run] [--old <key> --live-since <YYYY-MM-DD>] [--prod]"

# A FIFO (`| tee`) or a socket (how most process runners wire stdout): either way the status a
# caller sees is not necessarily this run's. Redirect to a file or a terminal instead.
if [[ -p /dev/stdout || -S /dev/stdout ]]; then
  echo "run-aerial.sh refuses to be piped: a pipe reports its last command's status, not this run's." >&2
  echo "It logs itself to scripts/aerial/.scratch/run-<campaign>.log: run it in a terminal, or with" >&2
  echo "its output sent to a file (> /dev/null) and its status read from \$?." >&2
  exit 64
fi

CAMPAIGN="${1:-}"
if [[ -z "$CAMPAIGN" || "$CAMPAIGN" == -* ]]; then
  echo "$USAGE" >&2
  exit 64
fi

# A relative --cells path means what the caller typed: absolutize it before moving.
ARGS=()
expect_cells=""
for arg in "$@"; do
  if [[ -n "$expect_cells" ]]; then
    [[ "$arg" == /* ]] || arg="$PWD/$arg"
    expect_cells=""
  elif [[ "$arg" == --cells ]]; then
    expect_cells=1
  elif [[ "$arg" == --cells=* && "${arg#--cells=}" != /* ]]; then
    arg="--cells=$PWD/${arg#--cells=}"
  fi
  ARGS+=("$arg")
done
cd "$HERE"

# The stages, or the refusal — before the log exists, so a refused run leaves nothing behind.
TSX="${AERIAL_TSX:-pnpm --silent exec tsx}"
STAGES="$($TSX src/tilesRunArgs.ts "${ARGS[@]}")" || exit $?

# Everything but `--stage`, forwarded to each stage CLI (which takes its own stage as given).
FORWARD=()
skip=""
for arg in "${ARGS[@]:1}"; do
  if [[ -n "$skip" ]]; then skip=""; continue; fi
  case "$arg" in
    --stage) skip=1 ;;
    --stage=*) ;;
    *) FORWARD+=("$arg") ;;
  esac
done

# The build's page in the console (Machinery › Summer aerial; `consoleUrl.ts`' `aerialBuildPath`,
# which the console-links guard holds this to), printed first and last — unless nothing here writes a
# row to read there: a dry run writes none, and cleanup isn't part of a build.
BUILD_LINK="/admin/machinery/aerial?build=${CAMPAIGN}"
SHOW_LINK=1
if [[ "$STAGES" == cleanup ]]; then SHOW_LINK=""; fi
for arg in ${FORWARD[@]+"${FORWARD[@]}"}; do
  if [[ "$arg" == --dry-run ]]; then SHOW_LINK=""; fi
done

SCRATCH="${AERIAL_SCRATCH_DIR:-$HERE/.scratch}"
mkdir -p "$SCRATCH"
LOG="$SCRATCH/run-${CAMPAIGN}.log"

# One stamp per line, ISO 8601 with the offset (run-corpus.sh's logger): bash's own clock where it
# has one, `date` on the macOS system bash. A last line with no newline is stamped, never dropped.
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

# Process substitution, not a pipe: the script still exits with its own status. And it waits for
# its logger, so a failing run's last lines — the ones worth keeping — reach the file. The logger
# ignores a hang-up and a SIGTERM sent to the job (bash already keeps it from a Ctrl-C): it outlives
# the stage's close and the stop line below, which would otherwise meet a dead pipe and end the
# script by SIGPIPE, not the signal's status.
exec > >(trap '' HUP TERM; stamp_lines | tee -a "$LOG") 2>&1
TEE_PID=$!
finish() {
  local status=$?
  exec 1>&- 2>&-
  wait "$TEE_PID" 2>/dev/null || true
  # Bash before 4.4 can't `wait` for a process substitution, so on the macOS system bash (3.2) the
  # `wait` returns at once: the logger is polled until it ends, five seconds at most, so the last
  # lines still reach the file (as `run-corpus.sh` does). Where the `wait` worked this costs nothing.
  local polls=0
  while kill -0 "$TEE_PID" 2>/dev/null && [ "$polls" -lt 100 ]; do
    sleep 0.05
    polls=$((polls + 1))
  done
  exit "$status"
}
trap finish EXIT
echo "══ ${CAMPAIGN}: $(echo $STAGES) — logging to ${LOG} (do NOT pipe this script)"
if [[ -n "$SHOW_LINK" ]]; then echo "══ watch it in the console: ${BUILD_LINK}"; fi

# The signal's status once one arrives; empty until then. A trap runs once the stage in the
# foreground has returned, whatever status the chain above it then reports.
STOPPED=""
trap 'STOPPED=130' INT
trap 'STOPPED=143' TERM
trap 'STOPPED=129' HUP
stopped_at() {
  echo "══ ${1} was stopped (status ${STOPPED}): nothing after it runs. Its run row is closed failed; run the build again to carry on."
  exit $STOPPED
}

for stage in $STAGES; do
  if [[ -n "$STOPPED" ]]; then stopped_at "the build"; fi
  echo "══ ${stage}"
  status=0
  pnpm --filter @skating/aerial "$stage" "$CAMPAIGN" ${FORWARD[@]+"${FORWARD[@]}"} || status=$?
  # An interrupt first, whatever the chain reported; then the stage's own failure, as `set -e` would.
  if [[ -n "$STOPPED" ]]; then stopped_at "$stage"; fi
  if (( status != 0 )); then exit $status; fi
done

echo
if [[ -n "$SHOW_LINK" ]]; then
  echo "campaign ${CAMPAIGN}: $(echo $STAGES) done — its build is on ${BUILD_LINK}"
else
  echo "campaign ${CAMPAIGN}: $(echo $STAGES) done"
fi
