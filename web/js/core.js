// Shared state, audio, undo and storage for all the windows of Chipweaver.
import { clamp, MAXPAT, SCCINS, I_SHAPE, I_LEN } from './mtk.js';
import { sccDefaults } from './sccdefaults.js';
import { DEFAULT_SYSTEM, systemById, SYSTEMS, systemOfFile, SONG_EXTS } from './systems/index.js';

export { SYSTEMS, systemById, systemOfFile, SONG_EXTS };
// a song file's name, as "song.mtk" ends ("mtk|…", for a RegExp)
export const songExtRe = () => SONG_EXTS.join('|');
export const feature = (f) => !!app.system.features?.[f];

export const $ = (id) => document.getElementById(id);
export const hex = (v, n = 2) => v.toString(16).toUpperCase().padStart(n, '0');
// text for innerHTML and attributes: names come from song and MIDI files
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const STORE_KEY = 'msxtrack-web-song';
const UI_KEY = 'msxtrack-web-ui';

// piano keys by physical position (works with any keyboard layout)
export const PIANO = {
  KeyZ: 0, KeyS: 1, KeyX: 2, KeyD: 3, KeyC: 4, KeyV: 5, KeyG: 6, KeyB: 7, KeyH: 8, KeyN: 9, KeyJ: 10, KeyM: 11,
  KeyQ: 12, Digit2: 13, KeyW: 14, Digit3: 15, KeyE: 16, KeyR: 17, Digit5: 18, KeyT: 19, Digit6: 20,
  KeyY: 21, Digit7: 22, KeyU: 23, KeyI: 24, Digit9: 25, KeyO: 26, Digit0: 27, KeyP: 28,
};

// the letter of a shortcut key (Ctrl+C, Ctrl+Z…) on any keyboard layout: on
// a Russian or Greek one the key gives no Latin letter, so its place does
// the punctuation shortcuts ([ ] , . - =) by the key's place, as the piano
// keys are (on an AZERTY keyboard the M key types ",", the 6 key "-")
const PUNCT = { BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Minus: '-', Equal: '=', NumpadSubtract: '-', NumpadAdd: '+' };
const PUNCT_CHARS = new Set(Object.values(PUNCT));
export function punctOf(e) {
  if (Object.hasOwn(PUNCT, e.code || '')) return PUNCT[e.code];
  return PUNCT_CHARS.has(e.key) && !e.code ? e.key : null;     // (a key event with no place: its character)
}

export function keyOf(e) {
  const k = e.key || '';
  if (/^[a-z]$/i.test(k)) return k.toLowerCase();
  const m = /^Key([A-Z])$/.exec(e.code || '');
  return m && k.length === 1 && !/[\x20-\x7e]/.test(k) ? m[1].toLowerCase() : k;
}

export const app = {
  starting: true,              // until the song from last time is loaded
  keepAutosave: false,         // the autosave is of a system this version doesn't have: not replaced
  system: DEFAULT_SYSTEM,      // the system the song is for (systems/index.js)
  song: DEFAULT_SYSTEM.newSong(),
  pat: 0,                      // the pattern being edited
  ord: 0,                      // the selected song position (playlist)
  row: 0, ch: 0, col: 0,       // tracker cursor
  mode: 'pat',                 // transport: 'pat' loops the pattern, 'song' plays the playlist
  view: 'rack',                // editor window: rack | roll | tracker
  rollVoice: 0,
  octave: 4, ins: 1, step: 1, rec: true, follow: true, hz: 60,
  playing: 0, playOrd: -1, playRow: -1, playPat: -1,
  mute: new Array(DEFAULT_SYSTEM.maxVoices).fill(false),
  mixer: { gain: new Array(DEFAULT_SYSTEM.maxVoices).fill(1), pan: new Array(DEFAULT_SYSTEM.maxVoices).fill(0) },
  scc: false,                  // the Konami SCC voices D-H are shown
  rack: [],                    // channel rack: [{ ins, voice, note }]
  undo: [], redo: [],
  saved: true,
  changes: 0,                  // counts the song's changes (a save knows if it was changed meanwhile)
  clipTrack: null, clipPattern: null, clipIns: null,
  shownStep: -1,
  insUi: 'classic',      // channel settings style: 'classic' or 'knobs'
};

