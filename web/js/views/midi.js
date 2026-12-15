// MIDI: play and record from a MIDI keyboard (Web MIDI), and import .mid
// files onto the three MSX voices.
import { MSX } from '../systems/msx.js';
import { NOTE_OFF, SCCINS, Song, clamp } from '../mtk.js';
import { sccDefaults } from '../sccdefaults.js';
import { parseMidi, midiToSong, defaultVoices, fromMidiNote } from '../midifile.js';
import { app, $, hex, edit, jam, jamOff, loadSong, showStatus, esc, updateTitle, fetchSong } from '../core.js';
import { enterNote } from './tracker.js';

// ---------------------------------------------------------------------------
// a MIDI keyboard
// ---------------------------------------------------------------------------
let voiceOf = () => 0;                 // the voice the keys play (set by app.js)
const held = new Map();                // MIDI note -> { voice, note, pat, row }

export function setMidiVoice(fn) { voiceOf = fn; }

// one MIDI message (also used by the tests)
export function midiMessage(data) {
  const [st, d1, d2] = data;
  const kind = st & 0xf0;
  if (kind === 0x90 && d2 > 0) noteOn(d1);
  else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) noteOff(d1);
}

function noteOn(m) {
  const note = fromMidiNote(m);
  if (note < 1 || note > 96) return;
  const v = voiceOf();
  const h = { voice: v, note, pat: -1, row: -1 };
  held.set(m, h);
  jam(note, v);
  if (!app.rec) return;
  if (app.playing && app.playRow >= 0) {
    // live recording: the note goes on the row that is playing
    h.pat = app.playPat; h.row = app.playRow;
    edit(() => app.song.setCell(h.pat, h.row, v, { ...app.song.getCell(h.pat, h.row, v), note, ins: app.ins }));
  } else if (app.view === 'tracker') {
    enterNote(note);                    // step recording at the cursor
  }
}

function noteOff(m) {
  const h = held.get(m);
  if (!h) return;
  held.delete(m);
  if (![...held.values()].some((x) => x.voice === h.voice)) jamOff(h.voice);
  // a recorded note ends where the key is let go (if nothing is there, and
  // no other note started on the voice in between: that one already ended it)
  if (h.row < 0 || !app.playing) return;
  const s = app.song, pat = app.playPat, row = app.playRow;
  if (pat === h.pat) {
    if (row <= h.row) return;
    for (let r = h.row + 1; r < row; r++) if (s.getCell(h.pat, r, h.voice).note) return;
  } else {
    // held into the next pattern: the note-off goes there, at the key's release
    for (let r = h.row + 1; r < s.patlen; r++) if (s.getCell(h.pat, r, h.voice).note) return;
    for (let r = 0; r < row; r++) if (s.getCell(pat, r, h.voice).note) return;
  }
  const c = s.getCell(pat, row, h.voice);
  if (!c.note) edit(() => s.setCell(pat, row, h.voice, { ...c, note: NOTE_OFF }));
}

let access = null;
async function connect() {
  if (!navigator.requestMIDIAccess) { showStatus('This browser has no Web MIDI (try Chrome or Edge)'); return; }
  try {
    access = access || await navigator.requestMIDIAccess();
  } catch (err) {
    showStatus(err?.name === 'NotAllowedError' || err?.name === 'SecurityError'
      ? 'MIDI access was not allowed'
      : `MIDI is not available on this computer${err?.message ? ` (${err.message})` : ''}`, 6000);
    return;
  }
  const hook = () => {
    let n = 0;
    for (const input of access.inputs.values()) { input.onmidimessage = (e) => midiMessage(e.data); n++; }
    $('btn-midi').classList.toggle('on', n > 0);
    $('btn-midi').setAttribute('aria-pressed', n > 0);
    return n;
  };
  access.onstatechange = hook;
  const n = hook();
  showStatus(n ? `MIDI: ${n} keyboard${n > 1 ? 's' : ''} connected – play to hear, REC + play to record`
    : 'MIDI: no keyboard found – plug one in');
}
$('btn-midi').onclick = connect;

