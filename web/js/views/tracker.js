// Tracker window: the cartridge's pattern editor, with the same keys.
import { noteName, NOTE_OFF, clamp } from '../mtk.js';
import { FX, COL_HINTS, JAM_HINT } from '../hints.js';
import {
  app, $, hex, PIANO, edit, registerView, showStatus, jam, jamOff, voiceCount, insForVoice, voiceName, voiceCss, chipOf, insChip, chipLabel, chipVoices, voiceIns, silentOn,
  play, stop, insLabel, selectIns, keyOf, punctOf, feature, setScc } from '../core.js';

const grid = $('grid');
const EMPTY = { note: 0, ins: 0, vol: null, fx: null, param: 0 };

// an effect column: command and parameter (cols k, k+1, k+2)
function fxHTML(fx, param, k, cls) {
  if (fx == null) return `<span class="f e" data-col="${k}">.</span><span class="f e" data-col="${k + 1}">.</span><span class="f e" data-col="${k + 2}">.</span>`;
  const p = hex(param);
  return `<span class="f ${cls}" data-col="${k}">${hex(fx, 1)}</span><span class="f ${cls}" data-col="${k + 1}">${p[0]}</span><span class="f ${cls}" data-col="${k + 2}">${p[1]}</span>`;
}

function cellHTML(c, f2) {
  const n = c.note ? `<span class="f n" data-col="0">${noteName(c.note)}</span>` : '<span class="f e" data-col="0">---</span>';
  const i = c.ins ? `<span class="f i" data-col="1">${hex(c.ins & 15, 1)}</span>` : '<span class="f e" data-col="1">.</span>';
  const v = c.vol != null ? `<span class="f v" data-col="2">${hex(c.vol, 1)}</span>` : '<span class="f e" data-col="2">.</span>';
  let x;
  if (c.fx != null) {
    const p = hex(c.param);
    x = `<span class="f x" data-col="3">${hex(c.fx, 1)}</span><span class="f x" data-col="4">${p[0]}</span><span class="f x" data-col="5">${p[1]}</span>`;
  } else x = '<span class="f e" data-col="3">.</span><span class="f e" data-col="4">.</span><span class="f e" data-col="5">.</span>';
  return `${n} ${i}${v} <span>${x}</span>${f2 ? ` <span class="fx2">${fxHTML(f2.fx, f2.param, 6, 'x2')}</span>` : ''}`;
}

// the last column of a voice (on the MSX the SCC voices have one effect column)
const lastCol = (ch) => app.system.lastColumn(ch);

function rowHTML(r) {
  let h = `<span class="rn">${hex(r)}</span>`;
  for (let ch = 0; ch < voiceCount(); ch++) {
    const fx2 = lastCol(ch) > 5;
    h += `<span class="cell${voiceCss(ch)}" data-ch="${ch}">${cellHTML(app.song.getCell(app.pat, r, ch), fx2 ? app.song.getFx2(app.pat, r, ch) : null)}</span>`;
  }
  return h;
}

function renderHead() {
  let h = '<span class="rn"></span>';
  for (let ch = 0; ch < voiceCount(); ch++) {
    // (the first voice of a chip after the first: the chip's name)
    const tag = voiceCss(ch) && chipVoices(chipOf(ch))[0] === ch ? `<small>${chipLabel(chipOf(ch))}</small>` : '';
    h += `<div class="ch${voiceCss(ch)}" data-ch="${ch}"><span>${voiceName(ch)}</span>${tag}<meter min="0" max="16" value="0"></meter></div>`;
  }
  $('chan-head').innerHTML = h;
  // more than 3 voices: each as wide as its columns, scrolling sideways (the MSX with the SCC)
  const n = voiceCount(), view = $('view-tracker');
  view.classList.toggle('scc-on', n > 3);
  view.style.setProperty('--voices', n);
  view.style.setProperty('--wide', Array.from({ length: n }, (_, v) => (lastCol(v) > 5 ? '18.5ch' : '12.5ch')).join(' '));
}

function render() {
  if (app.view !== 'tracker') return;
  if (app.ch >= voiceCount()) app.ch = 0;
  if (app.col > lastCol(app.ch)) app.col = 0;
  renderHead();
  const len = app.song.patlen;
  let h = '';
  for (let r = 0; r < len; r++) h += `<div class="prow${r % 4 === 0 ? ' beat' : ''}" data-row="${r}">${rowHTML(r)}</div>`;
  grid.innerHTML = h;
  updateCursor(false);
  onPos();
}

