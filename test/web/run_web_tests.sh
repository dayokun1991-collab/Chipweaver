#!/bin/sh
# Tests for MSXTRACK Web:
#  1. the JavaScript engine writes exactly the same PSG registers as the
#     Z80 tracker (reference logs recorded in openMSX)
#  2. the app in headless Chromium (needs Node's "playwright" package)
set -e
cd "$(dirname "$0")/../.."
status=0
for s in demo:web/songs/demo.mtk neon_run:songs/neon_run.mtk pixel_sunrise:songs/pixel_sunrise.mtk; do
  node test/web/engine_equiv.mjs "${s#*:}" "test/web/ref/${s%%:*}.log.gz" || status=1
done
out=$(node test/web/vgm_test.mjs web/songs/demo.mtk songs/neon_run.mtk songs/pixel_sunrise.mtk) || status=1
echo "$out" | grep -E "^FAIL|RESULT" | sed 's/^/VGM: /'
out=$(node test/web/midi_test.mjs) || status=1
echo "$out" | grep -E "^FAIL|RESULT" | sed 's/^/MIDI: /'
out=$(node test/web/presets_test.mjs) || status=1
echo "$out" | grep -E "^FAIL|RESULT" | sed 's/^/Sound library: /'
out=$(node test/web/systems_test.mjs) || status=1
echo "$out" | grep -E "^FAIL|RESULT" | sed 's/^/Systems: /'
out=$(node test/web/systems_core_test.mjs) || status=1
echo "$out" | grep -E "^FAIL|RESULT" | sed 's/^/Systems (core): /'
out=$(node test/web/chips_test.mjs) || status=1
echo "$out" | grep -E "^FAIL|RESULT" | sed 's/^/Sound chips: /'
if node -e "require('playwright')" 2>/dev/null; then
  PORT=8765
  (cd web && python3 -m http.server $PORT >/dev/null 2>&1) &
  SERVER=$!
  sleep 1
  OUT=$(mktemp -d)
  node test/web/ui_smoke.cjs "http://localhost:$PORT/" "$OUT" || status=1
  node test/web/ui_knobs.cjs "http://localhost:$PORT/" || status=1
  node test/web/ui_features.cjs "http://localhost:$PORT/" "$OUT" || status=1
  node test/web/ui_scc.cjs "http://localhost:$PORT/" || status=1
  node test/web/ui_full.cjs "http://localhost:$PORT/" || status=1
  node test/web/ui_qa.cjs "http://localhost:$PORT/" || status=1
  node test/web/ui_pce.cjs "http://localhost:$PORT/" || status=1
  node test/web/ui_systems.cjs "http://localhost:$PORT/" || status=1
  kill $SERVER 2>/dev/null || true
  rm -rf "$OUT"
else
  echo "(playwright not installed: skipping the browser test)"
fi
[ $status -eq 0 ] && echo "WEB TESTS PASSED" || echo "WEB TESTS FAILED"
exit $status
