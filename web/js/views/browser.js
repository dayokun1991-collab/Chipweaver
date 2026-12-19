// Browser: song settings, instruments, patterns and example songs.
import { MSX } from '../systems/msx.js';
import { MAXPAT, Song, INSSZ, SCCINS, I_SHAPE, I_NEXT, NSMP, I_LEN, I_LOOP, I_SPEED } from '../mtk.js';
import { PRESETS, CATEGORIES, presetBytes } from '../presets.js';
import {
  app, $, hex, edit, registerView, renderAll, setVal, insColor, patColor, jam, jamOff,
  loadSong, fetchSong, systemForFile, feature, previewVoice, previewNote, confirmDiscard, showStatus, songChanged, pushUndo, jamPreset, setScc, isSccIns, insLabel, esc, insChip, insBank, firstVoiceOf, insCss,
} from '../core.js';
import { setIns } from './instrument.js';
import { setChannelIns, addChannel } from './rack.js';

// the song's length, as the player plays it once through
function renderInfo() {
  const s = app.song, secs = Math.round(s.playFrames() / (app.system.rates.find((r) => r.hz === app.hz) || app.system.rates[0]).fps);
  $('song-info').textContent = `${s.length} position${s.length === 1 ? '' : 's'} · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} long`;
}

function render() {
  const s = app.song;
  setVal('song-name', s.name);
  setVal('song-speed', s.speed);
  setVal('song-rows', s.patlen);
  setVal('song-groove', s.groove.join(' '));
  $('song-scc').checked = app.scc;
  renderInfo();
  renderInsList();
  renderPatList();
  renderLibrary();
}

function renderInsList() {
  const bank = insBank(app.ins);
  // a button per instrument bank of the chips shown (the MSX's SCC: while it is on)
  const sys = app.system, chips = Object.values(sys.chips).filter((c) => !c.optional || app.scc);
  const banks = [...new Set(chips.map((c) => c.bank))].sort((a, b) => Math.min(...chips.filter((c) => c.bank === a).flatMap((c) => c.voices)) - Math.min(...chips.filter((c) => c.bank === b).flatMap((c) => c.voices)));
  const el = $('ins-bank'), key = `${sys.id}:${banks}`;
  el.hidden = banks.length < 2;
  if (el.dataset.key !== key) {
    el.dataset.key = key;
    el.innerHTML = banks.map((b) => {
      const cs = chips.filter((c) => c.bank === b), vs = cs.flatMap((c) => c.voices).sort((x, y) => x - y);
      // the voices as runs: "A–C H–N"
      const runs = [];
      for (const v of vs) { const r = runs.at(-1); if (r && v === r.at(-1) + 1) r.push(v); else runs.push([v]); }
      const range = runs.map((r) => (r.length > 2 ? `${sys.voiceNames[r[0]]}–${sys.voiceNames[r.at(-1)]}` : r.map((v) => sys.voiceNames[v]).join(' '))).join(' ');
      return `<button role="radio" data-bank="${b}" title="Instruments for the ${esc(cs.map((c) => c.name).join(', '))} voices ${range}">${esc(sys.bankLabel?.[b] ?? cs[0].label)} ${range}</button>`;
    }).join('');
  }
  document.querySelectorAll('#ins-bank [data-bank]').forEach((b) => b.setAttribute('aria-checked', +b.dataset.bank === bank));
  let h = '';
  for (let k = 1; k < 16; k++) {
    const i = bank + k;
    h += `<button role="option" aria-selected="${i === app.ins}" class="${i === app.ins ? 'sel' : ''}${insCss(i)}" data-i="${i}" tabindex="${i === app.ins || !(app.ins > bank && app.ins < bank + 16) && k === 1 ? 0 : -1}" style="--c:${insColor(i)}" aria-label="${hex(k, 1)}: ${esc(app.song.insName(i)) || 'unnamed'}"><b>${hex(k, 1)}</b>${esc(app.song.insName(i)) || '&nbsp;'}</button>`;
  }
  $('ins-list').innerHTML = h;
}
$('ins-bank').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bank]');
  if (b) setIns(+b.dataset.bank + (app.ins & 15 || 1));
});
$('song-scc').addEventListener('change', (e) => {
  if (!e.target.checked && app.song.usesScc()) {
    e.target.checked = true;
    showStatus('The song has notes on voices D–H: clear them first to switch the SCC off');
    return;
  }
  setScc(e.target.checked);
  showStatus(e.target.checked ? 'SCC voices D–H are on: they have their own instruments (SCC tab)' : 'SCC voices off');
});