function renderRow(r) {
  const el = grid.querySelector(`.prow[data-row="${r}"]`);
  if (el) el.innerHTML = rowHTML(r);
}

// the SCC voices play the SCC instruments and A-C the PSG ones: moving the cursor
// to the other kind of voice selects the instrument with the same number there
let lastCh = -1;
function matchBank() {
  if (app.ch === lastCh) return;       // only when the cursor goes to another voice
  lastCh = app.ch;
  if (!app.ins || chipOf(app.ch) === insChip(app.ins)) return;
  const to = insForVoice(app.ins, app.ch);
  if (to === app.ins) return;          // (the same bank: the Neo Geo's SSG and sample voices)
  selectIns(to);
  const name = app.song.insName(app.ins);
  showStatus(`Voice ${voiceName(app.ch)} plays ${chipLabel(insChip(app.ins))} instrument ${insLabel(app.ins)}${name ? ` (${name})` : ''}`);
}

function updateCursor(scroll = true) {
  matchBank();
  grid.querySelectorAll('.prow.cur').forEach((e) => e.classList.remove('cur'));
  grid.querySelectorAll('.f.cur').forEach((e) => e.classList.remove('cur'));
  const row = grid.querySelector(`.prow[data-row="${app.row}"]`);
  if (row) {
    row.classList.add('cur');
    const f = row.querySelector(`.cell[data-ch="${app.ch}"] .f[data-col="${app.col}"]`);
    if (f) f.classList.add('cur');
    // a screen reader hears where the cursor is and what is there
    if (document.activeElement === grid) {
      const cell = row.querySelector(`.cell[data-ch="${app.ch}"]`);
      const say = `Row ${hex(app.row, 2)}, voice ${voiceName(app.ch)}: ${(cell?.textContent || '').replace(/[.·-]+/g, ' ').trim() || 'empty'}`;
      if ($('trk-say').textContent !== say) $('trk-say').textContent = say;
    }
    if (scroll) {
      // offsetTop is measured from the page, not from the grid: use the boxes
      const top = row.getBoundingClientRect().top - grid.getBoundingClientRect().top + grid.scrollTop;
      grid.scrollTop = Math.max(0, top - grid.clientHeight / 2 + row.offsetHeight / 2);
      // with 8 voices the grid is wider than the window: keep the cursor in view
      // (the whole voice when it fits, so its other columns show too; then the field)
      const sc = $('trk-scroll'), left = row.querySelector('.rn').getBoundingClientRect().width + 12;
      for (const cell of [row.querySelector(`.cell[data-ch="${app.ch}"]`), f || row]) {
        if (!cell) continue;
        const sr = sc.getBoundingClientRect(), cr = cell.getBoundingClientRect();
        if (cr.left < sr.left + left) sc.scrollLeft -= sr.left + left - cr.left + 8;
        else if (cr.right > sr.right) sc.scrollLeft += Math.min(cr.right - sr.right + 8, cr.left - sr.left - left);
      }
    }
  }
  updateHint();
}

function onPos() {
  if (app.view !== 'tracker') return;
  grid.querySelectorAll('.prow.play').forEach((e) => e.classList.remove('play'));
  if (app.playing && app.playPat === app.pat) {
    const row = grid.querySelector(`.prow[data-row="${app.playRow}"]`);
    if (row) {
      row.classList.add('play');
      if (app.follow) { app.row = app.playRow; updateCursor(true); }
    }
  }
}

function onLevels(m) {
  document.querySelectorAll('.chan-head meter').forEach((el, i) => { el.value = m.ch[i]?.vol ?? 0; });
}

function updateHint() {
  let h;
  if (app.col === 0) h = app.rec ? COL_HINTS[0] : JAM_HINT;
  else if (app.col < 3) h = COL_HINTS[app.col];
  else {
    const two = app.col >= 6;
    const c = two ? app.song.getFx2(app.pat, app.row, app.ch) : app.song.getCell(app.pat, app.row, app.ch);
    const pre = two ? 'Effect column 2 (applied after the note and column 1): ' : '';
    if (c.fx != null) {
      let [code, name, desc] = FX[c.fx];
      // an effect that does something else on this voice (the MSX's SCC: 8xx is the waveform)
      const own = app.system.fxHint?.(c.fx, app.ch);
      if (own) [name, desc] = own;
      h = `${pre}<b>${code} ${name}</b> — ${desc}. Here: ${hex(c.fx, 1)}${hex(c.param)}.`;
    } else h = pre + COL_HINTS[3];
  }
  $('hint').innerHTML = h;
}

