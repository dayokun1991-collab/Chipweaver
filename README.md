# MSXTRACK – an all-in-one chiptune and sound effect maker for MSX

**Chipweaver** (formerly Polychip) is the desktop studio for Windows, macOS and Linux that grew out of it: the same
editor for 12 systems (MSX, MSX-MUSIC, PC Engine, NES, Game Boy, Master
System, Mega Drive, Neo Geo, Sound Blaster, ZX Spectrum 128, Amstrad CPC,
Atari ST).
See [Chipweaver](#chipweaver) below.

MSXTRACK is a music tracker that runs **on the MSX itself**. It is a 16KB ROM
cartridge written in Z80 assembly that turns any MSX into a complete
composing station for the AY-3-8910 / YM2149 PSG: pattern editor, song
arranger, instrument / sound-effect designer, and disk and tape storage.

![Pattern editor](docs/screen_pat.png)

## Runs on every MSX

* **Any MSX1, MSX2, MSX2+ or turbo R** with at least 16KB of RAM (that's every
  model except a couple of 8KB machines like the Casio PV-7 without its
  expansion; on those it says so instead of crashing).
* Uses only BIOS calls for the screen and keyboard and the standard PSG ports,
  so it works with any VDP, any keyboard layout (international, Japanese,
  European) and any slot layout, including expanded slots.
* Works with the original BIOS and with the free **C-BIOS**.
* All PSG writes happen inside the interrupt, so they never clash with the
  BIOS. Register 7 always keeps the MSX-required I/O bits (port A input,
  port B output).
* It starts after every other ROM, so disk drives are set up. When a disk
  drive is present it saves and loads through Disk BASIC, and it chains the
  disk ROM's interrupt hook so the drive motor still switches off.
* RAM is detected at start: 64KB machines hold 31 patterns, 16KB machines
  about 10.

Tested in openMSX on MSX1 (international and Japanese), MSX2, MSX2+ and a
16KB MSX1 (see `test/`).

## Running it

Use `build/msxtrack.rom` like any 16KB cartridge ROM:

* **Emulator:** `openmsx -carta build/msxtrack.rom` (or the cartridge slot in
  blueMSX, fMSX, WebMSX…).
* **Real MSX:** write it to a flash cartridge (MegaFlashROM, Carnivore,
  etc.) as a plain 16KB ROM, or load it with a ROM loader such as ODO/SofaRun.

It starts in the pattern editor with a demo song loaded. Press **RETURN** to
hear it.

## Screens

| Key | Screen |
|-----|--------|
| F1  | Pattern editor |
| F2  | Song: name, speed, rows per pattern, length, loop point, order list |
| F3  | Instrument / sound-effect editor |
| F4  | File: disk save/load/directory, tape save/load, new song, demo |
| F5  | Help (3 pages, built in) |
| ESC | Stop playback (works everywhere) |
| SHIFT+F1/F2/F3 | Mute channel A/B/C · SHIFT+F4 follow on/off · SHIFT+F5 unmute all |

### Pattern editor (F1)

Three channels, up to 64 rows per pattern. Every cell is
`NOTE INSTRUMENT VOLUME EFFECT`, for example `C-4 1F A03`.

| Keys | Action |
|------|--------|
| Arrows | Move (SHIFT+UP/DOWN: 16 rows, SHIFT+LEFT/RIGHT: previous/next song position) |
| HOME / SHIFT+HOME | First / last row |
| `Z S X D C V G B H N J M` | Piano, lower octave |
| `Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P` | Piano, upper octave |
| `1` | Note off (`===`) |
| `0-9 A-F` | Instrument, volume and effect columns |
| DEL / BS / INS | Clear field / delete row / insert row |
| `[` `]` | Octave down/up |
| `,` `.` | Previous/next instrument |
| `<` `>` | Pattern number used at this song position |
| `-` `=` | Edit step (how many rows the cursor moves after input, 0–16) |
| SPACE | Play/stop the current pattern (loops) |
| RETURN | Play/stop the song from this position (SHIFT+RETURN: from this row) |
| CTRL+Z | Undo the last change; press again to redo |
| CTRL+J | Jam mode on/off: piano keys play notes without writing them |
| CTRL+N | Add a new song position after this one with an empty pattern |
| CTRL+B | Add a new position with a copy of this pattern, ready for a variation |
| CTRL+C / CTRL+V | Copy/paste the track (channel) |
| CTRL+A / CTRL+P | Copy/paste the whole pattern |
| CTRL+U / CTRL+D | Transpose the track up/down a semitone |
| CTRL+E | Clear the track |

Piano keys follow the letters printed on the keys, so on an AZERTY keyboard
the layout moves with them.

Every editor has a **hint line** that explains the field under the cursor. In
the effect column it names the effect you are on, for example
`4xy VIBRATO speed x, depth y`. The status line shows whether you are in
**REC** (keys write notes) or **JAM** (keys only play) mode.

### Effects

| Effect | Meaning |
|--------|---------|
| `0xy` | Arpeggio: note, +x, +y semitones |
| `1xx` / `2xx` | Pitch slide up / down |
| `3xx` | Portamento to the new note, speed xx |
| `4xy` | Vibrato, speed x, depth y |
| `5xx` / `6xx` | Hardware envelope period high / low byte |
| `7xy` | Hardware envelope shape y (restarts the envelope) |
| `8xx` | Noise period override (`20`+ = back to the instrument's) |
| `9xx` | Delay the note by xx ticks |
| `Axy` | Volume slide up x or down y per tick |
| `Bxx` | Jump to song position xx |
| `Cxx` | Cut the note after xx ticks |
| `Dxx` | Go to the next position, starting at row xx |
| `Exx` | Detune (signed offset to the tone period) |
| `Fxx` | Speed: ticks per row |

Effects 0–4 and A keep running on the following rows until `000` or a new
note.

**Volume:** a note with an instrument number starts at full volume (F)
unless its volume column sets another value. A cell with only a volume
changes the volume of the note that is playing, so a fade-out at the end of
a song no longer carries over into the loop.

### Instruments and sound effects (F3)

![Instrument editor](docs/screen_ins.png)

15 instruments. Each one is a sequence of up to 16 steps that plays at
`SPEED` ticks per step and can loop from any step. Each step has:

* **V**: volume 0–F
* **ARP**: semitone offset (arpeggios, octave clicks, chords)
* **SWP**: pitch sweep added every tick (kicks, lasers, sirens, jumps)
* **NOI**: noise period 00–1F
* **T / N / E**: tone on, noise on, hardware envelope on

The hardware envelope uses `SHAPE`, plus either a fixed `PERIOD` (mode 0) or a
period that follows the note (modes 1–4; mode 2 matches the note's pitch).
That gives the classic AY "buzz bass" and sync sounds. The envelope starts
(with the instrument's `SHAPE`) on the first step with E: at the note when
step 0 has E, else at the first E step after steps without it, and again
when a chain moves on to an instrument whose step 0 has E.

SPACE plays the instrument as a test sound and the live step is marked with
`>`. Use CTRL+C/CTRL+V to copy instruments and `-` to negate ARP/SWP.

A new song comes with presets you can use straight away or start from:
SQUARE, PLUCK, BASS, ARP MAJ, ARP MIN, KICK, SNARE, HIHAT, BUZZBASS, LASER,
EXPLODE, COIN, JUMP, PAD, SIREN.

**Sound effects:** design them as instruments (sweeps, noise, arpeggios and
loops give lasers, explosions, coins, jumps and alarms). Then lay them out in
a pattern with speed 1 for longer, scripted effects.

### Song (F2)

![Song screen](docs/screen_song.png)

Set the name, speed, rows per pattern, song length and restart position, and
edit the 128-entry order list. In the order list, INS duplicates a position,
DEL removes one, and RETURN jumps to that position in the pattern editor.

### Files (F4)

* **Disk:** S save, L load, D list the `.MTK` songs on the disk. Disk errors
  (no disk, write protected…) are caught and reported, not crashed on.
* **Tape:** W write, R read, through the BIOS cassette routines with a
  checksum.
* **N** new song, **X** reload the demo.
* Your work is protected. Starting a new song or loading one warns you if
  the current song has unsaved changes, and saving over an existing disk
  file asks first.

## Song file format (`.MTK`)

The format is simple so you can use songs in your own programs:

| Size | Content |
|------|---------|
| 6 | `"MSXTRK"` |
| 1 | version (1) |
| 1 | number of patterns N |
| 32 | settings: speed, rows per pattern, length, restart, name[16], groove[9], reserved[3] |
| 128 | order list (pattern numbers) |
| 1536 | 16 instruments × 96 bytes (slot 0 unused) |
| N × 768 | patterns: 64 rows × 3 channels × 4 bytes |

Pattern cell: `note` (0 empty, 1–96 = C-1…B-8, 97 off), `instrument<<4 | volume`,
`flags` (bit7 volume present, bit6 effect present, bits 0–3 effect),
`effect parameter`.

Instrument: `length, loop (FF none), speed, envelope shape, envelope mode,
period lo, period hi, then-play, name[8]`, then 16 steps of
`volume, arp, sweep, noise, flags (1 tone, 2 noise, 4 envelope, 8 fine)`.

Groove: a length 0–8 (0 = none, the speed is used) and up to 8 frame counts
that the rows take turns with. *Then-play* (1–15) chains another instrument:
its steps follow after the last step, for sounds longer than 16 steps. The
*fine* flag makes that step's sweep a fixed pitch offset instead of adding
up. Older songs have zeros there, so they play as before.

**Extensions.** Chipweaver can add more after the patterns, in an
`"MTKX"` trailer of chunks: a 4-letter id, a 4-byte length, the data, and an
`"END "` chunk to finish. The cartridge tracker loads such files (it skips
the trailer); the MTKPLAY replayer plays them.

| Chunk | Content |
|-------|---------|
| `FX2 ` | a second effect column: N × 64 rows × 3 channels × (`effect | 40h`, parameter). It is applied after the cell's note and first effect. |
| `SCCI` | SCC instruments: 16 × 96 bytes, laid out like the PSG ones (slot 0 unused). A step's noise byte is its waveform (0–31); the noise and envelope flags do nothing. |
| `SCCW` | SCC waveforms: 32 × 32 signed bytes. |
| `SCCP` | SCC patterns: N × 64 rows × 5 voices (D–H) × 4 bytes, cells like the PSG ones, one effect column. |
| `SMPL` | sample drums: a count (1–15), then per sample its length in samples (2 bytes) and the 4-bit levels, two a byte, high nibble first. An instrument plays sample *k* when its envelope-shape byte has *k* in the high nibble. |

Tape files are the same bytes followed by a one-byte checksum.

## Chipweaver

Chipweaver is a tracker for Windows, macOS and Linux that works like FL
Studio. `web/` is the Studio itself (HTML and JavaScript) and `desktop/`
makes it a desktop program (see [Desktop version](#desktop-version-desktop)):

* **Playlist:** the song's order list as pattern clips on a timeline.
  * Click a clip to edit its pattern, drag to move, Shift+drag to copy,
    right-click to delete.
  * Click after the end to add the selected pattern, and click the ruler to
    set the loop point.
* **Channel rack:** a step sequencer.
  * Each channel is an instrument on one of the system's voices (the MSX's
    3 PSG voices, the NES's 5, the Neo Geo's 13...), with a default note.
  * Click or drag across steps to paint notes. Channels on the same voice
    share it (one note at a time), which suits drums.
  * Drag an instrument from the browser onto a rack line to give that line
    the instrument in the open pattern: its steps stay and play the new
    sound there, while other patterns keep the old instrument (the rack then
    shows a line for each). Hold Shift when you drop to change it in every
    pattern. Drop it on empty rack space to add a new line.
* **Piano roll:** the notes of one voice as bars.
  * Draw, move, resize and delete notes with the mouse.
  * The other voices show as ghost notes, and a velocity lane sets each
    note's volume.
  * A voice plays one note at a time, so the editor writes the note-offs
    that give notes their length.
  * *Selecting:* Ctrl+drag a box, Shift+click to add or take away a note,
    Ctrl+A for all. Drag a selected note to move the whole selection.
  * *Editing the selection:* ↑↓ transpose (Shift: an octave), ←→ move a step
    (Shift: 4), Ctrl+C / Ctrl+X / Ctrl+V copy, cut and paste where the mouse
    is (also into another voice or pattern), Ctrl+B duplicates it right
    after itself, Delete removes it. Each is one undo step.
  * *Tools bar:* Select all / None, transpose −12 −1 +1 +12 and **Quantize**
    to 1, 2, 4 or 8 steps (Q). With nothing selected they work on every note
    of the voice. Quantize keeps each note's end; if two notes land on one
    step, one is kept and the status line says so.
* **Transport:**
  * Pattern / song mode, with Space to play and stop.
  * A bar:beat:step clock, a BPM display (it sets the song speed), and a
    pattern selector with new and clone.
  * F5 to F9 open the windows, as in FL.
* **Mixer:** volume, panning, mute and solo per voice, with level meters.
  The settings are stored in the browser and used by exports (in stereo).
  Most of these machines are mono, so the song files do not store them.
* **Channel settings** (the instrument editor) come in two styles; switch
  with the **Classic / Knobs** buttons in its title bar (remembered). Knobs
  are for step instruments; wavetable (SCC) and FM instruments, and chips
  without step knobs, always use their own classic editor:
  * *Classic*: number fields, lists and a grid of step values.
  * *Knobs*: turning knobs for steps, loop, speed and the hardware envelope
    (drag up or down, Shift for fine, wheel or arrow keys, double-click to
    reset), a lane of step sliders for volume, pitch (±96 semitones, with
    octave lines), sweep or noise, and LED buttons for tone, noise and
    envelope per step. Drag across the sliders to draw; Shift+drag changes
    one step finely; the wheel and the keys (↑↓, PgUp/PgDn = an octave of
    pitch, ←→ to the next step, Delete to reset) set exact values. Both
    styles edit the same instrument.
* **Sound library** (in the browser): about 50 ready-made sounds – drums,
  basses, leads, keys and pads, arpeggio chords and classic game effects
  (coin, jump, laser, explosion, power-up…). Click one to hear it (the song
  is not changed); **Use** or double-click puts it in the selected
  instrument, as one undo step. **Sounds from a .MTK file…** lists the
  instruments of another song so you can borrow them the same way, without
  loading that song: a borrowed sound brings its sample drum along (into a
  free sample slot) and leaves its "then play" chain out, since that pointed
  at the other song's instruments.
* **More detail for songs and instruments** (stored as described under
  *Song file format*; the cartridge tracker plays all but the second effect
  column):
  * *Groove* (Browser → Song): frames per row taking turns, e.g. `8 4` for
    swing. An Fxx effect switches back to a plain speed.
  * *Second effect column* in the tracker, after the first (the cursor
    moves into it with →): vibrato and a volume slide on the same row, for
    example. Its running effect (0, 1, 2, 3, 4, A) plays next to the first
    column's, and a note delayed with 9xx keeps it. Start a portamento (3xx)
    in the first column: on a note's own row the second column comes after
    the note.
  * *Then play* in the channel settings chains instruments, for sounds
    longer than 16 steps (the chain and its length are shown).
  * *F (fine) flag* per step: the sweep value becomes a fixed offset for
    that step, for pitch changes finer than a semitone.
* **Konami SCC** (Browser → Song → *Konami SCC: voices D–H*): the five
  wavetable voices of the SCC cartridge (Nemesis 2, Space Manbow…) next to
  the three PSG voices: in the tracker (scroll sideways), channel rack,
  piano roll, mixer and playlist. They have their own 15 instruments (the
  *SCC D–H* tab in the instrument list), which pick one of 32 waveforms per
  step; draw a waveform in the channel settings or load a shape. As on the
  chip, voice H plays voice G's waveform. The SCC voices play in the
  Studio, the WAV/MP3, VGM (K051649) and MIDI exports, the .ROM export and
  MTKPLAY (with an SCC cartridge in any slot); the cartridge tracker plays
  only the PSG part.
* **Sample drums** (*Sample drum* in the channel settings): an instrument
  can start a 4-bit sample when it plays a note: a drum from the built-in
  kit (kick, snare, clap, hats, tom, rim, crash, cowbell, a "hey") or any
  sound file, up to 0.4 seconds; 15 sample slots per song. The MSX plays
  them by writing the voice's volume register 128 times a frame, in a
  burst at 10.2 kHz (the rate the samples are made at, so they play in
  tune; the gaps between bursts stretch their length by about a third),
  so a sample replaces that voice's tone while it lasts, and it takes about
  ¾ of the Z80's time: fine for music, too much for most games. Only one
  sample plays at a time: a new one cuts the one playing, and the voice it
  was taken from goes silent (on one row, C wins over B and B over A). The Studio, the .ROM and .VGM exports and the
  MTKPLAY replayer play them; the cartridge tracker does not. On a 50 Hz
  MSX the samples play about 17% lower and slower.
* **Sound effect tester** (**SFX** in the toolbar): 8 pads, each an
  instrument, note and voice. Fire them (click, or keys 1–8) over the
  playing song exactly as a game does with the replayer's `mtk_sfx`: the
  effect takes over its voice until its last step (the last step of its
  chain, for chained instruments), and a looping one plays until **Stop effect**. It shows the `ld a,… : call mtk_sfx` line to copy
  into your game. Sample drums do not play as effects (only their tone
  steps do), as in the replayer. Effects use the PSG instruments and voices
  A–C, so they work with or without an SCC. `test/replayer/sfx_equiv.mjs` checks the web engine's effects
  against the Z80 replayer in openMSX, register by register.
* **Also:** the tracker with the cartridge's keys and effects (RETURN plays
  from the position, SHIFT+RETURN from the cursor row; Tab past the last
  voice leaves the grid), undo/redo, and autosave in the browser.
* **Same sound as on a real MSX.** `web/js/engine.js` is a line-by-line port
  of the cartridge's replay engine. The tests check that it writes exactly
  the same sound-chip registers as the Z80 code, frame by frame (reference
  logs recorded from the tracker in openMSX). `web/js/psg.js` emulates the
  AY-3-8910 sound chip, and playback runs at the real MSX video rates
  (59.92Hz NTSC or 50.16Hz PAL).
* **Same files.** Songs open and save as `.MTK`, byte for byte the
  cartridge's format, so they load on a real MSX and in the game replayer.
* **MP3 and WAV export**, rendered in the browser. You can play the song
  through once or several times, fade out into the loop, and include the
  mixer. An export stops at 15 minutes: a longer song is cut there with a
  fade, and the export says so.
* **MIDI:**
  * *MIDI keyboard:* click **MIDI** in the toolbar (Chrome or Edge). Keys play
    the selected instrument; with REC on they type notes at the tracker's
    cursor, and while the song plays they record onto the row that is
    playing (with a note-off where you let go). Middle C is C-4.
  * *Import:* **Open…** a `.mid` file. Choose a voice and a sound for each
    track (voices D–H are the SCC voices, which play the SCC sound with the
    chosen number); tracks on one voice are merged (highest note wins) and General
    MIDI drums become kick, snare and hi-hat. The tempo sets the speed and
    the patterns are cut into 64-row pieces (repeats are shared).
  * *Export:* Export → *MIDI* writes one track per voice and instrument
    (like the rack's lines, each on its own MIDI channel where there are
    up to 15), with the tempo and the song's speed changes; Cxx and 9xx
    shorten and delay notes, and the file lasts as long as the song.
    Files MSXTRACK wrote import back to the same voices and sounds, SCC
    voices included.
* **VGM export:** the song as the sound chip's register writes (VGM 1.61,
  AY-3-8910 at the MSX clock, plus the K051649 SCC when the song uses
  voices D–H; 50 or 60 Hz) for VGM players and chiptune
  archives, with a GD3 tag (title, system MSX). The song plays once as an
  intro, then loops from its loop point (if a groove does not fit the loop,
  the VGM holds as many passes as it takes to come round again).
  `test/web/vgm_test.mjs` reads the
  files back like a player and checks every frame against the engine.
* **MSX cartridge export (.ROM):** Export → *MSX cartridge* makes a 16KB
  or 32KB cartridge image that plays the song on any MSX (MSX1 and up) or
  in an emulator such as openMSX or WebMSX. It shows the song's name, the
  position and a level bar per voice (D–H too for a song with SCC voices;
  with no SCC cartridge it says that D–H are silent); SPACE stops and
  starts it. Only the
  patterns the playlist plays are stored, so a song can use up to 36
  different patterns. The player is `replayer/songrom/songrom.asm` (built
  into `web/rom/songrom.bin`); the tests play exported cartridges in openMSX
  and check they write exactly the same sound-chip registers as the web
  engine.

Code: `js/core.js` holds the state, audio and undo, and each window is a
module in `js/views/`: `playlist`, `rack`, `pianoroll`, `tracker`,
`instrument`, `mixer` and `browser`.

Run it locally with any static web server, e.g.
`cd web && python3 -m http.server`, then open http://localhost:8000/.
`test/web/run_web_tests.sh` runs the engine comparison and two browser tests
(they need Node's `playwright` package). `ui_smoke.cjs` tests every window;
`ui_knobs.cjs` tests every knob, slider and LED of the Knobs style (and
that the pitch sliders change the sound).
`ui_full.cjs` tests the windows in combination: edits seen across windows,
editing while it plays, undo/redo across windows, the limits (64 patterns,
128 positions, 1-64 steps), keyboard focus, reload, and every export option.
`ui_features.cjs` tests MIDI, the sound library, the piano roll tools and
the sound effect tester; `presets_test.mjs` plays every library sound.
It (`ui_full.cjs`) ends with a seeded run of 400 random actions that checks the song stays
valid and that undo gets back to the start
(`node test/web/ui_full.cjs <url> <seed>` to try another seed).
`systems_test.mjs` checks every system (below) against what the windows need.

### Systems

The Studio is built to make music for more than one machine. The **System**
list in the toolbar picks the one the song is for: the **MSX** or the **PC
Engine**, and the others in the table under "More systems" below. Choosing another system starts a new
song for it; the song and its system are remembered together. Opening a song
file picks its system from the file itself. An autosave from a version with a
system this one doesn't have is left alone (with a message) until you change
or open a song.

Each system lives in `web/js/systems/` and describes its sound chips and
voices, its song files, its export formats and its player (the sound engine
the audio worklet and the exporter drive). The tracker, channel rack, piano
roll, mixer and playlist ask the system instead of assuming the MSX; the MSX's
own tools (the sound effect tester, the sound library, sample drums, SCC
waveforms, the cartridge `.ROM` export) stay with the MSX, and are hidden for
a system without them (`data-feature` in `index.html`). MIDI import makes
MSX songs (on the ZX Spectrum, Amstrad CPC and Atari ST it keeps the AY
system). The contract is
documented in `web/js/systems/index.js` and `web/js/systems/audio.js`.

**PC Engine** (TurboGrafx-16): the HuC6280's six voices, A–F. Every voice
plays wavetable instruments: steps of volume, arpeggio, pitch sweep and a
waveform (32 steps; the chip plays them with 5-bit samples), the same
instrument editor and waveform editor as the MSX's SCC voices, and the same
effects (8xx picks the waveform; 5xx–7xx, the MSX's hardware envelope, do
nothing). Voices E and F can also play noise: the N flag on a step, with the
step's wave number as the noise pitch. A new song starts with 12 wavetable
sounds and three drums (kick, snare, hi-hat). Songs are `.PTK` files (an
`.MTK` file with `PCETRK` at the start); the exports are MP3, WAV and VGM
(HuC6280, VGM 1.61; it keeps the mixer's volume and panning, as the chip
has both per voice). A `.PTK` cannot hold what only the MSX has (a second
effect column, voices G and H, sample drums, the AY's envelope flag): a file
that has it anyway opens without it. The engine is the MSX one with every voice on the
wavetable instruments (`web/js/systems/pce/`), so the notes have the same
pitches: both machines run their sound chips at 3.58 MHz. `web/songs/demo.ptk`
is made by `tools/make_pce_demo.mjs`. Not yet: the chip's sample (DDA) mode,
its LFO, and a player for real PC Engine programs.

**More systems** (`web/js/systems/common/` and a file per system): the same
engine plays every one of them, and a small driver per system turns what each
voice plays (pitch, volume, tone or noise, the step's 0–31 byte) into the
chips' register writes. Those writes feed both the sound chip emulations
(`web/js/systems/chips/`) and the VGM export (VGM 1.61), so a VGM player
plays what you hear. Each system has a demo song (`web/songs/demo.*`, made
by `tools/make_demos.mjs`) and starting instruments; the step byte row of an
instrument is named after what it does on the chip (DTY, NOI, SND, WAV).

**Example songs.** Besides its demo, every system has two example songs of
its own (the browser's *Example songs*; hover over one to see what it
shows), each written to use what that system's chips do:

| System | Songs | What they show |
|---|---|---|
| MSX | SCC Cavern, Buzz Parade | SCC waveforms, envelope buzz bass, sample drums; the PSG alone, with envelope, arpeggio, vibrato and portamento effects |
| MSX-MUSIC | Velvet Lounge, Turbo Circuit | the YM2413's built-in instruments; one FM sound of your own with the built-in ones |
| PC Engine | Hyper Nebula, Paper Lanterns | a lead that changes waveform as it plays, noise drums; a koto-like pluck, wind noise |
| NES | Fortress Dash, Meadow Hop | duty-cycle movement, triangle bass, metallic noise, DPCM drums; 0xy arpeggios, DPCM cowbell |
| Game Boy | Link Cable Funk, Rainy Route | the wave voice as slap bass, bends, short-mode noise; a drawn-wave pad, noise rain |
| Master System | Sky Arena, Coastline | bass from periodic noise following its note; white and periodic noise drums |
| Mega Drive | Neon Highway, Iron Citadel | 4-operator FM slap bass, brass, e-piano, DAC drums; FM guitar power chords, an orchestra hit |
| Neo Geo | Steel Tempest, Moonlit Dojo | six ADPCM-A drum voices at once, an ADPCM-B orchestra hit pitched to the chords, FM slap bass and brass; a choir sample playing the melody on ADPCM-B, taiko, FM koto, an SSG envelope pad |
| Sound Blaster | Dungeon Crawl, Midnight Office | the OPL3's extra waveforms; vibraphone, sax and e-piano sounds with a swing groove |
| ZX Spectrum 128 | Speccy Sprint, Lighthouse | one-voice chord arpeggios, buzz bass; the envelope as a triangle pad |
| Amstrad CPC | Arcade Sunset, Gold Rush | the second effect column, envelope shapes per bar; portamento, chained instruments |
| Atari ST | Demoscene Rise, Chrome Scroller | digidrums, a buzz bass changing shape on every beat; a sync-buzzer lead |

They are made by `tools/make_songs.mjs` (with `tools/songlib.mjs`, which
writes patterns as rows of text), and open like any song: change them, save
them as your own.

| System | Voices | Song file | What the step byte is |
|---|---|---|---|
| MSX-MUSIC | A–C PSG, D–L YM2413 (OPLL) FM | `.FMK` | PSG: noise period; FM: the FM sound |
| NES | A, B pulse, C triangle, D noise, E DPCM | `.NTK` | duty 0–3; noise 0–15 (+16 short) |
| Game Boy | A, B pulse, C wave, D noise | `.GTK` | duty; waveform (C); noise 0–15 (+16 short) |
| Master System / Game Gear | A–C square, D noise | `.STK` | D's noise kind 0–7 |
| Mega Drive / Genesis | A–F YM2612 FM, G–I square, J noise | `.MDK` | FM sound; J's noise kind |
| Neo Geo | A–C SSG, D–G YM2610 FM, H–M ADPCM-A, N ADPCM-B | `.NGK` | SSG: noise period; FM: the FM sound |
| Sound Blaster (PC) | A–I YMF262 (OPL3) FM | `.SBK` | the FM sound |
| ZX Spectrum 128, Amstrad CPC, Atari ST | A–C AY-3-8910 / YM2149 | `.ZTK`, `.CTK`, `.ATK` | noise period |

* The **AY machines** play MSX songs as they are (an `.MTK` file without SCC
  voices, opened while one of them is the system, stays in it: envelope,
  sample drums and all; otherwise it opens as an MSX song) with the chip at the machine's clock
  (1.77, 1 and 2 MHz) and frame rate; the periods are scaled so the notes
  keep their pitch.
* **NES**: voice E plays the song's sample drums as 1-bit DPCM (the sample
  for an instrument, at a rate that follows the note); the VGM file holds
  them in its DPCM memory.
* **Game Boy**: voice C has its own instruments (W1–WF) that pick one of the
  song's 32 waveforms, drawn in the waveform editor (16 levels). On the Game
  Boy a new volume needs its voice started again, and that starts the noise
  over: a noise drum that fades step by step repeats the same burst each
  frame (a buzz). Short noise drums, or a few volume steps, sound cleaner.
* **Master System**: with the noise "following voice C" (D's noise kind 3 or
  7), C's period is the noise's pitch, so voice C is silent meanwhile.
* **Neo Geo**: the YM2610's SSG plays like the MSX PSG (envelope and all,
  at the chip's 2 MHz), its FM part like the Mega Drive's (four voices).
  The SSG and the sample voices share the first instrument bank: an
  instrument with a sample is a sample instrument, played on H–N. The song's
  samples are encoded as the chip's ADPCM when it plays or exports: ADPCM-A
  (H–M) plays a sample at a fixed 18.5 kHz, each voice with its own level
  and panning, so six drums can ring at once; ADPCM-B (N) plays it at the
  note's pitch (C-5 is its own speed), so arpeggios, slides and vibrato
  work on it. The VGM file holds both sample memories. Two pitched sounds
  are in the built-in kit for it (ORCH HIT, CHOIR). The samples are the
  song's (4-bit, 10.2 kHz), so they are lo-fi next to a real Neo Geo game's.
* **FM** (MSX-MUSIC, Mega Drive, Neo Geo, Sound Blaster): an FM instrument's steps pick
  one of the song's 32 FM sounds (the SND row), edited under the steps:
  algorithm, feedback and each operator's multiple, level, envelope rates,
  sustain level, waveform (OPL3: 8), tremolo, vibrato and key scaling, in the
  chip's own ranges (2 operators on the OPLL and OPL3, 4 on the YM2612).
  The volume column and the volume steps make the carriers softer; a new
  note keys the voice off and on again. On the OPLL a sound can be one of
  its 15 built-in ones; the others share the chip's one sound of its own (the
  last one played). Mega Drive voice F plays sample drums through the DAC.
  The FM emulation (`chips/fm.js`) follows the chips' envelopes, waveforms
  and algorithms closely but is not exact; the VGM files play on exact
  emulations. Not yet: the OPLL's rhythm mode, OPL3 four-operator voices,
  the YM2612's LFO and SSG-EG.

### Desktop version (`desktop/`)

The Studio also runs as a desktop program for Windows, macOS and Linux:
the same page in an [Electron](https://www.electronjs.org/) window, with

* native **Open**, **Save**, **Save As** and **Export** dialogs; Save
  (Ctrl+S) writes back into the song's own file (a name that doesn't end
  in `.mtk` gets it), and the window title shows the file with a • while
  it has unsaved changes. The program asks before replacing an existing
  file, and before Save replaces a file another program changed meanwhile
  (by its contents, not only its time). A save writes a new file beside
  the old one and then puts it in its place, keeping its permissions,
  ACLs and extended attributes, so a crash leaves the old file as it was
  (and a temporary file a crash left behind is removed after an hour);
  another program saving the file meanwhile is not overwritten; symlinks
  keep pointing at it, and read-only files are not replaced. A file with
  hard links, in a folder you can't write to, or on a disk with no room
  for a second copy is written in place (its old contents put back if
  that fails). Devices and pipes named like a song are refused, and a
  disk that does not answer for 30 seconds gives an error rather than a
  window that waits for ever.
* a **File / Edit / View / Help** menu; Edit works on text fields and on
  the tracker's and piano roll's notes, and a right-click in a text field
  shows Cut / Copy / Paste. Help → About shows the versions and opens the
  third-party licenses (`desktop/licenses`).
* "Save the changes?" when you close the window or open another song with
  unsaved changes; **Don't Save** really throws them away, including the
  autosave
* song files of every system (`.mtk`, `.ptk`, `.fmk`, `.ntk`, `.gtk`, `.stk`,
  `.mdk`, `.ngk`, `.sbk`, `.ztk`, `.ctk`, `.atk`), MIDI and `.rmi` files opening in it from the file manager
  (once an installer or the AppImage has registered them; not a Steam
  install on Windows or Linux), from
  the command line (paths or `file://` URIs) or by dropping them on the
  window. There is one window: a second launch hands its file to the
  running one (after any question or Save dialog that is up).
* after a restart, the song file you had open; if it changed on disk while
  the program was closed, it opens as it is now (with unsaved changes kept,
  Save then asks before replacing the newer file)
* sound, MIDI keyboards and the autosave as in Chrome. If the page crashes,
  a message offers to reload it (the autosave is a moment old). When the
  system ends the program (logging out, SIGTERM, SIGHUP, SIGINT, SIGQUIT or SIGUSR2), it
  lets a save under way finish, keeps the song in the autosave without
  asking, and the next start brings it back with its changes; a hung page
  does not keep it running.
* the note keys and `[ ] , . - =` and the SFX pads 1–8 by their place on
  the keyboard, on any layout (AZERTY, Russian…)
* zoom with Ctrl and + / − / 0 on any keyboard layout, or the keypad; the
  window's size and place are kept between runs
* closing while a song is being saved closes once the save is done;
  closing the Export dialog (or the window) stops an export being made

The page reaches the computer only through `desktop/preload.cjs`: it can
read and write only files you picked in a dialog, dropped or opened from
outside. It loads only its own files (Content-Security-Policy), cannot
leave its own address, and gets only the MIDI and clipboard-write
permissions. A web link it opens goes to the browser only right after a
click (or Enter or Space), one per click, and not to this computer, its
local network (`localhost`, `router`, `*.local`, `*.lan`, private
addresses…) or an address with a password. A copy of the program renamed
`electron` is still treated as packaged. Packaged builds have the Electron fuses set (no
`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` or `--inspect`, the app only from its
`app.asar`) and refuse the debugging switches (`--remote-debugging-port`,
`--js-flags` and the like, also spelled with one dash). Electron checks the
`app.asar` integrity only on Windows and macOS, not on Linux. There is no spell checker,
so the program makes no network requests of its own.

```sh
cd desktop
npm install                 # Electron and electron-builder (development only)
npm start                   # run it from the repository (uses ../web)
npm run dist                # installers in desktop/dist: NSIS (Windows), DMG (macOS), AppImage (Linux)
npm run dist:dir            # just the unpacked program, e.g. for a Steam depot
npm run check:release       # checks dist/linux-unpacked (fuses, switches, it starts) and the AppImage (file for file)
npm run dist:test           # a test build in desktop/dist-test that Playwright can drive
xvfb-run -a npm test        # drives the app with Playwright (needs the "playwright" package);
                            # MSXDESK_EXE=dist-test/linux-unpacked/msxtrack-studio for the test build
```

On Linux, the AppImage's menu entry (`msxtrack-studio.desktop`) lists the
song types of every system (`application/x-msxtrack`, `application/x-msxtrack-pce`
and so on) and MIDI files, and runs with Chromium's sandbox. Linux names a
file's type by its own list, which does not know the song types: install
`msxtrack-studio.xml`, which comes with the program, once with
`xdg-mime install --novendor msxtrack-studio.xml` so that a file manager
opens `.ptk`, `.ntk`, … files in it. The AppImage
falls back to `--no-sandbox` only when the system has no unprivileged
user namespaces. The unpacked program (a Steam depot, a zip) should be
started with `msxtrack-studio.sh` next to it, which does the same check: a
Steam depot cannot ship the SUID-root `chrome-sandbox` that Chromium needs
otherwise. Run as root, the script starts it with `--no-sandbox` (Chromium
refuses to start its sandbox as root); the AppImage then needs
`--no-sandbox` given by hand (its start-up script is generated by
electron-builder). Links and folders are opened with `xdg-open` and the
system's own environment, not the AppImage's libraries or Electron's
variables. Ended in extract-and-run mode, the AppImage leaves no extracted
copy in the temporary folder.

### Steam

`npm run dist:steam` builds the unpacked program for this system and puts it
in `desktop/steam/out` with the SteamPipe script (`desktop/steam/make-steam.cjs`):
`content/<system>` is a depot's files, `scripts/app_build.vdf` uploads them
(`steamcmd +login <account> +run_app_build "$PWD/scripts/app_build.vdf" +quit`,
from that folder) and `LAUNCH.txt` lists what to set in Steamworks: the
depots' systems, the launch options (`Chipweaver.exe` on Windows,
`msxtrack-studio.sh` on Linux, `Chipweaver.app` on macOS, which needs
macOS 13 or later), and setting the build live. The ids come from
`STEAM_APP_ID` and `STEAM_DEPOT_WINDOWS` / `_LINUX` / `_MACOS`; they are never
guessed (a missing one leaves a placeholder that steamcmd refuses, a wrong
one is an error). The script checks each program: its files, that what must
run can, links that stay inside it (followed to the end), no installers,
packages or debug files, and on macOS that every program is for both Intel
and Apple silicon. A build that fails a check keeps `content/` to look at
but gets no `app_build.vdf`, and `LAUNCH.txt` says it is not ready. On a Mac, `dist:steam` makes a program for that Mac's processor only,
without a signature: use the workflow for the Steam build.

The **Steam build** workflow (`.github/workflows/steam.yml`, run by hand or
by a `v*` tag that matches the version in `desktop/package.json`) builds all
three systems on their own runners (macOS: one program for Intel and Apple
silicon), checks each one (fuses, switches, it starts; on Linux also through
`msxtrack-studio.sh`, also with a Wayland display that is gone), and gives
the whole folder as the `steam` artifact. A tag needs all three systems and
the four Steam id secrets; a run by hand packs the ones that built. Its
optional secrets sign the macOS app (and notarize it) and the Windows one;
without them the macOS app has an ad-hoc signature only.

Started by Steam on Linux, web links open through the desktop portal (so the
browser is not counted as part of the program, which would keep it "running"
in Steam) and folders (About > Licenses) through the file manager's D-Bus
service, or else `xdg-open`, without Steam's overlay and runtime libraries.
A link is not opened a second time when the portal is just slow.
`msxtrack-studio.sh` falls back to `--no-sandbox` also when a SUID-root
`chrome-sandbox` cannot work (a `nosuid` drive, no-new-privileges; it says
which), and to X
when a Wayland session's display can't be reached. The program uses no
Steamworks API, so it needs no `steam_appid.txt` and runs without Steam too.
A Steam install runs no installer, so on Windows and Linux it does not
register song or MIDI files with the system (songs are opened from
the program or dragged onto it); macOS registers them from the app. The app
icon is `desktop/build/icon.png` (from `icon.svg`; `window-icon.png` is the
Linux window's); Steam's own store and library art is uploaded in Steamworks.

Build each system's installer on that system (or in CI). A macOS build
for other people needs signing and notarizing with an Apple developer
account, and a Windows one should be signed to avoid SmartScreen warnings.
The project has no license of its own yet: that choice is the author's.

## Using songs in games: the MTKPLAY replayer

`replayer/mtkplay.asm` is a standalone replayer you can include in your own
MSX program to play `.MTK` songs and fire sound effects. It is generated from
the tracker's own engine, so songs sound exactly as they do in the editor:
the test suite checks that the replayer and the tracker write identical PSG
registers frame by frame.

* About 3.5KB of code and tables, plus about 720 bytes of RAM (`MTK_RAMSIZE`)
  anywhere outside page 2.
* It plays the song extensions too: groove, chained instruments, fine
  pitch and the second effect column (`test/replayer/ext_equiv.mjs` checks
  them against the web engine in openMSX), and sample drums
  (`smp_equiv.mjs` checks every sample write and its timing).
* Konami SCC voices: `mtk_init` finds an SCC cartridge in any slot (also
  in a slot expander) and plays voices D–H on it; `scc_equiv.mjs` checks
  the SCC's registers and waveforms against the web engine every frame,
  on an MSX1 and on an MSX2 with the SCC behind a slot expander. Without
  an SCC the PSG part plays as usual.
* While a sample drum plays, `mtk_frame` spends about 45,000 T-states
  (¾ of a frame) writing it: call it from the interrupt with time to spare,
  or leave samples out of game music.
* Songs can stay in ROM; the replayer only reads them.
* One sound-effect voice on top of the music. Any instrument can be a sound
  effect. It takes over one channel and hands it back to the music when it
  ends.
* Every label starts with `mtk_`, so it won't clash with your own names.

```z80
MTK_RAM equ 0E000h              ; MTK_RAMSIZE bytes of RAM for the replayer
        include "mtkplay.asm"

        ld hl,song              ; a .MTK file saved by MSXTRACK
        call mtk_init           ; Z = valid song
        xor a
        call mtk_start          ; play from position 0 (loops)
        ; ...and from your H.TIMI interrupt hook, once per frame:
        call mtk_frame

        ld a,10                 ; instrument 10 (LASER)
        ld b,61                 ; note C-6 (1 = C-1, 49 = C-5)
        ld c,2                  ; on channel C
        call mtk_sfx

song:   incbin "mysong.mtk"
```

| Call | Input | Does |
|------|-------|------|
| `mtk_init` | HL = .MTK file | Checks and prepares the song (Z = ok). Music stopped. |
| `mtk_start` | A = position | Plays the song from that position; loops at the end |
| `mtk_stop` | – | Stops the music (sound effects continue) |
| `mtk_frame` | – | Call once per frame from the interrupt: plays and writes the PSG |
| `mtk_sfx` | A = instrument, B = note, C = channel | Plays a sound effect over the music on that channel |
| `mtk_sfx_stop` | – | Ends the sound effect |
| `mtk_sfx_bank` | HL = .MTK file | Takes sound-effect instruments from another file (e.g. an "SFX only" song); a chained effect plays the chain in that file |

A non-looping instrument ends after its last step. A looping one (e.g.
SIREN) plays until `mtk_sfx_stop`. You can read `mtk_PL_PLAYING`,
`mtk_PL_ORDPOS`, `mtk_PL_ROW` and `mtk_SFX_ON` to sync game events to the
music. Full notes are in the header of `mtkplay.asm`.

**Example:** `replayer/example/example.asm` builds `build/example.rom`. It's a
cartridge that plays the demo song: SPACE turns the music on and off, keys
1–7 fire sound effects (kick, snare, laser, explosion, coin, jump, siren) and
0 stops a looping effect.

**Workflow for a game:** compose the music in MSXTRACK and save it to disk
as `.MTK`. Put your sound effects in instruments, in the same song or in a
separate song used as an SFX bank. Then `incbin` the file(s) into your
program.

## Timing note

Playback advances one tick per video interrupt, so a song runs at 60 ticks/s
on Japanese/American (60Hz) machines and 50 ticks/s on European (50Hz) ones.
This is the same as nearly all MSX games.

## Building

Needs `pasmo` and `python3`:

```sh
./build.sh          # -> build/msxtrack.rom, replayer/mtkplay.asm, build/example.rom
test/run_tests.sh   # optional: automated tests in openMSX + C-BIOS
```

| File | Contents |
|------|----------|
| `src/main.asm` | Cartridge header, start-up, RAM detection, main loop, keyboard |
| `src/player_core.asm` | Replay engine, shared by the tracker and the game replayer |
| `src/player.asm` | Tracker side of the engine (interrupt hook, preview) |
| `src/edpat.asm` / `edsong.asm` / `edins.asm` | The three editors |
| `src/file.asm` | Disk (BDOS) and tape storage |
| `src/ui.asm`, `help.asm` | Text screen helpers and built-in help |
| `src/song.asm` | New song, preset instruments, demo song |
| `tools/gen_tables.py` | Note frequency, volume and vibrato tables |
| `tools/gen_song.py` | Preset instruments and demo song data |
| `tools/gen_replayer.py` | Builds `replayer/mtkplay.asm` from the engine core (+ `tools/replayer_*.asm`) |
| `replayer/` | Standalone game replayer and example cartridge (`example/demo.mtk` is the demo song) |
| `web/` | Chipweaver's Studio, which the desktop program shows (engine port, sound chip emulation, playlist, channel rack, piano roll, mixer, MP3/WAV/.ROM/VGM export) |
| `desktop/` | Chipweaver for Windows, macOS and Linux (Electron), and its Steam build |
| `backup/site/` | The old project website, kept for reference (no longer deployed) |
| `test/` | openMSX tests for the tracker and the replayer (including an emulated disk BDOS); `test/web/` tests the Studio |