function renderPatList() {
  const s = app.song;
  const uses = new Array(MAXPAT).fill(0);
  for (let i = 0; i < s.length; i++) uses[s.order(i)]++;
  // the patterns that hold something or are used, plus the next free one
  let h = '';
  for (let p = 0; p < MAXPAT; p++) {
    const empty = s.patternEmpty(p);
    if (empty && !uses[p] && p !== app.pat) continue;
    h += `<button role="option" aria-selected="${p === app.pat}" class="${p === app.pat ? 'sel' : ''}" data-p="${p}" tabindex="${p === app.pat ? 0 : -1}" aria-label="Pattern ${hex(p)}, ${uses[p] ? `used ${uses[p]} times` : 'not in the playlist'}${empty ? ', empty' : ''}" style="--c:${patColor(p)}" title="${uses[p] ? `used ${uses[p]}× in the playlist` : 'not in the playlist'}${empty ? ', empty' : ''}">Pattern ${hex(p)}<small>${uses[p] ? `×${uses[p]}` : '–'}</small></button>`;
  }
  $('pat-list').innerHTML = h;
}

let dragged = false;
$('ins-list').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || dragged) return;
  setIns(+b.dataset.i);
});

// Press an instrument to hear it. Drag it onto a channel rack line to give
// that line this instrument, or onto the rack's empty space to add a line.
$('ins-list').addEventListener('pointerdown', (e) => {
  const b = e.target.closest('button');
  if (!b || e.button !== 0) return;
  const i = +b.dataset.i, x0 = e.clientX, y0 = e.clientY;
  dragged = false;
  const pv = previewVoice(i);                     // (an SCC instrument plays on voice D)
  jam(previewNote(), pv, 0xff, i);   // a short preview, like clicking a sample in FL
  let ghost = null, target = null;
  const mark = (el, cls) => {
    document.querySelectorAll('.drop-line, .drop-add').forEach((x) => x.classList.remove('drop-line', 'drop-add'));
    if (el) el.classList.add(cls);
  };
  const find = (x, y) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest('#tab-rack') && app.view !== 'rack') { $('tab-rack').click(); return null; }
    const row = el.closest('.rk-row');
    if (row) return { row: +row.dataset.i, el: row, cls: 'drop-line' };
    const rack = el.closest('#view-rack');
    if (rack && !rack.hidden) return { row: -1, el: $('rk-rows'), cls: 'drop-add' };
    return null;
  };
  const move = (ev) => {
    if (!dragged && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
    if (!dragged) {
      dragged = true;
      jamOff(pv);
      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.textContent = `♪ ${app.song.insName(i) || `Instrument ${hex(i, 1)}`}`;
      ghost.style.setProperty('--c', insColor(i));
      document.body.appendChild(ghost);
      document.body.classList.add('dragging-ins');
    }
    ghost.style.left = `${ev.clientX + 12}px`;
    ghost.style.top = `${ev.clientY + 10}px`;
    target = find(ev.clientX, ev.clientY);
    mark(target?.el, target?.cls);
    if (target) ghost.dataset.hint = target.row >= 0 ? (ev.shiftKey ? 'swap-all' : 'swap') : 'add';
    else delete ghost.dataset.hint;
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    jamOff(pv);
    if (!dragged) return;
    ghost.remove();
    document.body.classList.remove('dragging-ins');
    mark(null);
    if (target?.row >= 0) setChannelIns(target.row, i, ev.shiftKey);   // Shift: in every pattern
    else if (target) addChannel(i);
    setTimeout(() => { dragged = false; }, 0);   // ignore the click that ends the drag
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

// the lists are listboxes: one tab stop, arrow keys move and pick
function listKeys(list, pick) {
  list.addEventListener('keydown', (e) => {
    const bs = [...list.querySelectorAll('button')], at = bs.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: bs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation();
    const b = bs[Math.max(0, Math.min(bs.length - 1, to))];
    pick(b);
    list.querySelector(`[${b.dataset.i ? 'data-i' : 'data-p'}="${b.dataset.i ?? b.dataset.p}"]`)?.focus();
  });
}
listKeys($('ins-list'), (b) => setIns(+b.dataset.i));
listKeys($('pat-list'), (b) => { app.pat = +b.dataset.p; renderAll(); });

$('pat-list').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  app.pat = +b.dataset.p;
  renderAll();
});