function moveRow(d) {
  const len = app.song.patlen;
  app.row = ((app.row + d) % len + len) % len;
  updateCursor();
}

function advance() { if (app.step) moveRow(app.step); else updateCursor(); }

function setCell(fn) {
  const p = app.pat, r = app.row, ch = app.ch;
  edit(() => {
    const c = app.song.getCell(p, r, ch);
    if (fn(c) === false) return false;
    app.song.setCell(p, r, ch, c);
  }, false);
  renderRow(r);
}

export function enterNote(note) {
  if (!app.rec) return;
  // (an instrument picked for another chip: the voice's own one, as when the cursor comes to it)
  if (note !== NOTE_OFF && app.ins && insChip(app.ins) !== chipOf(app.ch)) { lastCh = -1; matchBank(); }
  setCell((c) => {
    c.note = note;
    if (note !== NOTE_OFF && app.ins) c.ins = app.ins;
  });
  advance();
}

function setFx2(fn) {
  const p = app.pat, r = app.row, ch = app.ch;
  edit(() => {
    const c = app.song.getFx2(p, r, ch);
    if (fn(c) === false) return false;
    app.song.setFx2(p, r, ch, c.fx, c.param);
  }, false);
  renderRow(r);
}

// typing an effect (3 digits) is one undo step: the 2nd and 3rd digits join
// the step the 1st one made, while it is still the last one
let fxRun = null;                       // { key, entry }
function fxDigit(col, fn) {
  const key = `${app.pat}:${app.row}:${app.ch}:${col >= 6 ? 2 : 1}`, first = col === 3 || col === 6;
  const top = app.undo[app.undo.length - 1], n = app.undo.length;
  fn();
  if (app.undo.length === n) return;    // nothing changed
  if (!first && fxRun && fxRun.key === key && fxRun.entry === top) app.undo.pop();
  else fxRun = { key, entry: app.undo[app.undo.length - 1] };
  if (!first) fxRun.entry = app.undo[app.undo.length - 1];
}

function enterHex(d, setIns) {
  const col = app.col;
  if (col >= 6) {
    fxDigit(col, () => setFx2((c) => {
      if (c.fx == null) { c.fx = 0; c.param = 0; }
      if (col === 6) c.fx = d;
      else if (col === 7) c.param = (c.param & 15) | (d << 4);
      else c.param = (c.param & 0xf0) | d;
    }));
    if (col < 8) { app.col++; updateCursor(); } else { app.col = 6; advance(); }
    return;
  }
  const put = () => setCell((c) => {
    if (col === 1) {
      c.ins = d;
      if (d) { const i = voiceIns(app.ch, d); setIns(i); const why = silentOn(i, app.ch); if (why) showStatus(why); }
    }
    else if (col === 2) c.vol = d;
    else {
      if (c.fx == null) { c.fx = 0; c.param = 0; }
      if (col === 3) c.fx = d;
      else if (col === 4) c.param = (c.param & 15) | (d << 4);
      else c.param = (c.param & 0xf0) | d;
    }
  });
  if (col >= 3) fxDigit(col, put); else put();
  if (col === 3 || col === 4) { app.col++; updateCursor(); } else { if (col === 5) app.col = 3; advance(); }
}

function clearField() {
  const col = app.col;
  if (col >= 6) { setFx2((c) => { if (c.fx == null) return false; c.fx = null; c.param = 0; }); app.col = 6; advance(); return; }
  setCell((c) => {
    if (col === 0) { c.note = 0; c.ins = 0; c.vol = null; }
    else if (col === 1) c.ins = 0;
    else if (col === 2) c.vol = null;
    else { c.fx = null; c.param = 0; }
  });
  if (col >= 3) app.col = 3;
  advance();
}

function shiftTrack(dir) {
  const p = app.pat, ch = app.ch, len = app.song.patlen, r0 = app.row;
  edit(() => {
    const s = app.song;
    const mv = (to, from) => {
      s.setCell(p, to, ch, from < 0 ? EMPTY : s.getCell(p, from, ch));
      const f = from < 0 ? { fx: null, param: 0 } : s.getFx2(p, from, ch);
      s.setFx2(p, to, ch, f.fx, f.param);
    };
    if (dir < 0) {
      for (let r = r0; r < len - 1; r++) mv(r, r + 1);
      mv(len - 1, -1);
    } else {
      for (let r = len - 1; r > r0; r--) mv(r, r - 1);
      mv(r0, -1);
    }
  });
}