// ---- windows register here to be redrawn ----
const views = [];
export function registerView(v) { views.push(v); }
export function renderAll() {
  clampSelection();
  followPattern();
  for (const v of views) v.render?.();
}

// in pattern mode, choosing another pattern while it plays loops the new one
let askedPat = -1;
function followPattern() {
  if (app.playing === 2 && app.mode === 'pat' && app.pat !== app.playPat && askedPat < 0) {
    askedPat = app.pat;
    audio.cmd({ type: 'playpat', pat: app.pat, row: Math.max(0, app.playRow) });
  }
}
export function emit(name, data) { for (const v of views) v[name]?.(data); }

export function clampSelection() {
  const s = app.song;
  app.ord = clamp(app.ord, 0, s.length - 1);
  app.pat = clamp(app.pat, 0, MAXPAT - 1);
  app.row = clamp(app.row, 0, s.patlen - 1);
  // an instrument of a chip that is not shown (the SCC off): the same number on the first chip
  // (or of a bank this system does not have)
  let chip = app.system.chips[insChip(app.ins)];
  if (!chip || !chipShown(chip)) {
    const first = Object.values(app.system.chips)[0];
    app.ins = (app.ins > SCCINS ? app.ins - SCCINS : app.ins) + first.bank;
    chip = first;
  }
  app.ins = clamp(app.ins, chip.bank + 1, chip.bank + chip.count);
}

// ---- voices and instruments, as the song's system has them (on the MSX:
// 0-2 the PSG (A-C), 3-7 the Konami SCC (D-H) when it is on) ----
export const voiceName = (v) => app.system.voiceNames[v] ?? '?';
export const voiceCount = () => app.system.voiceCount(app);
export const chipOf = (v) => app.system.chipOf(v);
// (a system can tell by the instrument: on the Neo Geo one with a sample plays on the sample voices)
export const insChip = (i) => app.system.insChip(i, app.song);
export const chipVoices = (chip) => app.system.chips[chip].voices;
export const chipLabel = (chip) => app.system.chips[chip].label;
// a chip with a voice shown (an optional one may be off)
export const chipShown = (chip) => chip.voices.some((v) => v < voiceCount());
// the voice a chip's instruments are heard on first
export const firstVoiceOf = (chip) => app.system.chips[chip].voices[0];
// an instrument's bank (its chip's: the id before its first instrument) and
// the instrument a voice plays, from its number there (1-15)
export const insBank = (i) => app.system.chips[insChip(i)].bank;
export const voiceIns = (v, n) => app.system.chips[chipOf(v)].bank + n;
// the class of a voice's or instrument's chip in the views (none for the first
// chip; on the MSX ' scc')
const firstChip = () => Object.keys(app.system.chips)[0];
export const voiceCss = (v) => (chipOf(v) === firstChip() ? '' : ` ${chipOf(v)}`);
export const insCss = (i) => (insChip(i) === firstChip() ? '' : ` ${insChip(i)}`);
// the voices' names of a chip, as "A–C"
export function chipRange(chip) {
  const vs = chipVoices(chip);
  return vs.length > 1 ? `${voiceName(vs[0])}–${voiceName(vs[vs.length - 1])}` : voiceName(vs[0]);
}
// an instrument a voice cannot play (two chips sharing a bank: the Neo Geo's
// SSG and sample instruments): what to tell, or ''
export function silentOn(i, v) {
  if (!i || insChip(i) === chipOf(v)) return '';
  const c = insChip(i), name = app.song.insName(i);
  return `${chipLabel(c)} instrument ${insLabel(i)}${name ? ` (${name})` : ''} is silent on voice ${voiceName(v)}: it plays on ${chipRange(c)}`;
}
// the MSX's Konami SCC (its waveforms and the like)
export const isSccVoice = (v) => chipOf(v) === 'scc';
export const isSccIns = (i) => insChip(i) === 'scc';
// the instrument bank a voice plays from: an instrument id there with the same
// number. Two chips can share a bank (the Neo Geo's SSG and sample voices):
// then it is the one of the voice's chip used last, or its first.
const lastOfChip = {};
export const rememberIns = (i) => { if (i) lastOfChip[insChip(i)] = i; };
export function insForVoice(i, v) {
  const want = chipOf(v), from = app.system.chips[insChip(i)], to = app.system.chips[want];
  const n = i - from.bank, inBank = (k) => k > to.bank && k <= to.bank + to.count;
  const same = (n >= 1 && n <= to.count ? n : 1) + to.bank;
  if (insChip(same) === want) return same;
  const last = lastOfChip[want];
  if (inBank(last) && insChip(last) === want) return last;
  for (let k = to.bank + 1; k <= to.bank + to.count; k++) if (insChip(k) === want) return k;
  return same;
}
// select an instrument (an SCC one also selects its first step's waveform for the editor)
// Every window then shows it (the instrument panel, its bank tab, the piano roll
// title); the redraw waits until the caller has finished its own.
let redrawSoon = false;
export function selectIns(i) {
  app.ins = i;
  rememberIns(i);
  if (app.system.chips[insChip(i)]?.wave) app.wave = app.song.stepByte(i, 0, 3) & 31;
  if (!redrawSoon) { redrawSoon = true; queueMicrotask(() => { redrawSoon = false; renderAll(); }); }
}
export const insLabel = (i) => app.system.insLabel(i);