// ---------------------------------------------------------------------------
// importing a .mid file
// ---------------------------------------------------------------------------
const dlg = $('dlg-midi');
let parsed = null, fileName = '', sccNames = null, base = null, ayStay = false;
// the sounds the dialog lists are those of the song the import builds on
const insName = (i, scc) => (scc ? sccNames : base).insName((scc ? SCCINS : 0) + i);

const NOTE_NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];
// a MIDI note as the tracker will write it (notes outside C-1..B-8 are moved into it)
const midiName = (m) => { const n = fromMidiNote(m); return n < 1 ? 'below C-1' : n > 96 ? 'above B-8' : `${NOTE_NAMES[(n - 1) % 12]}${Math.floor((n - 1) / 12) + 1}`; };
const findIns = (re, fallback) => {
  for (let i = 1; i < 16; i++) if (re.test(base.insName(i))) return i;
  return fallback;
};
const findScc = (re, fallback) => {
  for (let i = 1; i < 16; i++) if (re.test(sccNames.insName(SCCINS + i))) return i;
  return fallback;
};

// the song the import builds on: the open one when it is an MSX song (MSX
// itself, or the AY machines, which share its layout); otherwise a new MSX
// song, since the import makes an MSX song
const msxLike = () => app.song.data.length === MSX.newSong().data.length && ['msx', 'zx', 'cpc', 'atarist'].includes(app.system.id);

