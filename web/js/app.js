// Chipweaver: an FL Studio-style editor for MSX music.
import { MAXPAT, clamp } from './mtk.js';
import { FX } from './hints.js';
import { renderSong, toWav, toMp3, MAX_SECONDS } from './export.js';
import { makeRom, loadTemplate } from './rom.js';
import { songToMidi } from './midifile.js';
import { openMidiImport, setMidiVoice, midiMessage } from './views/midi.js';
import './views/sfx.js';
import {
  app, $, hex, audio, registerView, renderAll, emit, edit, undoRedo, togglePlay, stop, play, jam, jamOff,
  loadSong, fetchSong, systemForFile, SYSTEMS, systemById, systemOfFile, songExtRe, SONG_EXTS, feature, confirmDiscard, restoreSong, restoreUI, saveUI, saveNow, showStatus, patColor, voiceName, voiceCount, insChip, firstVoiceOf, setVal, updateTitle,
  commitField, fileName, songLabel, discardAutosave, keyOf, punctOf,
} from './core.js';
import './views/browser.js';
import './views/playlist.js';
import './views/rack.js';
import { onRollEdit } from './views/pianoroll.js';
import { trackerKey, noteFromCode, buildPiano, grid, updateHint } from './views/tracker.js';
import { setIns, setInsUi } from './views/instrument.js';
import './views/fmedit.js';
import './views/mixer.js';

// ---------------------------------------------------------------------------
// transport
// ---------------------------------------------------------------------------
function setMode(mode) {
  app.mode = mode;
  $('mode-pat').setAttribute('aria-checked', mode === 'pat');
  $('mode-song').setAttribute('aria-checked', mode === 'song');
  saveUI();
  if (app.playing) { stop(); play(); }
  updateLcd();
}
$('mode-pat').onclick = () => setMode('pat');
$('mode-song').onclick = () => setMode('song');
$('btn-play').onclick = () => togglePlay();
$('btn-stop').onclick = () => stop();
function setRec(on) {
  app.rec = on;
  const b = $('btn-rec');
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on);
  updateHint();
  showStatus(on ? 'Recording: typing in the tracker writes notes' : 'Jam: keys only play notes');
}
$('btn-rec').onclick = () => { setRec(!app.rec); if (app.view === 'tracker') grid.focus(); };   // typing goes on into the tracker
$('btn-follow').onclick = () => {
  app.follow = !app.follow;
  $('btn-follow').classList.toggle('on', app.follow);
  $('btn-follow').setAttribute('aria-pressed', app.follow);
};

const hzRate = () => app.hz;
function bpm() { return Math.round((hzRate() * 60) / (app.song.rowTicks * 4)); }
$('bpm').addEventListener('change', (e) => {
  const want = parseInt(e.target.value, 10);
  if (!want) { renderTransport(); return; }
  if (app.song.groove.length) { showStatus('This song has a groove: its ticks per row set the tempo (Browser → Song → Groove)'); renderAll(); return; }
  edit(() => { app.song.speed = clamp(Math.round((hzRate() * 60) / (want * 4)), 1, 31); });
  showStatus(`${bpm()} BPM (speed ${app.song.speed}: a row lasts whole frames)`);
});

function updateLcd() {
  let t;
  const len = app.song.patlen;
  if (app.playing) t = (app.playing === 1 ? app.playOrd * len : 0) + Math.max(0, app.playRow);
  else t = app.mode === 'song' ? app.ord * len : 0;
  $('lcd-time').textContent = `${String(Math.floor(t / 16) + 1).padStart(3, '0')}:${Math.floor((t % 16) / 4) + 1}:${(t % 4) + 1}`;
  const b = $('btn-play');
  b.textContent = app.playing ? '❚❚' : '▶';
  b.classList.toggle('on', !!app.playing);
  b.setAttribute('aria-label', app.playing ? 'Stop' : 'Play');
}

function renderTransport() {
  const sel = $('pat-sel'), s = app.song;
  let h = '';
  for (let p = 0; p < MAXPAT; p++) {
    const used = s.usedInSong(p), empty = s.patternEmpty(p);
    h += `<option value="${p}">Pattern ${hex(p)}${used ? '' : empty ? ' (empty)' : ' (not in song)'}</option>`;
  }
  sel.innerHTML = h;
  sel.value = app.pat;
  sel.style.borderColor = patColor(app.pat, 55);
  setVal('bpm', bpm());
  updateLcd();
  const v = app.view;
  $('ed-title').textContent = v === 'roll' ? `Pattern ${hex(app.pat)} · voice ${voiceName(app.rollVoice)}` : `Pattern ${hex(app.pat)}`;
}
registerView({ render: renderTransport, onPos: updateLcd });