// switch the SCC voices on or off (on: the song gets starting sounds if it has none)
export function setScc(on) {
  if (!!on === app.scc) return;
  // an undo step, so that Undo cannot take away the SCC sounds with the SCC still on
  pushUndo(app.song.data.slice());
  if (on && sccDefaults(app.song)) songChanged();
  app.scc = !!on;
  if (app.ch >= voiceCount() || app.rollVoice >= voiceCount()) { app.ch = 0; app.rollVoice = 0; }
  saveUI();
  renderAll();
}

// ---------------------------------------------------------------------------
// audio
// ---------------------------------------------------------------------------
export const audio = {
  ctx: null, node: null, ready: null, volume: 0.8,
  ensure() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || !('audioWorklet' in Ctx.prototype)) throw new Error('This browser cannot play the sound (no AudioWorklet).');
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      await this.ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url));
      this.node = new AudioWorkletNode(this.ctx, 'msxtrack', { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.connect(this.ctx.destination);
      this.node.port.onmessage = (e) => onAudioMessage(e.data);
      this.send({ type: 'system', system: app.system.id });
      this.send({ type: 'song', data: app.song.data });
      this.send({ type: 'hz', hz: app.hz });
      this.send({ type: 'volume', volume: this.volume });
      this.send({ type: 'mute', mute: app.mute });
      this.send({ type: 'mix', ...app.mixer });
    })();
    this.ready.catch((err) => { showStatus(err.message); this.ready = null; });
    return this.ready;
  },
  send(msg) { if (this.node) this.node.port.postMessage(msg); },
  async cmd(msg) {
    await this.ensure();
    if (this.ctx.state !== 'running') await this.ctx.resume();
    this.send(msg);
  },
};

function onAudioMessage(m) {
  if (m.type === 'error') { showStatus(`Sound: ${m.message}`, 8000); return; }
  if (m.type === 'pos') {
    app.playing = m.playing;
    app.playRow = m.playing ? m.row : -1;
    if (m.playing === 1) {
      app.playOrd = m.ord;
      app.playPat = app.song.order(m.ord);
      if (app.follow && (app.ord !== m.ord || app.pat !== app.playPat)) {
        app.ord = m.ord;
        app.pat = app.playPat;
        renderAll();
      }
    } else if (m.playing === 2) {
      app.playOrd = -1;
      app.playPat = m.pat;
      if (m.pat === askedPat) askedPat = -1;   // the pattern asked for is playing
      followPattern();                          // (or the selection moved on meanwhile)
    }
    else { app.playOrd = -1; app.playPat = -1; }
    emit('onPos');
  } else if (m.type === 'levels') {
    emit('onLevels', m);
  }
}

// play the current pattern (PAT) or the playlist from the selected position (SONG)
export function play(fromRow = false) {
  if (app.mode === 'pat') {
    audio.cmd({ type: 'playpat', pat: app.pat, row: fromRow ? app.row : 0 });
  } else {
    audio.cmd({ type: 'play', ord: app.ord, row: fromRow ? app.row : 0 });
  }
}
export function stop() { audio.cmd({ type: 'stop' }); }
export function togglePlay() { if (app.playing) stop(); else play(); }

