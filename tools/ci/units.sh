#!/usr/bin/env bash
set -euo pipefail
(( $# > 0 )) || { echo "No test files selected" >&2; exit 1; }
log="$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/forma-unit.XXXXXXXX")"
vite_pid=
cleanup() {
  if [[ -n "$vite_pid" ]]; then kill "$vite_pid" 2>/dev/null || true; fi
  rm -f "$log"
}
trap cleanup EXIT
if grep -Eq 'FORMA_(GPU_TEST|PREVIEW_TEST|FIELD_TOUCH_TEST|URL)' "$@"; then
  export FORMA_GPU_TEST=1 FORMA_PREVIEW_TEST=1 FORMA_FIELD_TOUCH_TEST=1
  export FORMA_URL=http://127.0.0.1:5527
  CHROME_PATH="${CHROME_PATH:-$(command -v google-chrome || printf '%s' '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')}"
  export CHROME_PATH
  "$CHROME_PATH" --version
  node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5527 --strictPort &
  vite_pid=$!
  curl -fs --retry-connrefused --retry 10 --retry-delay 1 --max-time 5 "$FORMA_URL/@vite/client" -o /dev/null
  kill -0 "$vite_pid"
fi
# Keep TAP bursts off the runner pipe, and make skipped selected cases fatal.
node --import tsx --test "$@" >"$log" 2>&1 || {
  grep -A 40 -E '^(not ok |✖)' "$log" || true
  tail -n 100 "$log"
  exit 1
}
case " $* " in
  *" tests/a5-previews.test.ts "*) grep -E '^(#|ℹ) GPU renderer:' "$log" ;;
esac
tail -n 12 "$log"
grep -Eq '^(#|ℹ) skipped 0$' "$log"