$('pat-sel').onchange = (e) => { app.pat = +e.target.value; renderAll(); };
$('pat-prev').onclick = () => { app.pat = (app.pat + MAXPAT - 1) % MAXPAT; renderAll(); };
$('pat-next').onclick = () => { app.pat = (app.pat + 1) % MAXPAT; renderAll(); };
function newPattern(clone) {
  const free = app.song.freePattern();
  if (free < 0) { showStatus('All 64 patterns are in use'); return; }
  if (clone) edit(() => { app.song.copyPattern(app.pat, free); });
  app.pat = free;
  renderAll();
  showStatus(`Pattern ${hex(free)}${clone ? ': a copy to change' : ' is empty'} – click after the end of the playlist to add it to the song`);
}
$('pat-new').onclick = () => newPattern(false);
$('pat-clone').onclick = () => newPattern(true);

// ---------------------------------------------------------------------------
// windows
// ---------------------------------------------------------------------------
function setView(v) {
  app.view = v;
  for (const id of ['rack', 'roll', 'tracker']) {
    $(`view-${id}`).hidden = id !== v;
    $(`tab-${id}`).setAttribute('aria-selected', id === v);
    $(`v-${id}`).classList.toggle('on', id === v);
  }
  saveUI();
  renderAll();
  if (v === 'tracker') grid.focus();
}
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => setView(b.dataset.view); });

function togglePanel(btn, el) {
  el.hidden = !el.hidden;
  btn.classList.toggle('on', !el.hidden);
  btn.setAttribute('aria-pressed', !el.hidden);
  renderAll();
}
$('v-playlist').onclick = () => togglePanel($('v-playlist'), $('w-playlist'));
$('v-mixer').onclick = () => togglePanel($('v-mixer'), $('w-mixer'));
$('mx-close').onclick = () => { togglePanel($('v-mixer'), $('w-mixer')); $('v-mixer').focus(); };
// Escape inside the mixer closes it and gives focus back to its button
$('w-mixer').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); $('mx-close').onclick(); } });

// piano roll edits also change the playlist previews and the rack
onRollEdit(() => renderAll());

// ---------------------------------------------------------------------------
// keyboard
// ---------------------------------------------------------------------------
const held = new Map();   // key code -> voice playing it

function isTyping(el) {
  // (a checkbox is not a text field: Ctrl+Z and the other shortcuts work there)
  return el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') && !['range', 'checkbox'].includes(el.type);
}

function previewVoice() {
  if (app.view === 'roll') return app.rollVoice;
  if (app.view === 'tracker') return app.ch;
  const ch = app.rack.find((c) => c.ins === app.ins);
  return ch ? ch.voice : firstVoiceOf(insChip(app.ins));
}
setMidiVoice(previewVoice);

// the arrow keys move along a row of tabs or radio buttons (and choose the one reached)
document.addEventListener('keydown', (e) => {
  const group = e.target.closest?.('[role="tablist"], [role="radiogroup"]');
  if (!group || e.ctrlKey || e.metaKey || e.altKey || e.target.tagName !== 'BUTTON') return;
  const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!d && e.key !== 'Home' && e.key !== 'End') return;
  const items = [...group.querySelectorAll('[role="tab"], [role="radio"]')].filter((b) => !b.hidden && !b.disabled && b.offsetParent);
  const at = items.indexOf(e.target);
  if (at < 0) return;
  const to = items[e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + d + items.length) % items.length];
  e.preventDefault(); e.stopPropagation();
  to.focus(); to.click();
}, true);

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey, k = keyOf(e);
  const fkeys = { F5: () => $('v-playlist').click(), F6: () => setView('rack'), F7: () => setView('roll'), F8: () => setView('tracker'), F9: () => $('v-mixer').click() };
  if (fkeys[k]) { e.preventDefault(); fkeys[k](); return; }
  if (mod && k === 's') { e.preventDefault(); saveMTK(e.shiftKey && !!desk); return; }   // also from a text field
  // (a dropdown has no undo of its own, nor a field not typed in yet, such as
  // the next one after Tab: Ctrl+Z/Y there undo the song)
  const listUndo = (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && !e.target.dataset.typing)) && mod && (k === 'z' || k === 'y');
  // (a control just used with the mouse: Space plays, as anywhere else)
  const mouseSpace = k === ' ' && !mod && e.target === clicked && !e.target.closest('dialog');
  if (isTyping(e.target) && !listUndo && !mouseSpace) return;
  if ((e.target.tagName === 'BUTTON' || ['checkbox', 'radio'].includes(e.target.type)) && (k === 'Enter' || k === ' ') && !mouseSpace) return;

  if (mod && k === 'z') { e.preventDefault(); undoRedo(e.shiftKey); return; }
  if (mod && k === 'y') { e.preventDefault(); undoRedo(true); return; }
  if (mod && k === 'a') { e.preventDefault(); return; }   // not the whole page's text
  if (k === 'Escape') { stop(); return; }
  // (a key held down repeats: play and record toggle once per press)
  if (k === ' ' && !mod) { e.preventDefault(); if (!e.repeat) togglePlay(); return; }
  if (!mod && !e.altKey) {
    const p = punctOf(e);                    // (by the key's place, on any keyboard layout)
    if (p === '[') { setOctave(app.octave - 1); return; }
    if (p === ']') { setOctave(app.octave + 1); return; }
    if (p === ',') { setIns(app.ins - 1); return; }
    if (p === '.') { setIns(app.ins + 1); return; }
    if (e.code === 'Backquote') { if (!e.repeat) setRec(!app.rec); return; }
  }
  if (e.target === grid) {
    if (trackerKey(e, held, setIns)) e.preventDefault();
    return;
  }
  // everywhere else the piano keys play the selected instrument
  const n = !mod && !e.altKey && noteFromCode(e.code);
  if (n) {
    e.preventDefault();
    if (!e.repeat) { const v = previewVoice(); held.set(e.code, v); jam(n, v); }
  }
});