// byte: the FM sound or waveform to play instead of the instrument's own
export async function jam(note, voice, cut = 0xff, ins = app.ins, byte = null) {
  // while the song plays, a held preview would keep sounding over it: keep it short
  if (app.playing && cut === 0xff) cut = 18;
  await audio.cmd({ type: 'jam', ch: voice, note, ins, cut, ...(byte != null ? { byte } : {}) });   // (the player knows its instruments)
}
// the voice an instrument's preview plays on: its chip's first, or the voice
// that plays sample drums (NES E, Mega Drive F) when it has one
export function previewVoice(i = app.ins) {
  const sv = app.system.sampleVoice, chip = insChip(i);
  if (sv != null && app.song.insByte(i, I_SHAPE) >> 4 && app.system.chipOf(sv) === chip) return sv;
  // (a noise drum: on the chip's voice with noise, when its first voice has none)
  const nv = app.system.chips[chip].noiseVoice, len = Math.max(1, Math.min(16, app.song.insByte(i, I_LEN)));
  if (nv != null) {
    const steps = Array.from({ length: len }, (_, k) => ({ f: app.song.stepByte(i, k, 4), vol: app.song.stepByte(i, k, 0) }));
    if (steps.some((s) => s.f & 2) && !steps.some((s) => s.f & 1 && s.vol)) return nv;
  }
  return firstVoiceOf(chip);
}
// rebuild a box's controls (fn) and give the focus back to the control in the
// same place (data-* the same), when one of them had it (an undo, a redraw)
export function keepFocus(box, fn) {
  const a = document.activeElement, had = a && box.contains(a) && a !== box;
  const sel = had ? [...a.attributes].filter((x) => x.name.startsWith('data-')).map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('') : '';
  const cls = had ? [...a.classList].slice(0, 1).map((c) => `.${CSS.escape(c)}`).join('') : '';
  fn();
  if (had && !box.contains(a) && sel) box.querySelector(`${a.tagName.toLowerCase()}${cls}${sel}`)?.focus();
}
// the note previews play: C of the keyboard's octave
export const previewNote = () => (app.octave - 1) * 12 + 1;
// preview 96 instrument bytes (a library sound) without putting them in the song
// (sample: { len, data } packed 4-bit, the sound's own sample drum)
export async function jamPreset(bytes, note, voice, cut = 0xff, sample = null) {
  if (isSccVoice(voice)) voice = 0;           // library sounds are PSG instruments (an MSX tool)
  if (app.playing && cut === 0xff) cut = 18;
  await audio.cmd({ type: 'jamdata', ch: voice, note, bytes: Array.from(bytes), cut, ...(sample ? { sample: Array.from(sample.data), slen: sample.len } : {}) });
}
export function jamOff(voice) { audio.send({ type: 'jamoff', ch: voice }); }

export function setMute(mute) {
  app.mute = mute;
  audio.send({ type: 'mute', mute: app.mute });
  emit('onMute');
}

export function setMixer() {
  audio.send({ type: 'mix', ...app.mixer });
  saveUI();
}

// ---------------------------------------------------------------------------
// editing and undo
// ---------------------------------------------------------------------------
let changedTimer = 0;
export function songChanged() {
  audio.send({ type: 'song', data: app.song.data });
  app.saved = false;
  app.changes++;
  app.keepAutosave = false;                  // (your changes are what is kept now)
  updateTitle();
  autosave();
  // views that sum up the song (its length) catch up once the edits pause
  clearTimeout(changedTimer);
  changedTimer = setTimeout(() => emit('onSongChanged'), 150);
}

// all song edits go through here: undo snapshot, then sync and redraw
// Undo steps keep the song and the channel rack together, so undoing a
// change to a rack line (instrument, voice, note) also undoes its notes.
const cloneRack = (rack) => rack.map((c) => ({ ...c }));

export function edit(fn, redraw = true) {
  const before = app.song.data.slice(), rackBefore = cloneRack(app.rack);
  if (fn() === false) return false;
  pushUndo(before, rackBefore);
  songChanged();
  if (redraw) renderAll();
  return true;
}

export function pushUndo(before, rackBefore = cloneRack(app.rack)) {
  app.undo.push({ data: before, rack: rackBefore, scc: app.scc });
  if (app.undo.length > 200) app.undo.shift();
  app.redo.length = 0;
}