// the example songs: the system's demo, its own songs (tools/make_songs.mjs)
// and, where MSX songs play, the two MSX songs
const MSX_SONGS = [['neon_run.mtk', 'Neon Run'], ['pixel_sunrise.mtk', 'Pixel Sunrise']];
function renderSongs() {
  const own = app.system.songs || [];
  $('songs-list').innerHTML = '<button data-song="" title="The demo song of this system">Demo tune</button>'
    + own.map(([file, title, about]) => `<button data-song="${esc(file)}" title="${esc(about)}">${esc(title)}</button>`).join('')
    + (feature('msxsongs') ? MSX_SONGS.map(([file, title]) => `<button data-song="${file}" data-msx="1" title="An MSX song">${title}</button>`).join('') : '');
}
$('songs-list').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b || !await confirmDiscard()) return;
  // Demo tune: this system's own demo; the MSX songs on another system
  // switch to the MSX, and the status says so (the same rule as Open: in the
  // AY machines an MSX song without SCC stays)
  const own = !b.dataset.song;
  try {
    if (own) { loadSong(await fetchSong(app.system.demo), `${b.textContent} loaded`); return; }
    const r = await fetch(new URL(`../../songs/${b.dataset.song}`, import.meta.url));
    if (!r.ok) throw new Error(`Could not load ${b.dataset.song}`);
    const bytes = new Uint8Array(await r.arrayBuffer()), system = systemForFile(bytes, b.dataset.song) || MSX;
    loadSong(system.songFromFile(bytes), `${b.textContent} loaded${system !== app.system ? ` (${/^(A|E|I|O|U|MSX|NES)/.test(system.name) ? 'an' : 'a'} ${system.name} song: the system is now ${system.name})` : ''}`, null, { system });
  } catch (err) { showStatus(err.message); }
});

// a number field: one undo step per real change, and it shows the value kept
function numInput(id, key) {
  const el = $(id);
  el.addEventListener('change', () => {
    const v = parseInt(el.value, 10);
    if (!Number.isNaN(v)) edit(() => { const old = app.song[key]; app.song[key] = v; return app.song[key] !== old; }, false);
    el.value = app.song[key];
    renderAll();
  });
}
numInput('song-speed', 'speed');

// groove: ticks per row taking turns, e.g. "8 4" for swing (empty = off)
$('song-groove').addEventListener('change', (e) => {
  const list = e.target.value.trim() ? e.target.value.trim().split(/[\s,]+/).map(Number) : [];
  if (list.some((v) => !Number.isInteger(v) || v < 1 || v > 31) || list.length > 8) {
    showStatus('Groove: up to 8 numbers from 1 to 31, e.g. 8 4 for swing');
  } else {
    edit(() => {
      const old = app.song.groove.join(' ');
      app.song.groove = list;
      return app.song.groove.join(' ') !== old;
    });
    if (list.length) showStatus(`Groove ${list.join(' ')}: rows take turns at ${list.join(', ')} frames (an Fxx effect switches back to a plain speed)`);
  }
  e.target.value = app.song.groove.join(' ');
  renderAll();
});
numInput('song-rows', 'patlen');

// the song name: typing it is one undo step, not one per letter
let nameBefore = null;
$('song-name').addEventListener('focus', () => { nameBefore = app.song.data.slice(); });
$('song-name').addEventListener('input', (e) => { app.song.name = e.target.value; songChanged(); });
$('song-name').addEventListener('blur', () => {
  if (nameBefore && nameBefore.some((b, i) => b !== app.song.data[i])) { pushUndo(nameBefore); renderAll(); }
  nameBefore = null;
});

// ---- the sound library: ready-made sounds, and the instruments of another .MTK ----
const LIB_SOUNDS = PRESETS.map((p) => ({ name: p.name, cat: p.cat, bytes: presetBytes(p) }));
const lib = { cat: CATEGORIES[0], sel: -1, file: null, fileSounds: [] };
const libSounds = () => (lib.cat === 'file' ? lib.fileSounds : LIB_SOUNDS.filter((p) => p.cat === lib.cat));

function renderLibrary() {
  const cats = CATEGORIES.map((c) => [c, c]);
  if (lib.file) cats.push(['file', lib.file]);
  $('lib-cats').innerHTML = cats.map(([k, label]) =>
    `<button aria-pressed="${k === lib.cat}" data-cat="${k}">${label}</button>`).join('');
  $('lib-list').innerHTML = libSounds().map((p, k) =>
    `<div class="lib-item${k === lib.sel ? ' sel' : ''}" role="option" aria-selected="${k === lib.sel}">` +
    `<button data-k="${k}" title="Click to hear it">${p.name}</button>` +
    `<button class="lib-use" data-use="${k}" title="Put this sound in instrument ${hex(app.ins, 1)}">Use</button></div>`).join('');
  $('lib-target').textContent = isSccIns(app.ins) ? 'a PSG instrument (select one)' : `${insLabel(app.ins)} ${app.song.insName(app.ins) || ''}`.trim();
}

// a slot for a sample brought from another song: the same sample if the song
// has it, else a slot no sample and no instrument uses (-1: none free)
const sampleSlot = (vals) => app.song.sampleSlot(vals);