function release(code) {
  if (!held.has(code)) return;
  const v = held.get(code);
  held.delete(code);
  if (![...held.values()].includes(v)) jamOff(v);
}
document.addEventListener('keyup', (e) => release(e.code));
const releaseAll = () => [...held.keys()].forEach(release);
// a native dialog or menu takes the keyboard and the mouse: every note stops
// (also one held with the mouse on the piano or an instrument's Test button)
// a mouse drag (painting steps, a knob, notes) that a native dialog
// interrupted: the page never sees its button come up, so it ends here
let pressedOn = null;
window.addEventListener('pointerdown', (e) => { pressedOn = e.target; }, true);
window.addEventListener('pointerup', (e) => { if (e.isTrusted) pressedOn = null; }, true);
function endDrag() {
  if (!pressedOn) return;
  const el = pressedOn;
  pressedOn = null;
  const up = new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse', button: 0 });
  if (el.isConnected) el.dispatchEvent(up); else window.dispatchEvent(up);
}
window.addEventListener('pointermove', (e) => { if (pressedOn && e.buttons === 0 && e.pointerType === 'mouse') endDrag(); }, true);
const releaseEverything = () => { releaseAll(); for (let v = 0; v < app.system.maxVoices; v++) jamOff(v); endDrag(); };
window.addEventListener('blur', releaseAll);

// a button, checkbox or list just used with the mouse: Space goes on playing
// (not clicking it again or opening the list); one reached with the keyboard
// (Tab) takes it
let clicked = null;
document.addEventListener('pointerdown', (e) => {
  const label = e.target.closest?.('label')?.control;
  clicked = e.target.closest?.('button, select, input[type=checkbox], input[type=radio]')
    || (['checkbox', 'radio'].includes(label?.type) ? label : null);
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Tab') clicked = null; }, true);

function setOctave(o) { app.octave = clamp(o, 1, 8); $('oct').textContent = app.octave; buildPiano(); }
$('oct-dn').onclick = () => setOctave(app.octave - 1);
$('oct-up').onclick = () => setOctave(app.octave + 1);

// ---------------------------------------------------------------------------
// files and export
// ---------------------------------------------------------------------------
$('btn-undo').onclick = () => undoRedo(false);
$('btn-redo').onclick = () => undoRedo(true);
$('hz').onchange = (e) => { app.hz = +e.target.value; audio.send({ type: 'hz', hz: app.hz }); saveUI(); renderAll(); };
$('volume').oninput = (e) => { audio.volume = e.target.value / 100; audio.send({ type: 'volume', volume: audio.volume }); saveUI(); renderAll(); };

// the system picker: another system starts a new song for it
function showSystem() {
  const sel = $('system');
  // (on hover: what the system is; MSX and MSX-MUSIC also say how they differ)
  const hover = (s) => (s.about ? `${s.title}\n\n${s.about}` : s.title).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  if (!sel.options.length) sel.innerHTML = SYSTEMS.map((s) => `<option value="${s.id}" title="${hover(s)}">${s.name}</option>`).join('');
  sel.value = app.system.id;
  sel.title = app.system.about ? `${app.system.title}\n\n${app.system.about}` : `${app.system.title}: the song's system (choose another to start a song for it)`;
  sel.disabled = SYSTEMS.length < 2;
  // the tools only some systems have
  document.querySelectorAll('[data-feature]').forEach((el) => el.classList.toggle('no-feature', !feature(el.dataset.feature)));
  if (!feature('sfx') && $('btn-sfx').getAttribute('aria-pressed') === 'true') $('btn-sfx').click();
  $('file-open').accept = [...SONG_EXTS.flatMap((x) => [`.${x}`, `.${x.toUpperCase()}`]), '.mid', '.midi', '.MID', '.rmi', '.RMI'].join(',');
  helpFx();
  $('mx-note').textContent = app.system.mixerNote || '';
  $('rk-note').textContent = app.system.rackNote;
  // the frame rates the system has (the MSX: 60 or 50 Hz)
  const hz = $('hz');
  $('hz-label').title = app.system.ratesTitle || 'Frame rate';
  hz.innerHTML = app.system.rates.map((r) => `<option value="${r.hz}" title="${r.label}">${r.hz} Hz</option>`).join('');
  if (!app.system.rates.some((r) => r.hz === app.hz)) { app.hz = app.system.rates[0].hz; audio.send({ type: 'hz', hz: app.hz }); }
  hz.value = String(app.hz);
}
registerView({ onSystem: showSystem });
// a closed select changes on arrow keys and letters, which would start a new
// song (after a prompt) by accident: only Alt+arrows or a click open it
$('system').addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End' || e.key === 'PageUp' || e.key === 'PageDown' || e.key.length === 1 && e.key !== ' ') e.preventDefault();
});
$('system').onchange = async (e) => {
  const system = systemById(e.target.value);
  if (!system || system === app.system) return;
  if (!await confirmDiscard()) { e.target.value = app.system.id; return; }
  try {
    loadSong(system.blank ? await fetchSong(system.blank, system) : system.newSong(), `New ${system.name} song`, null, { system });
    // a new system starts at its own first frame rate (as a fresh start does)
    if (app.hz !== system.rates[0].hz) { app.hz = system.rates[0].hz; audio.send({ type: 'hz', hz: app.hz }); $('hz').value = String(app.hz); saveUI(); renderAll(); }
  } catch (err) { e.target.value = app.system.id; showStatus(err.message); }
};