export async function openMidiImport(buf, name) {
  parsed = parseMidi(buf);
  if (!parsed.notes.length) throw new Error('The MIDI file has no notes');
  fileName = name.replace(/\.(midi?|rmi)$/i, '');
  base = app.song;
  if (!msxLike()) {
    try { base = await fetchSong('new.mtk', MSX); } catch { base = MSX.newSong(); sccDefaults(base); }
  }
  // the AY machines have voices A-C only: the import stays in that machine
  ayStay = app.system.id !== 'msx' && msxLike();
  const nv = ayStay ? 3 : 8;
  const voices = defaultVoices(parsed.groups);
  for (const g of parsed.groups) if ((g.drums && voices[g.key] >= 3) || voices[g.key] >= nv) delete voices[g.key];
  // the SCC sound names: the song's own, or the starting ones it will get
  sccNames = base;
  if (!base.hasSccSounds()) { sccNames = new Song(base.data.slice()); sccDefaults(sccNames); }
  // voices D-H are the SCC voices (the song gets them if a track goes there);
  // drums are PSG noise, so they go on A-C only
  const opts = (sel, drums) => [...'ABCDEFGH'].map((l, i) => `Voice ${l}${i >= 3 ? ' (SCC)' : ''}`).concat('— leave out')
    .map((t, i) => ((drums || ayStay) && i >= 3 && i < 8 ? '' : `<option value="${i}"${i === sel ? ' selected' : ''}>${t}</option>`)).join('');
  // a sound for each track: one of the same name (MSXTRACK's own files),
  // else the bass for low parts and a lead for the others
  const lead = findIns(/PLUCK|LEAD|SQUARE/, 1), bass = findIns(/^BASS/, 3);
  const sLead = findScc(/LEAD|BELL|SQUARE|PIANO/, 1), sBass = findScc(/BASS/, 2);
  const soundFor = (g) => {
    const named = g.name.replace(/^[A-H] /, '').toUpperCase();
    const bank = /^[D-H] /.test(g.name) ? SCCINS : 0;     // an SCC track: the SCC sound's number
    for (let i = 1; i < 16; i++) if (named && insName(i, bank) === named) return i;
    const scc = (voices[g.key] ?? 8) >= 3 && (voices[g.key] ?? 8) < 8;
    return g.hi < 60 ? (scc ? sBass : bass) : (scc ? sLead : lead);
  };
  // the names of the bank the track's voice plays: PSG for A-C, SCC for D-H
  const insOpts = (sel, scc) => Array.from({ length: 15 }, (_, k) => k + 1)
    .map((i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${scc ? 'S' : ''}${hex(i, 1)} ${esc(insName(i, scc))}</option>`).join('');
  $('mi-groups').innerHTML = `<tr><th>Track</th><th>Notes</th><th>Range</th><th>Voice</th><th>Sound</th></tr>${parsed.groups.map((g) => {
    const nm = esc(g.name || `Track ${g.track + 1}`);
    return `<tr><td>${nm} <small>ch ${g.ch + 1}${g.drums ? ' · drums' : ''}</small></td>
      <td>${g.count}</td><td>${g.drums ? '' : `${midiName(g.lo)}–${midiName(g.hi)}`}</td>
      <td><select data-g="${g.key}" aria-label="Voice for ${nm}">${opts(voices[g.key] ?? 8, g.drums)}</select></td>
      <td>${g.drums ? '<small>kick, snare, hi-hat</small>' : `<select data-s="${g.key}" aria-label="Sound for ${nm}">${insOpts(soundFor(g), (voices[g.key] ?? 8) >= 3 && (voices[g.key] ?? 8) < 8)}</select>`}</td></tr>`;
  }).join('')}`;
  const nt = parsed.tempos.length - 1;
  $('mi-bpm').textContent = `${Math.round(60e6 / parsed.tempo)} BPM${nt ? ` (and ${nt} tempo change${nt > 1 ? 's' : ''}, written as Fxx)` : ''}`;
  $('mi-msg').textContent = parsed.truncated ? 'This file is cut short: the notes after the cut are missing.' : '';
  dlg.showModal();
}

// a track moved between A-C and D-H: its sound list shows that bank's names
$('mi-groups').addEventListener('change', (e) => {
  const v = e.target.closest('[data-g]');
  if (!v) return;
  const s = $('mi-groups').querySelector(`[data-s="${CSS.escape(v.dataset.g)}"]`);
  if (!s) return;
  const scc = +v.value >= 3 && +v.value < 8;
  [...s.options].forEach((o) => { const i = +o.value; o.textContent = `${scc ? 'S' : ''}${hex(i, 1)} ${insName(i, scc)}`; });
});

$('mi-go').addEventListener('click', async (e) => {
  e.preventDefault();
  const voices = {};
  dlg.querySelectorAll('[data-g]').forEach((s) => { if (+s.value < 8) voices[s.dataset.g] = +s.value; });
  if (!Object.keys(voices).length) { $('mi-msg').textContent = 'Choose a voice for at least one track.'; return; }
  const sounds = {};
  dlg.querySelectorAll('[data-s]').forEach((s) => { sounds[s.dataset.s] = +s.value; });
  const rackNote = (i, n) => (base === app.song ? app.rack.find((c) => c.ins === i)?.note : 0) || n;
  const kick = findIns(/KICK/, 6), snare = findIns(/SNARE/, 7), hat = findIns(/HAT/, 8);
  const drums = [{ ins: kick, note: rackNote(kick, 25) }, { ins: snare, note: rackNote(snare, 37) }, { ins: hat, note: rackNote(hat, 61) }];
  const { song, cut, clamped } = midiToSong(parsed, {
    voices, sounds, drums, base, hz: app.hz,
    rowsPerBeat: +$('mi-rows').value, transpose: clamp(+$('mi-tr').value || 0, -48, 48), name: ((parsed.groups.every((g) => /^[A-L] /.test(g.name)) && parsed.title) || fileName).toUpperCase(),   // MSXTRACK's own files keep the song name
  });
  dlg.close();
  const parts = [`Imported ${fileName}: ${song.length} position${song.length === 1 ? '' : 's'}`];
  if (cut) parts.push(`the last ${cut} rows did not fit`);
  if (clamped) parts.push(`${clamped} note${clamped === 1 ? '' : 's'} outside C-1..B-8 moved into it`);
  if (parsed.truncated) parts.push('the file was cut short');
  // (an MSX song; in an AY machine, a song of that machine)
  if (!ayStay && app.system !== MSX) parts.push('it is an MSX song: the system is now MSX');
  loadSong(ayStay ? app.system.songFromFile(song.toMTK({ sounds: true })) : song, parts.join('; ').trim(), null, { saved: false, system: ayStay ? app.system : MSX });
  updateTitle();
});