export function undoRedo(redo) {
  const from = redo ? app.redo : app.undo, to = redo ? app.undo : app.redo;
  if (!from.length) { showStatus(`Nothing to ${redo ? 'redo' : 'undo'}`); return; }
  to.push({ data: app.song.data.slice(), rack: cloneRack(app.rack), scc: app.scc });
  const step = from.pop();
  app.song.data.set(step.data);
  app.rack = step.rack;
  app.scc = step.scc;
  if (app.ch >= voiceCount() || app.rollVoice >= voiceCount()) { app.ch = 0; app.rollVoice = 0; }
  saveUI();
  songChanged();
  renderAll();
  showStatus(redo ? 'Redone' : 'Undone');
}

// ---------------------------------------------------------------------------
// songs
// ---------------------------------------------------------------------------
// a song of another system: its player, voices and mixer
export function setSystem(system) {
  if (system === app.system) return;
  app.system = system;
  app.scc = false;                           // (the MSX's optional SCC: its prepare() sets it for a song)
  app.mute = new Array(system.maxVoices).fill(false);
  app.mixer = { gain: new Array(system.maxVoices).fill(1), pan: new Array(system.maxVoices).fill(0) };
  app.ch = 0; app.rollVoice = 0; app.col = 0;
  app.ins = Object.values(system.chips)[0].bank + 1;
  app.clipTrack = app.clipPattern = app.clipIns = null;   // another system's patterns and sounds do not fit
  audio.send({ type: 'system', system: system.id });
  audio.send({ type: 'mute', mute: app.mute });
  audio.send({ type: 'mix', ...app.mixer });
  emit('onSystem');
}

// opts.system: the song's system (else the one now); opts.keep: the autosave
// stays as it is until the song is changed (see app.keepAutosave)
export function loadSong(song, label, rack = null, opts = {}) {
  stop();
  app.playing = 0;                           // (the player stops: a pattern chosen meanwhile does not restart it)
  app.keepAutosave = !!opts.keep;
  if (opts.system) setSystem(opts.system);
  app.song = song;
  app.changes++;
  app.undo.length = 0;
  app.redo.length = 0;
  app.ord = 0; app.row = 0;
  app.pat = song.order(0);
  app.fmSound = null;                        // (the FM editor shows the instrument's own sound again)
  app.saved = opts.saved ?? true;            // (false: a song with changes to save, such as a MIDI import)
  app.filePath = opts.path || null;          // desktop: the .MTK file it came from (Save writes there)
  // the song as in its file (for "Don't Save"); none for a song not from a file
  app.cleanMTK = 'clean' in opts ? opts.clean : (opts.path ? app.system.cleanFile(song) : null);
  window.msxdesk?.setCurrent(app.filePath).catch(() => {});
  app.rack = rack || deriveRack(song);
  // the system's optional chips (the MSX's SCC: shown for a song that has SCC
  // notes or sounds; opts.scc keeps it on, for a restored song)
  app.system.prepare(song, app, opts);
  if (app.ch >= voiceCount() || app.rollVoice >= voiceCount()) { app.ch = 0; app.rollVoice = 0; }
  audio.send({ type: 'song', data: song.data });
  saveNow();                                 // (the autosave and the desktop's song file agree at once)
  saveUI();
  renderAll();
  updateTitle();
  if (label) showStatus(label);
}

// the window title: the song (or its file), with a • while it has unsaved changes
export function updateTitle() {
  const file = fileName(app.filePath);
  const name = file || app.song.name.trim() || 'Untitled';
  document.title = `${app.saved ? '' : '• '}${name} – Chipweaver`;
}

// the system a song file opens in: the one it is for, except an MSX song
// without SCC voices in one of the AY machines, which stays in that machine
export function systemForFile(b, name = '') {
  const s = systemOfFile(b, name);
  if (!s || s.id !== 'msx' || app.system === s || !feature('msxsongs')) return s;
  try { return s.songFromFile(b).extChunks().some((c) => c.id === 'SCCP') ? s : app.system; } catch { return s; }
}

export async function fetchSong(name, system = app.system) {
  const r = await fetch(new URL(`../songs/${name}`, import.meta.url));
  if (!r.ok) throw new Error(`Could not load ${name}`);
  return system.songFromFile(new Uint8Array(await r.arrayBuffer()));
}

