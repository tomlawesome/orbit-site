#!/bin/sh
# The Node tests of the site's own code, in the order the lint job runs them
# (the import's own tests are not here: they test tools/, not the site).
#
#   sh tools/ci/node-tests.sh
#
# Three run at a time (NODE_TESTS_JOBS changes it; 1 is one after another), so
# no test here may use a fixed port or a file another one writes. A line is
# printed as each ends, then every test's own output, in the list's order. All
# of them run even when one fails; the failed ones are named last, and the
# script exits 1.
#
# With COVERAGE_DIR set, Node records which lines of the site ran in them, to
# $COVERAGE_DIR/node (V8's own coverage; tools/ci/coverage.mjs reads it) (#14).
set -eu
cd "$(dirname "$0")/../.."

if [ -n "${COVERAGE_DIR-}" ]; then
  case $COVERAGE_DIR in /*) ;; *) COVERAGE_DIR=$PWD/$COVERAGE_DIR ;; esac
  NODE_V8_COVERAGE=$COVERAGE_DIR/node
  export NODE_V8_COVERAGE
fi

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
export logs
# shellcheck disable=SC2016 # $1 and $logs are read by the sh that xargs starts
run='if node "tools/ci/$1-test.mjs" > "$logs/$1" 2>&1; then echo "ok   $1"; else : > "$logs/$1.failed"; echo "FAIL $1"; fi'

for t in fetch-once dates sanitise-html comment-rules home-props goodbye-markup descent-homes flight-pace \
  gpu-gate hurry descent-stall dawn-destroyed-light dawn-let-go retire-after-destroy destroyed-world released-world \
  rich-remount sharp-strip-remount fit-skip fit-memory quiet-verdict quiet-after-compile ready-ways ready-ways-worker ways door-context-restore door-context-compile door-hold-hidden door-readme-exports door-wordmark release-tag open-alpha door-shimmer \
  door-probe-chores door-world door-banded-upload door-sky door-rem star-cloud door-live-teardown fetch-once-limit flight-waits flight-ready pin stale-prove door-live-release door-live-lost door-lows-glows door-lows-strip door-lows-probe-stored door-lows-compile-hidden door-lows-banded-fail upload-lost-and-offscreen draw-first-need draw-wire draw-pace chores-line chores-yield chores-docs-ready chores-frame chores-starts map-sizes draw-hello draw-rule draw-fallback draw-worker sun-worker draw-context-once decode-route decode-wire local-server \
  site-world aniso-once site-home-date site-home site-tilt site-lock site-places site-pads site-pads-sources world-page world-wire world-ring world-hello world-rule world-fallback world-worker world-galaxy world-context-once world-govern flight-late-status flight-late flight-late-ring world-finish measure-skip docs-shape docs-pictures docs-sky-portrait docs-mini-hover docs-chart-sources site-data sw i18n \
  translate-hash translate-plan translate-request translate-check translate-flow translate-fixture translate-shape translate-lint release-readiness renovate-author generated-marks; do
  echo "$t"
done > "$logs/.list"
xargs -P "${NODE_TESTS_JOBS:-3}" -n 1 sh -c "$run" sh < "$logs/.list"

failed=
while read -r t; do
  echo "== $t"
  cat "$logs/$t"
  if [ -e "$logs/$t.failed" ]; then failed="$failed $t"; fi
done < "$logs/.list"
if [ -n "$failed" ]; then
  echo "failed:$failed"
  exit 1
fi
