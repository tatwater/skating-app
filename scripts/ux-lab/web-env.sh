# Sourced by `lab` and `serve.sh`, which set LAB first. Loads the web app's env file for dev into this
# shell; nothing here prints or copies it. The file is the first of these that is named or there:
#
#   1. UXLAB_WEB_ENV, a path;
#   2. the one the server was last started with (`serve.sh` notes its path, never its contents);
#   3. this checkout's own apps/web/.env.local.
#
# Answers 1, having loaded nothing, when that file isn't there.
WEB_ENV_NOTE="$LAB/.runs/serve/web-env"
NO_WEB_ENV="no web env file there: set UXLAB_WEB_ENV to the path of dev's apps/web/.env.local"

load_web_env() {
  ENV_FILE="${UXLAB_WEB_ENV:-}"
  if [[ -z "$ENV_FILE" && -f "$WEB_ENV_NOTE" ]]; then ENV_FILE="$(cat "$WEB_ENV_NOTE")"; fi
  if [[ -z "$ENV_FILE" ]]; then ENV_FILE="$LAB/../../apps/web/.env.local"; fi
  if [[ "$ENV_FILE" != /* ]]; then ENV_FILE="$PWD/$ENV_FILE"; fi
  [[ -f "$ENV_FILE" ]] || return 1
  set -a
  # shellcheck disable=SC1090
  source "$ENV_FILE" >/dev/null 2>&1
  set +a
}