function useSound(p) {
  if (isSccIns(app.ins)) { showStatus('Library sounds are PSG instruments: select a PSG instrument (A–C) first'); return; }
  const o = app.song.insOffset(app.ins);
  const bytes = p.bytes.slice(0, INSSZ);
  const notes = [];
  let smp = app.song.data[o + I_SHAPE] & 0xf0, slot = 0;
  if (p.cat === 'file') {
    // a sound from another song: its chain pointed at that song's instruments
    if (bytes[I_NEXT]) { bytes[I_NEXT] = 0; notes.push('its "then play" chain is left out'); }
    // and its sample drum comes with it
    smp = 0;
    if (p.sample) {
      slot = sampleSlot(p.sample);
      if (slot > 0) { smp = slot << 4; notes.push(`its sample drum is sample ${slot}`); }
      else notes.push('its sample drum is left out: all 15 sample slots are in use');
    }
  } else if (smp) notes.push(`it keeps sample drum ${smp >> 4}`);   // the instrument's own sample stays
  bytes[I_SHAPE] = (bytes[I_SHAPE] & 15) | smp;
  const changed = edit(() => {
    const same = bytes.every((b, i) => b === app.song.data[o + i]) && !(slot > 0 && !app.song.sampleLength(slot));
    if (same) return false;
    if (slot > 0 && !app.song.sampleLength(slot)) app.song.setSample(slot, p.sample);
    app.song.data.set(bytes, o);
    return true;
  });
  showStatus(changed ? `${p.name} is now instrument ${hex(app.ins, 1)}${notes.length ? ` (${notes.join('; ')})` : ''} – Ctrl+Z brings the old sound back`
    : `Instrument ${hex(app.ins, 1)} already is ${p.name}`);
}

$('lib-cats').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  lib.cat = b.dataset.cat; lib.sel = -1;
  renderLibrary();
});
$('lib-list').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const list = libSounds();
  if (b.dataset.use != null) { useSound(list[+b.dataset.use]); return; }
  lib.sel = +b.dataset.k;
  const snd = list[lib.sel];
  // a sound from another song plays with its own sample drum (or none), not this song's
  let bytes = snd.bytes, sample = null;
  if (snd.cat === 'file') {
    bytes = snd.bytes.slice();
    bytes[I_NEXT] = 0;
    if (snd.sample) {
      const data = new Uint8Array((snd.sample.length + 1) >> 1);
      snd.sample.forEach((v, i) => { data[i >> 1] |= (v & 15) << (i & 1 ? 0 : 4); });
      sample = { len: snd.sample.length, data };
    } else bytes[I_SHAPE] &= 15;
  }
  // play the whole sound: a looping one for about two seconds
  const len = bytes[I_LEN] || 1, spd = bytes[I_SPEED] || 1;
  const cut = bytes[I_LOOP] < len ? 120 : Math.min(254, len * spd + 2);
  jamPreset(bytes, previewNote(), 0, cut, sample);
  // mark it in place: rebuilding the list would break a double-click
  document.querySelectorAll('#lib-list .lib-item').forEach((el, k) => {
    el.classList.toggle('sel', k === lib.sel);
    el.setAttribute('aria-selected', k === lib.sel);
  });
});
$('lib-list').addEventListener('dblclick', (e) => {
  const b = e.target.closest('button[data-k]');
  if (b) useSound(libSounds()[+b.dataset.k]);
});
$('lib-file-btn').addEventListener('click', () => $('lib-file').click());
$('lib-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) await loadLibraryFile(await f.arrayBuffer(), f.name);
});

// show the instruments of another song in the library (it does not load that song)
export function loadLibraryFile(buf, fileName) {
  let s;
  // (an MSX song, or a song of this system: the ZX, CPC and ST keep their PSG sounds in the same place)
  const b = new Uint8Array(buf);
  try { s = app.system.fileExt !== 'mtk' && app.system.isSongFile?.(b) ? app.system.songFromFile(b) : Song.fromMTK(buf); } catch (err) { showStatus(err.message); return 0; }
  lib.fileSounds = [];
  for (let i = 1; i < 16; i++) {
    const bytes = s.data.slice(s.insOffset(i), s.insOffset(i) + INSSZ);
    const name = s.insName(i);
    // skip slots nobody has touched: no name and silent steps
    if (!name && !bytes.some((b, k) => k >= 16 && b)) continue;
    const k = bytes[I_SHAPE] >> 4, sample = k && s.sampleLength(k) ? s.getSample(k) : null;
    lib.fileSounds.push({ name: name || `INSTR ${hex(i, 1)}`, cat: 'file', bytes, sample });
  }
  lib.file = fileName.replace(/\.[a-z]{3}$/i, '').slice(0, 14).toUpperCase() || 'FILE';
  lib.cat = 'file'; lib.sel = -1;
  renderLibrary();
  showStatus(`${lib.fileSounds.length} sounds from ${fileName} – click to hear, Use to put one in instrument ${hex(app.ins, 1)}`);
  return lib.fileSounds.length;
}

renderSongs();
registerView({ render, onSystem: renderSongs, onSongChanged: renderInfo, onInsChanged: () => { renderInsList(); renderLibrary(); } });