// before a song is replaced: unsaved changes? In a browser: throw them away?
// On the desktop: Save, Don't Save or Cancel (app.saver saves). Resolves to
// true when the song may go.
export async function confirmDiscard() {
  commitField();
  if (app.saved) return true;
  const desk = window.msxdesk;
  if (!desk) return window.confirm('The current song has changes that are not saved. Throw them away?');
  if (app.asking) return false;              // a question is already up
  app.asking = true;
  try {
    const r = await desk.askSave(songLabel());
    if (r === 'cancel') return false;
    if (r === 'save') return !!(await app.saver?.());
    return true;
  } finally { app.asking = false; }
}

// a yes/no question (the desktop app's own dialog, which does not block the page)
// (closing the window waits until it is answered)
export async function ask(message, ok = 'OK') {
  if (!window.msxdesk) return window.confirm(message);
  if (app.asking) return false;
  app.asking = true;
  try { return await window.msxdesk.confirm(message, ok); } finally { app.asking = false; }
}

// a value typed into a field counts before a save or a close: the field's
// change event applies it
export function commitField() {
  const el = document.activeElement;
  if (!el || !['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
  el.blur();
  el.focus({ preventScroll: true });
}

// a canvas drawn sharp at the screen's pixel density (zoom, HiDPI): returns
// its context, drawing in w × h CSS pixels. size: also set its CSS size.
export function sharpCanvas(cv, w, h, size = false) {
  const dpr = window.devicePixelRatio || 1, pw = Math.max(1, Math.round(w * dpr)), ph = Math.max(1, Math.round(h * dpr));
  if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  if (size) { cv.style.width = `${w}px`; cv.style.height = `${h}px`; }
  const g = cv.getContext('2d');
  g.setTransform(pw / w, 0, 0, ph / h, 0, 0);
  return g;
}

// the file name in a path (on Linux and macOS a "\\" belongs to the name)
export function fileName(p) {
  return p ? p.split(window.msxdesk?.platform === 'win32' ? /[\\/]/ : /\//).pop() : '';
}
export function songLabel() {
  return fileName(app.filePath) || app.song.name.trim() || 'the song';
}

// The instrument each row of a voice plays: the last instrument number
// written on that voice in the pattern (0 = not known yet).
export function voiceInstruments(pat, voice) {
  const len = app.song.patlen, out = new Array(len);
  let ins = 0;
  for (let r = 0; r < len; r++) {
    const c = app.song.getCell(pat, r, voice);
    if (c.ins) ins = c.ins;
    out[r] = ins;
  }
  return out;
}

// Build the channel rack from the notes in a song: one channel per
// instrument and voice, tuned to the note it plays most.
export function deriveRack(song) {
  const combos = new Map();
  for (let p = 0; p < MAXPAT; p++) {
    if (song.patternEmpty(p)) continue;
    for (let v = 0; v < app.system.maxVoices; v++) {
      let ins = 0;
      for (let r = 0; r < song.patlen; r++) {
        const c = song.getCell(p, r, v);
        if (c.ins) ins = c.ins;
        if (c.note && c.note < 97 && ins) {
          const key = `${v}:${ins}`;
          const e = combos.get(key) || { voice: v, ins, notes: new Map() };
          e.notes.set(c.note, (e.notes.get(c.note) || 0) + 1);
          combos.set(key, e);
        }
      }
    }
  }
  if (!combos.size) return app.system.defaultRack.map((c) => ({ ...c }));   // (an empty song)
  return [...combos.values()]
    .sort((a, b) => b.voice - a.voice || a.ins - b.ins)
    .map((e) => ({ ins: e.ins, voice: e.voice, note: [...e.notes].sort((x, y) => y[1] - x[1])[0][0] }));
}

// ---------------------------------------------------------------------------
// storage and status
// ---------------------------------------------------------------------------
let saveTimer = 0;
export function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

// keep the song in the browser now (also when the page closes)
export function saveNow() {
  clearTimeout(saveTimer);
  // (not while the page starts: the song from last time is not loaded yet)
  if (app.noAutosave || app.starting || app.keepAutosave) return;
  try {
    const b = app.system.songToFile(app.song, app);   // (MSX, SCC off: its starting sounds go, your own stay)
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
    localStorage.setItem(STORE_KEY, JSON.stringify({ system: app.system.id, mtk: btoa(s), saved: app.saved, path: app.filePath || null }));
    window.msxdesk?.flush?.();                 // the desktop app writes it to disk now (a crash or power cut keeps it)
  } catch { /* storage unavailable: nothing to do */ }
}

// "Don't Save": the autosave goes back to the song as last saved (or opened),
// or is cleared for a song never saved, and keeps so until the window closes
export function discardAutosave() {
  clearTimeout(saveTimer);
  app.noAutosave = true;
  try {
    if (app.cleanMTK) {
      let s = '';
      for (let i = 0; i < app.cleanMTK.length; i += 8192) s += String.fromCharCode(...app.cleanMTK.subarray(i, i + 8192));
      localStorage.setItem(STORE_KEY, JSON.stringify({ system: app.system.id, mtk: btoa(s), saved: true, path: app.filePath || null }));
    } else localStorage.removeItem(STORE_KEY);
  } catch { /* storage unavailable */ }
}

export function restoreSong() {
  try {
    const j = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!j) return null;
    // (an autosave of an older version: an MSX song; of a system this version
    // doesn't have: left as it is, see app.keepAutosave)
    const system = j.system === undefined ? DEFAULT_SYSTEM : systemById(j.system);
    if (!system) return { unknown: String(j.system) };
    const bin = atob(j.mtk);
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return { system, song: system.songFromFile(b), saved: !!j.saved, path: typeof j.path === 'string' ? j.path : null };
  } catch { return { damaged: true }; }       // (there is one, but it can't be read)
}

// window layout, rack and mixer are kept per browser (not in the .MTK file)
export function saveUI() {
  if (app.starting) return;                  // (the windows from last time are not restored yet)
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({
      rack: app.rack, mixer: app.mixer, view: app.view, mode: app.mode, rollVoice: app.rollVoice, ch: app.ch, insUi: app.insUi, scc: app.scc, hz: app.hz, volume: audio.volume,
    }));
  } catch { /* storage unavailable */ }
}