$('btn-new').onclick = async () => {
  if (!await confirmDiscard()) return;
  try { loadSong(app.system.blank ? await fetchSong(app.system.blank) : app.system.newSong(), 'New song'); } catch (err) { showStatus(err.message); }
};
// the desktop app (desktop/preload.cjs) gives native file dialogs; in a
// browser this is undefined and the page uses downloads and <input type=file>
const desk = window.msxdesk;

// a song file (.mtk) or a MIDI file to import; path: where it is on disk (desktop)
function openBytes(buf, name, path = null) {
  try {
    let b = new Uint8Array(buf);
    const tag = (o) => String.fromCharCode(...b.subarray(o, o + 4));
    if (tag(0) === 'RIFF' && tag(8) === 'RMID') {       // a RIFF MIDI file: the MIDI file is its "data" chunk
      for (let o = 12; o + 8 <= b.length;) {
        const len = (b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24)) >>> 0;
        if (tag(o) === 'data') { buf = buf.slice(o + 8, o + 8 + len); b = new Uint8Array(buf); break; }
        o += 8 + len + (len & 1);
      }
    }
    const system = systemForFile(b, name);
    if (tag(0) === 'MThd') { openMidiImport(buf, name).catch((err) => showStatus(`Could not open ${name}: ${err.message}`, 8000)); return 'midi'; }
    if (/\.(mid|midi|rmi)$/i.test(name)) { showStatus(`${name} is not a MIDI file, or it is damaged`, 8000); return false; }
    // (no system knows its content or its file type: not a song at all, as
    // the desktop app says of such a file given on the command line)
    if (!system) { showStatus(`${name} is not a song (${SONG_EXTS.map((x) => `.${x}`).join(', ')}) or MIDI file`, 8000); return false; }
    loadSong(system.songFromFile(b), `Opened ${name}`, null, { path, system });
    return true;
  } catch (err) { showStatus(`Could not open ${name}: ${err.message}`, 8000); return false; }
}
// (several files at once: one opens; the note says so, after what the opening said)
const moreNote = (ok, name, more) => {
  if (!more) return;
  if (ok === true) showStatus(`Opened ${name} – one song opens at a time (${more} more not opened)`, 6000);
  else if (ok === 'midi') showStatus(`Importing ${name} – one file opens at a time (${more} more not opened)`, 6000);
};
async function openDialog() {
  if (!await confirmDiscard()) return;
  if (!desk) { $('file-open').click(); return; }
  app.opening = (app.opening || 0) + 1;     // (its dialog is up: see busy())
  let f;
  try { f = await desk.openFile(); } catch (err) { showStatus(`Not opened: ${err.message}`, 8000); return; } finally { app.opening--; }
  try {
    if (f) openBytes(f.data, f.name, f.path);
  } catch (err) { showStatus(`Not opened: ${err.message}`, 8000); }
}
$('btn-open').onclick = openDialog;
$('file-open').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  openBytes(await f.arrayBuffer(), f.name);
};