function copy(whole, cut) {
  const p = app.pat;
  if (whole) app.clipPattern = app.song.patAreas.map(([b, z]) => app.song.data.slice(b + p * z, b + (p + 1) * z));
  else { app.clipTrack = Array.from({ length: app.song.patlen }, (_, r) => ({ ...app.song.getCell(p, r, app.ch), f2: app.song.getFx2(p, r, app.ch) })); app.clipTrack.chip = chipOf(app.ch); }
  if (cut) {
    edit(() => {
      if (whole) app.song.clearPattern(p);
      else for (let r = 0; r < app.song.patlen; r++) { app.song.setCell(p, r, app.ch, EMPTY); app.song.setFx2(p, r, app.ch, null, 0); }
    });
  }
  showStatus(`${whole ? 'Pattern' : 'Track'} ${cut ? 'cut' : 'copied'}`);
}

function paste(whole) {
  const p = app.pat;
  if (whole ? !app.clipPattern : !app.clipTrack) { showStatus('Nothing copied yet'); return; }
  edit(() => {
    if (whole) app.song.patAreas.forEach(([b, z], k) => { if (app.clipPattern[k]?.length === z) app.song.data.set(app.clipPattern[k], b + p * z); });
    else app.clipTrack.forEach((c, r) => { if (r >= app.song.patlen) return; app.song.setCell(p, r, app.ch, c); app.song.setFx2(p, r, app.ch, c.f2.fx, c.f2.param); });
  });
  // a pattern with notes on the MSX's SCC voices: they are shown and played
  if (whole && feature('scc') && !app.scc && app.song.usesScc?.()) { setScc(true); showStatus('Pasted; the pattern has SCC notes, so voices D–H are on'); return; }
  // a track on another chip's voice: the same numbers, that chip's instruments
  // (two chips sharing a bank: the numbers stay those instruments, which may not play here)
  const ch = app.ch, bad = whole ? 0 : app.clipTrack.filter((c) => c.ins && c.note && c.note !== NOTE_OFF && silentOn(voiceIns(ch, c.ins), ch)).length;
  if (bad) showStatus(`Pasted; ${bad} note${bad > 1 ? 's' : ''} use${bad > 1 ? '' : 's'} instruments that are silent on voice ${voiceName(ch)}`);
  else showStatus(!whole && app.clipTrack.chip && app.clipTrack.chip !== chipOf(app.ch) && app.system.chips[app.clipTrack.chip].bank !== app.system.chips[chipOf(app.ch)].bank ? `Pasted; its instruments are now ${chipLabel(chipOf(app.ch))} ones` : 'Pasted');
}

function transpose(semis) {
  const p = app.pat, ch = app.ch;
  edit(() => {
    for (let r = 0; r < app.song.patlen; r++) {
      const c = app.song.getCell(p, r, ch);
      if (c.note && c.note < NOTE_OFF) { c.note = clamp(c.note + semis, 1, 96); app.song.setCell(p, r, ch, c); }
    }
  });
  showStatus(`Transposed ${semis > 0 ? '+' : ''}${semis}`);
}

export function noteFromCode(code) {
  if (!(code in PIANO)) return 0;
  const n = (app.octave - 1) * 12 + PIANO[code] + 1;
  return n >= 1 && n <= 96 ? n : 0;
}