export function restoreUI() {
  try { return JSON.parse(localStorage.getItem(UI_KEY) || 'null'); } catch { return null; }
}

let statusTimer = 0;
export function showStatus(text, ms = 2600) {
  const el = $('status');
  el.textContent = text;
  el.title = text;                     // all of it, when the bar is too narrow
  el.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// a field shows the song's value, except while it is being typed in
export function setVal(id, v) { const el = $(id); if (el && !(document.activeElement === el && el.dataset.typing)) el.value = v; }
// once typing ends (Enter, Tab, a click elsewhere) every field shows what was
// really kept: a clamped number, a refused tempo, a name in MSX letters
for (const t of ['input', 'change', 'focusout']) {
  document.addEventListener(t, (e) => {
    const el = e.target;
    if (!el?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea')) return;
    if (t === 'input') { el.dataset.typing = '1'; return; }
    if (!el.dataset.typing) return;      // nothing typed (Tab only passing through)
    delete el.dataset.typing;
    setTimeout(() => {
      // a redraw can replace the field that has the focus now (Tab to the next
      // box): give the focus back to the new field in its place
      const a = document.activeElement, key = a && a !== document.body ? (a.id ? `#${CSS.escape(a.id)}` : a.getAttribute('aria-label') ? `[aria-label="${CSS.escape(a.getAttribute('aria-label'))}"]` : null) : null;
      let all = false;                 // all its text selected (as Tab leaves it)
      try { all = a.selectionStart == null || (a.selectionStart === 0 && a.selectionEnd === a.value.length); } catch { /* no text */ }
      for (const v of views) v.render?.();
      if (key && !document.contains(a)) {
        const n = document.querySelector(key);
        if (n) {
          n.focus();
          // Tab selects all the text of the box it lands in: the new box too,
          // so the next number typed replaces it
          if (all && n.select) n.select();
        }
      }
    });
  }, true);
}

// colour of an instrument (the same in every window)
export function insColor(i, light = 62) { return `hsl(${(i * 47 + 20) % 360} 75% ${light}%)`; }
export function patColor(p, light = 46) { return `hsl(${(p * 67 + 200) % 360} 55% ${light}%)`; }