// a song file or MIDI file dropped on the window opens like Open…
document.addEventListener('dragover', (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.types?.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('drop', async (e) => {
  const f = e.dataTransfer?.files?.[0];
  const more = (e.dataTransfer?.files?.length || 1) - 1;
  if (e.defaultPrevented || !f) return;
  e.preventDefault();
  if (!new RegExp(`\\.(${songExtRe()}|mid|midi|rmi)$`, 'i').test(f.name)) { showStatus(`Drop a song (${SONG_EXTS.map((x) => `.${x}`).join(', ')}) or a MIDI file here to open it`, 6000); return; }
  if (busy() || document.querySelector('dialog[open]')) { showStatus(`${f.name} was not opened: finish what is open first`, 6000); return; }
  if (!await confirmDiscard()) return;
  try {
    let ok;
    if (desk) { const r = await desk.openDropped(f); ok = openBytes(r.data, r.name, new RegExp(`\\.(${songExtRe()})$`, 'i').test(r.name) ? r.path : null); }
    else ok = openBytes(await f.arrayBuffer(), f.name);
    moreNote(ok, f.name, more);
  } catch (err) { showStatus(`Could not open ${f.name}: ${err.message}`, 8000); }
});

// a question, a Save dialog or an export is under way: a song from outside
// waits for it (see whenFree)
function busy() { return app.asking || app.saving > 0 || app.opening > 0 || app.exporting; }

function fileBase(song = app.song) {
  return (song.name || 'song').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'song';
}

// hand a file to the user: a Save dialog on the desktop (resolves to the path,
// or null when cancelled), a download in a browser
async function download(blob, name) {
  if (desk) {
    // while its dialog is up, nothing else replaces the song or asks (see busy())
    app.saving = (app.saving || 0) + 1;
    try { return await desk.saveFile({ name, data: new Uint8Array(await blob.arrayBuffer()), kind: name.split('.').pop().toLowerCase() }); } finally { app.saving--; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return name;
}

// Save As: the song's file name, with the extension of the song's system
// (a PC Engine song opened from a renamed .mtk is suggested as .ptk)
function asName(own) {
  const ext = app.system.fileExt;
  if (new RegExp(`\\.${ext}$`, 'i').test(own)) return own;
  return `${own.replace(new RegExp(`\\.(${songExtRe()})$`, 'i'), '') || 'song'}.${ext}`;
}

// Save: on the desktop, back into the file it came from (Save As asks where)
async function saveMTK(as = false) {
  commitField();                             // a value still being typed counts
  // a file of another kind (an MSX .mtk opened in a ZX): Save As with this
  // system's extension, so the file it came from keeps its own format
  if (desk && app.filePath && !as && !new RegExp(`\\.${app.system.fileExt}$`, 'i').test(app.filePath)) as = true;
  saveNow();                                 // (the autosave has the song as saved, whatever happens next)
  const data = app.system.songToFile(app.song, app);
  const song = app.song, changes = app.changes;
  let where;
  try {
    if (desk && app.filePath && !as) {
      app.saving = (app.saving || 0) + 1;
      try { where = await desk.writeFile(app.filePath, data); } finally { app.saving--; }
    } else where = await download(new Blob([data], { type: 'application/octet-stream' }), as && app.filePath ? asName(fileName(app.filePath)) : `${fileBase()}.${app.system.fileExt}`);
  } catch (err) { showStatus(`Not saved: ${err.message}`, 8000); return false; }
  if (!where) return false;                  // cancelled
  if (app.song !== song) {                   // another song was opened meanwhile: it keeps its own file
    showStatus(`Saved ${fileName(where)} (the song you saved – another one is open now)`, 8000);
    return false;
  }
  if (desk) { app.filePath = where; app.cleanMTK = data; }
  if (app.changes !== changes) {             // changed while it was being saved: those changes are still to save
    saveNow();
    updateTitle();
    showStatus(`Saved ${fileName(where) || 'the song'} – the changes made while saving are not in it yet`, 8000);
    return false;
  }
  app.saved = true;
  saveNow();
  updateTitle();
  const note = app.system.savedNote ? ` – ${app.system.savedNote}` : '';
  showStatus(desk ? `Saved ${fileName(where)}${note}` : `Saved as .${app.system.fileExt.toUpperCase()}${note}`);
  return true;
}
app.saver = () => saveMTK();
$('btn-save').onclick = () => saveMTK();

const dlgExport = $('dlg-export');
// the formats the song's system exports (the others are hidden)
function expFormats() {
  const radios = [...dlgExport.querySelectorAll('input[name=fmt]')];
  for (const r of radios) r.closest('label').hidden = !app.system.exports.includes(r.value);
  if (!app.system.exports.includes(dlgExport.querySelector('input[name=fmt]:checked')?.value)) {
    radios.find((r) => app.system.exports.includes(r.value)).checked = true;
  }
}
function expFormat() {
  const fmt = dlgExport.querySelector('input[name=fmt]:checked').value;
  $('exp-about').textContent = app.system.exportAbout[fmt] || '';
  $('exp-audio').hidden = fmt === 'rom' || fmt === 'vgm' || fmt === 'mid';
  $('exp-rate').closest('.field').hidden = fmt !== 'mp3';
  return fmt;
}
dlgExport.querySelector('.fmts').addEventListener('change', expFormat);
$('btn-export').onclick = () => { $('exp-msg').textContent = ''; $('exp-progress').hidden = true; expFormats(); expFormat(); dlgExport.showModal(); };

async function exportMidi() {
  const sys = app.system, msx = sys.id === 'msx';
  const mid = songToMidi(app.song, { hz: app.hz, ...(msx ? {} : { voices: sys.voiceCount(app), names: sys.voiceNames, fps: sys.rates.find((x) => x.hz === app.hz)?.fps, insLabel: sys.insLabel }) });
  if (!await download(new Blob([mid], { type: 'audio/midi' }), `${fileBase()}.mid`)) { $('exp-msg').textContent = 'Not saved.'; return; }
  $('exp-msg').textContent = `Done: ${(mid.length / 1024).toFixed(1)} KB.`;
}

async function exportVgm() {
  const { vgm, seconds, loopSeconds } = app.system.makeVgm(app.song.data, { hz: app.hz, mixer: app.mixer, title: app.song.name, date: new Date().toISOString().slice(0, 10) });
  if (!await download(new Blob([vgm], { type: 'application/octet-stream' }), `${fileBase()}.vgm`)) { $('exp-msg').textContent = 'Not saved.'; return; }
  const t = (s) => { const r = Math.round(s); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`; };
  // (a song that does not come back to its loop within 90 minutes is cut there)
  const cutNote = !loopSeconds && seconds >= 90 * 60 - 2 ? ' The song is longer than 90 minutes: the file stops there, with no loop.' : '';
  $('exp-msg').textContent = `Done: ${t(seconds)} (loop ${t(loopSeconds)}), ${(vgm.length / 1024).toFixed(0)} KB.${cutNote}`;
}

async function exportRom() {
  const { rom, patterns, size } = makeRom(await loadTemplate(), app.song);
  if (!await download(new Blob([rom], { type: 'application/octet-stream' }), `${fileBase()}.rom`)) { $('exp-msg').textContent = 'Not saved.'; return; }
  $('exp-msg').textContent = `Done: a ${size / 1024}KB cartridge with ${patterns} pattern${patterns > 1 ? 's' : ''}.`;
}
$('exp-go').addEventListener('click', async (e) => {
  e.preventDefault();
  const fmt = expFormat();
  const prog = $('exp-progress'), btn = $('exp-go');
  if (fmt === 'rom' || fmt === 'vgm' || fmt === 'mid') {
    try { if (fmt === 'rom') await exportRom(); else if (fmt === 'vgm') await exportVgm(); else await exportMidi(); } catch (err) { $('exp-msg').textContent = `Export failed: ${err.message}`; }
    return;
  }
  btn.disabled = true;
  prog.hidden = false;
  prog.value = 0;
  $('exp-msg').textContent = 'Playing the song…';
  // the song being exported keeps its name (a song from outside waits);
  // closing the dialog (Close, Escape) or the window stops it
  const base = fileBase();
  app.exporting = true;
  exportStop = false;
  try {
    const onProgress = (v) => { if (exportStop) throw new Error('stopped'); prog.value = v; };
    const audioData = await renderSong(app.song.data, { system: app.system.id,
      hz: app.hz, loops: +$('exp-loops').value, fade: $('exp-fade').checked,
      // the mixer as you hear it: muted (or not soloed) voices are silent
      mix: $('exp-mixer').checked ? { gain: app.mixer.gain.map((g, v) => (app.mute[v] ? 0 : g)), pan: app.mixer.pan } : null,
      onProgress,
    });
    let blob;
    if (fmt === 'mp3') {
      $('exp-msg').textContent = 'Encoding MP3…';
      blob = await toMp3(audioData, { kbps: +$('exp-rate').value, onProgress });
    } else blob = toWav(audioData);
    prog.value = 1;
    app.exporting = false;
    if (exportStop || !dlgExport.open) { $('exp-msg').textContent = 'Stopped.'; return; }
    const secs = audioData.left.length / 44100;
    if (!await download(blob, `${base}.${fmt}`)) { $('exp-msg').textContent = 'Not saved.'; return; }
    const rs = Math.round(secs);
    $('exp-msg').textContent = `Done: ${Math.floor(rs / 60)}:${String(rs % 60).padStart(2, '0')}, ${audioData.right ? 'stereo' : 'mono'}, ${(blob.size / 1024).toFixed(0)} KB.`
      + (audioData.cut ? ` The song is longer than ${MAX_SECONDS / 60} minutes: it was cut there, with a fade.` : '');
  } catch (err) {
    $('exp-msg').textContent = exportStop ? 'Stopped.' : `Export failed: ${err.message}`;
  } finally {
    app.exporting = false;
    btn.disabled = false;
  }
});
let exportStop = false;
dlgExport.addEventListener('close', () => { if (app.exporting) { exportStop = true; showStatus('Export stopped'); } });
// a dialog's Cancel / Close button (not its submit button: Enter does the dialog's job)
document.querySelectorAll('dialog button[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close('cancel'); });

$('btn-help').onclick = () => $('dlg-help').showModal();
const helpFx = () => { $('help-fx').innerHTML = `<tr><th colspan="2">Effects (tracker)</th></tr>${FX.map(([c, n, d]) => `<tr><th>${c}</th><td><b>${n}</b> – ${d}${app.system.helpNotes?.[c] ?? ''}</td></tr>`).join('')}`; };

window.addEventListener('beforeunload', () => { saveUI(); saveNow(); });

// a change of zoom or screen density: draw the canvases again, sharp
(function watchDensity() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { renderAll(); watchDensity(); }, { once: true });
}());

// ---- the desktop app's menu, files opened from outside, and closing ----
let startNote = '';                     // the note shown at the start (a file changed elsewhere…)
if (desk) {
  document.documentElement.classList.add('desktop');
  // Edit menu: a text field's own command; else the tracker's or the piano
  // roll's (as with their Ctrl keys)
  const editCmd = (cmd) => {
    const el = document.activeElement;
    if (isTyping(el) && el.tagName !== 'SELECT') { desk.edit(cmd); return; }
    const dlg = document.querySelector('dialog[open]');
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed && sel.toString();
    // text selected on the page (song info, status, Help): copy that; not
    // in the tracker or the piano roll (their notes)
    const notes = el === grid || el?.id === 'pr-grid';
    if (cmd === 'copy' && text && !notes) { desk.edit('copy'); return; }
    if (dlg) {                                 // one of the page's dialogs: its text
      if (cmd === 'selectAll') sel?.selectAllChildren(dlg);
      return;
    }
    if (cmd === 'undo' || cmd === 'redo') { undoRedo(cmd === 'redo'); return; }
    const key = { cut: 'x', copy: 'c', paste: 'v', selectAll: 'a' }[cmd];
    (el && el !== document.body ? el : document).dispatchEvent(new KeyboardEvent('keydown', {
      key, code: `Key${key.toUpperCase()}`, ctrlKey: true, bubbles: true, cancelable: true,
    }));
  };
  const MENU = {
    new: () => $('btn-new').click(),
    open: openDialog,
    save: () => saveMTK(),
    saveAs: () => saveMTK(true),
    export: () => $('btn-export').click(),
    help: () => $('btn-help').click(),
    undo: () => editCmd('undo'),
    redo: () => editCmd('redo'),
    cut: () => editCmd('cut'),
    copy: () => editCmd('copy'),
    paste: () => editCmd('paste'),
    selectAll: () => editCmd('selectAll'),
  };
  // with one of the page's dialogs open, only editing and saving go on
  const EDIT = new Set(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']);
  const IN_DIALOG = new Set(['save', 'saveAs', ...EDIT]);
  // a question or a Save dialog is up: wait for it (a file opened from outside
  // meanwhile opens after it)
  // (and one of the page's dialogs: Export, a MIDI import)
  const whenFree = async (name) => {
    if (busy() || document.querySelector('dialog[open]')) showStatus(`${name} opens when you have finished here`, 6000);
    while (busy() || document.querySelector('dialog[open]')) await new Promise((r) => setTimeout(r, 150));
  };
  desk.onMenu((cmd) => {
    if ((app.saving || app.opening) && !EDIT.has(cmd)) return;   // a Save or Open dialog is up: that first
    if (app.exporting && !EDIT.has(cmd)) { showStatus('An export is being made: close its dialog to stop it', 6000); return; }
    if ((document.querySelector('dialog[open]') || app.asking) && !IN_DIALOG.has(cmd)) return;
    MENU[cmd]?.();
  });
  // a song double-clicked in the file manager, or given to a second launch
  desk.onOpenPath(async (path, more) => {
    await whenFree(fileName(path));
    if (!await confirmDiscard()) { showStatus(`${fileName(path)} was not opened`, 6000); return; }
    try {
      const f = await desk.readFile(path);
      moreNote(openBytes(f.data, f.name, new RegExp(`\\.(${songExtRe()})$`, 'i').test(f.name) ? f.path : null), f.name, more);
    } catch (err) { showStatus(`Could not open ${fileName(path)}: ${err.message}`, 8000); }
  });
  // a song file from outside that can't be opened (not a song, not on this computer)
  // (with the note from the start, if that is still shown)
  desk.onNotice((text) => showStatus(startNote ? `${startNote} · ${text}` : text, 10000));
  desk.onReleaseKeys(releaseEverything);
  desk.onAutosave(() => { commitField(); saveUI(); saveNow(); });
  // the zoom keys of every keyboard layout (Ctrl and =, + or − of the main
  // keys or the keypad; Ctrl+0 back to 100 %), also in dialogs
  window.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    const k = e.key, c = e.code;
    const z = k === '=' || k === '+' || c === 'NumpadAdd' ? 1 : k === '-' || k === '_' || c === 'NumpadSubtract' ? -1
      // (the keypad's 0 with NumLock off is Insert: Ctrl+Insert copies)
      : k === '0' || (c === 'Digit0' && k !== 'Insert') ? 0 : null;
    if (z === null) return;
    e.preventDefault();
    desk.zoom(z);
  }, true);
  // closing the window: offer to save first ("Don't Save" also drops the autosave)
  desk.onCloseRequest(async () => {
    if (app.exporting) { exportStop = true; dlgExport.close(); }   // an export being played: it stops
    if (busy()) {                  // a question, a Save or Open dialog, a file being written: that first
      showStatus(app.saving ? 'The window closes once the save is done' : 'The window closes once you have finished here', 8000);
      while (busy()) await new Promise((r) => setTimeout(r, 150));
    }
    app.asking = true;
    try {
      commitField();
      saveUI(); saveNow();
      if (!app.saved) {
        const r = await desk.askSave(songLabel());
        if (r === 'cancel' || (r === 'save' && !await saveMTK())) { desk.closeCancelled(); return; }
        if (r === 'discard') discardAutosave();
      }
      desk.close();
    } catch { desk.closeCancelled(); } finally { app.asking = false; }
  });
}

// ---------------------------------------------------------------------------
// start: the song and windows from last time, or the demo
// ---------------------------------------------------------------------------
(async () => {
  buildPiano();
  showSystem();
  const ui = restoreUI();
  if (ui?.mixer) {                     // older saves have 3 voices
    app.mixer.gain = app.mixer.gain.map((g, v) => ui.mixer.gain?.[v] ?? g);
    app.mixer.pan = app.mixer.pan.map((p, v) => ui.mixer.pan?.[v] ?? p);
  }
  app.scc = !!ui?.scc;
  if (app.system.rates.some((r) => r.hz === ui?.hz)) { app.hz = ui.hz; $('hz').value = String(ui.hz); }
  if (ui?.mode) app.mode = ui.mode;
  if (ui?.rollVoice != null) app.rollVoice = ui.rollVoice;
  let restored = restoreSong();
  let song, saved = true, rack = null, path = null, clean, note = '', keep = false;
  if (restored?.unknown) {             // a song of a system this version doesn't have (a newer version's)
    note = `The song from last time is for a system this version doesn't have (${restored.unknown}): it stays saved, for that version, until you change or open a song`;
    keep = true;
    restored = null;
  } else if (restored?.damaged) {
    note = 'The song from last time could not be read (its autosave is damaged): this is the demo song';
    restored = null;
  }
  let system = app.system;
  if (restored) { system = restored.system; song = restored.song; saved = restored.saved; path = restored.path; rack = ui?.rack?.length ? ui.rack : null; } else {
    try { song = await fetchSong(system.demo, system); } catch { song = system.newSong(); }
  }
  // the desktop: the song's file may have changed on disk since last time
  if (desk && path) {
    let disk = null;
    // ("Don't Save" goes back to the file as it is, or else drops the autosave:
    // not to the copy with the changes)
    if (!saved) clean = null;
    try { disk = await desk.lastFile(path, !saved); } catch { /* unreadable: as missing */ }
    const name = fileName(path);
    if (!disk) {
      note = `${name} is no longer where it was: this is the copy from last time`;
      saved = false;
    } else if (saved) {                     // nothing unsaved: the file as it is now
      let ok = true;
      try { song = system.songFromFile(new Uint8Array(disk.data)); clean = new Uint8Array(disk.data); } catch { ok = false; }
      if (!ok) {                            // damaged on disk: the copy from last time, as unsaved
        note = `${name} can no longer be read: this is the copy from last time (Save replaces the file)`;
        saved = false;
      } else if (disk.changed) {
        note = `${name} was changed elsewhere: opened as it is now`;
        rack = null;                        // its channel rack, not the one of the old copy
      }
    } else if (disk.changed) {
      note = `${name} was changed elsewhere since your last save: Save will ask before replacing it`;
      clean = new Uint8Array(disk.data);    // ("Don't Save": the file as it is now)
    } else clean = new Uint8Array(disk.data);
  }
  if (ui?.volume != null) { audio.volume = Math.min(1, Math.max(0, +ui.volume || 0)); $('volume').value = String(Math.round(audio.volume * 100)); }
  app.starting = false;                // (from now on the autosave keeps it)
  loadSong(song, null, rack, restored ? { system, scc: app.scc, path, saved, ...(clean !== undefined ? { clean } : {}) } : { system, keep });
  // the cursor's voice from last time (loading the song's system resets it)
  if (restored && ui) for (const k of ['ch', 'rollVoice']) if (Number.isInteger(ui[k]) && ui[k] >= 0 && ui[k] < voiceCount()) app[k] = ui[k];
  if (note) { showStatus(note, 10000); startNote = note; setTimeout(() => { startNote = ''; }, 10000); }
  desk?.ready();                        // now it can take files opened from outside
  setMode(app.mode);
  setView(ui?.view && ['rack', 'roll', 'tracker'].includes(ui.view) ? ui.view : 'rack');
  setInsUi(ui?.insUi);
  // the audio can only start after a click or key press
  const unlock = () => { audio.ensure().then(() => audio.ctx.resume()); };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
})();

// for tests
window.msxtrack = { app, audio, midi: midiMessage };