// keys while the tracker grid has the focus; returns true when used
export function trackerKey(e, held, setIns) {
  const mod = e.ctrlKey || e.metaKey, k = keyOf(e), len = app.song.patlen;
  if (mod && (k === 'c' || k === 'C')) { copy(e.shiftKey, false); return true; }
  if (mod && (k === 'x' || k === 'X')) { copy(e.shiftKey, true); return true; }
  if (mod && (k === 'v' || k === 'V')) { paste(e.shiftKey); return true; }
  if (e.altKey && (k === 'ArrowUp' || k === 'ArrowDown')) { transpose((k === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 12 : 1)); return true; }
  // (- and = by the key's place: on an AZERTY keyboard the 6 key types "-")
  const p = punctOf(e);
  switch (p === '-' || p === '=' || p === '+' ? p : k === '-' || k === '=' || k === '+' ? null : k) {
    case 'ArrowUp': moveRow(-1); return true;
    case 'ArrowDown': moveRow(1); return true;
    case 'PageUp': app.row = Math.max(0, app.row - 16); updateCursor(); return true;
    case 'PageDown': app.row = Math.min(len - 1, app.row + 16); updateCursor(); return true;
    case 'Home': app.row = 0; updateCursor(); return true;
    case 'End': app.row = len - 1; updateCursor(); return true;
    case 'ArrowLeft': if (--app.col < 0) { app.ch = (app.ch + voiceCount() - 1) % voiceCount(); app.col = lastCol(app.ch); } updateCursor(); return true;
    case 'ArrowRight': if (++app.col > lastCol(app.ch)) { app.col = 0; app.ch = (app.ch + 1) % voiceCount(); } updateCursor(); return true;
    case 'Tab': {                       // past the last voice, Tab leaves the grid
      const n = app.ch + (e.shiftKey ? -1 : 1);
      if (n < 0 || n >= voiceCount()) return false;
      app.ch = n; app.col = 0; updateCursor(); return true;
    }
    // like the cartridge: RETURN plays/stops from this position, SHIFT+RETURN from this row
    case 'Enter': if (e.repeat) return true; if (app.playing) stop(); else play(e.shiftKey); return true;
    case 'Delete': clearField(); return true;
    case 'Backspace': shiftTrack(-1); return true;
    case 'Insert': shiftTrack(1); return true;
    // (with Ctrl: the zoom of the window, not the step)
    case '-': if (mod) return false; setStep(app.step - 1); return true;
    case '=': case '+': if (mod) return false; setStep(app.step + 1); return true;
  }
  if (mod || e.altKey) return false;
  if (app.col === 0) {
    if (e.code === 'Digit1') { if (app.rec) enterNote(NOTE_OFF); return true; }
    const n = noteFromCode(e.code);
    if (n) {
      if (!e.repeat) { held.set(e.code, app.ch); jam(n, app.ch); enterNote(n); }
      return true;
    }
    return false;
  }
  if (/^[0-9a-fA-F]$/.test(k)) { enterHex(parseInt(k, 16), setIns); return true; }
  return false;
}

export function setStep(s) { app.step = clamp(s, 0, 16); $('step').textContent = app.step; }

grid.addEventListener('mousedown', (e) => {
  const row = e.target.closest('.prow');
  if (!row) return;
  app.row = +row.dataset.row;
  const cell = e.target.closest('.cell');
  if (cell) {
    app.ch = +cell.dataset.ch;
    const f = e.target.closest('.f');
    app.col = f ? +f.dataset.col : 0;
  }
  updateCursor(false);
  grid.focus();
  e.preventDefault();
});

// ---- on-screen piano (two octaves from the current octave) ----
export function buildPiano() {
  const el = $('piano');
  const whites = [0, 2, 4, 5, 7, 9, 11];
  const labels = Object.entries(PIANO).reduce((m, [code, s]) => { m[s] = code.replace(/Key|Digit/, ''); return m; }, {});
  let h = '';
  for (let o = 0; o < 2; o++) for (const s of whites) h += `<div class="w" data-s="${o * 12 + s}">${labels[o * 12 + s] ?? ''}</div>`;
  el.innerHTML = h;
  const ww = 100 / 14;
  for (let o = 0; o < 2; o++) for (const s of [1, 3, 6, 8, 10]) {
    const wi = whites.findIndex((w) => w > s) + o * 7;
    const b = document.createElement('div');
    b.className = 'b';
    b.dataset.s = o * 12 + s;
    b.textContent = labels[o * 12 + s] ?? '';
    b.style.left = `calc(${wi * ww}% - ${ww * 0.32}%)`;
    b.style.width = `${ww * 0.64}%`;
    el.appendChild(b);
  }
}

$('piano').addEventListener('pointerdown', (e) => {
  const k = e.target.closest('[data-s]');
  if (!k) return;
  e.preventDefault();
  const n = (app.octave - 1) * 12 + +k.dataset.s + 1;
  if (n < 1 || n > 96) return;
  k.classList.add('down');
  const ch = app.ch;
  jam(n, ch);
  if (app.rec && app.col === 0) enterNote(n);
  const up = () => { k.classList.remove('down'); jamOff(ch); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointerup', up);
});

$('step-dn').onclick = () => setStep(app.step - 1);
$('step-up').onclick = () => setStep(app.step + 1);

registerView({ render, onPos, onLevels, updateHint });
export { updateHint, grid };

// with 8 voices the rows scroll sideways: keep the row numbers in view
$('trk-scroll').addEventListener('scroll', (e) => {
  grid.style.setProperty('--sx', e.target.scrollLeft + 'px');
});
