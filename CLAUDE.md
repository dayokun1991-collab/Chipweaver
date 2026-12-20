# Chipweaver – notes for Claude sessions

Chipweaver (formerly Polychip) is a chiptune tracker for **Windows, macOS
and Linux**: an Electron program (`desktop/`) showing the Studio in `web/`
(HTML/JS). The focus is the desktop versions; there is no website any more
(the old one is in `backup/site/`). The repository also holds MSXTRACK, the
original Z80 tracker cartridge for the MSX (`src/`, `replayer/`).

## Layout
- `web/js/systems/` – the 12 systems (msx, msxmusic, pce, nes, gb, sms,
  genesis, neogeo, soundblaster, zx, cpc, atarist); `systems/chips/` – chip
  emulations; `systems/common/` – shared song/driver code.
- `web/js/views/` – tracker, piano roll, channel rack, mixer, playlist,
  instrument editor, browser. `web/js/core.js` – shared state.
- `desktop/main.cjs` – Electron main process; `desktop/test.cjs` – its tests.
- `desktop/steam/make-steam.cjs` – packs the Steam build.
- `tools/make_demos.mjs`, `tools/make_songs.mjs` – regenerate `web/songs/`.
  After `make_demos`, run `git checkout web/songs/demo.fmk` (it differs by a
  byte from the generator).

## Builds
- **Windows / macOS / Linux:** GitHub Actions "Steam build"
  (`.github/workflows/steam.yml`), run by hand (Actions > Steam build > Run
  workflow) or by pushing a tag `vX.Y.Z` matching `desktop/package.json`.
  Its "steam" artifact holds `content/{windows,linux,macos}`.
- **Linux locally:** `cd desktop && npm ci && npx electron-builder --linux dir`.

## Tests
- CI "Build and test" (`test.yml`): jobs test, web and desktop.
- Locally: `test/web/run_web_tests.sh` (Node suites, then headless-Chromium UI
  tests); `cd desktop && xvfb-run -a npm test`.
- Wider checks: `node test/web/ui_export_all.cjs http://localhost:PORT/` and
  `node test/web/ui_monkey_systems.cjs http://localhost:PORT/ SEED 150`
  (serve `web/` with `python3 -m http.server PORT`).

## Conventions
- Work goes straight to `main`.
- Song files and file types keep their old names (.mtk, .ptk, ...), and so
  do the app id `com.msxtrack.studio` and the `msxtrack-studio` Linux files.
- The desktop app keeps using an existing `Polychip` or `MSXTRACK Studio`
  settings folder (`desktop/main.cjs`).
- Sample drums are 4-bit levels at `SMP_RATE` (≈10.2 kHz, the MSX
  replayer's burst rate, `web/js/samples.js`).
- `bug_songs/` is local scratch from test rounds: never commit it.
