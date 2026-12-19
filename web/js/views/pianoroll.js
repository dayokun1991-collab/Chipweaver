// Piano roll for one MSX voice of the selected pattern. A voice plays one
// note at a time: a note lasts until the next note or a note-off, so the
// editor writes note-offs to give notes their length.
import { noteName, NOTE_OFF, clamp } from '../mtk.js';
import { noteFromCode } from './tracker.js';
import {
  app, $, registerView, renderAll, songChanged, pushUndo, insColor, jam, jamOff, voiceInstruments, saveUI, showStatus, voiceCount, insForVoice, voiceName, voiceCss, chipOf, insChip, chipLabel, selectIns, keyOf } from '../core.js';

const CW = 22, RH = 12, KW = 52, NOTES = 96;
const scroller = $('pr-scroll'), gridCv = $('pr-grid'), keysCv = $('pr-keys');
const velScroll = $('pr-vel-scroll'), velCv = $('pr-vel');
const EMPTY = { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 };
// the selected note is remembered by its start row, so it survives edits elsewhere
let lastLen = 4, didScroll = false, lastKey = '';

const isBlack = (n) => [1, 3, 6, 8, 10].includes((n - 1) % 12);
const yOf = (n) => (NOTES - n) * RH;
const noteAt = (y) => clamp(NOTES - Math.floor(y / RH), 1, NOTES);

// the notes of a voice: [{ row, len, note, ins, vol }]
export function voiceNotes(p, v) {
  const s = app.song, len = s.patlen, insOf = voiceInstruments(p, v), out = [];
  for (let r = 0; r < len; r++) {
    const c = s.getCell(p, r, v);
    if (!c.note || c.note >= NOTE_OFF) continue;
    let end = r + 1;
    while (end < len && !s.getCell(p, end, v).note) end++;
    out.push({ row: r, len: end - r, note: c.note, ins: insOf[r], vol: c.vol });
  }
  return out;
}

// ---- note editing (mono: one note at a time per voice) ----
function prevEventIsNote(p, v, row) {
  for (let r = row - 1; r >= 0; r--) {
    const n = app.song.getCell(p, r, v).note;
    if (n) return n < NOTE_OFF;
  }
  return false;
}

// take a note out; the note before it keeps its length
function lift(p, v, n) {
  const s = app.song, cell = s.getCell(p, n.row, v);
  const end = n.row + n.len;
  if (end < s.patlen) {
    const e = s.getCell(p, end, v);
    if (e.note === NOTE_OFF && !e.ins && e.vol == null && e.fx == null && e.fx2 == null) s.setCell(p, end, v, EMPTY);
  } else if (n.row < s.patlen - 1) {
    // the C (cut) place() put on the last row goes with the note
    const r = s.patlen - 1, g = s.groove, fpr = g.length ? Math.min(...g) : s.speed, cut = Math.max(0, fpr - 1);
    const c = s.getCell(p, r, v), f2 = s.getFx2(p, r, v);
    if (c.fx === 12 && c.param === cut) s.setCell(p, r, v, { ...c, fx: null, param: 0 });
    else if (f2.fx === 12 && f2.param === cut) s.setCell(p, r, v, { ...c, fx2: null, param2: 0 });
  }
  s.setCell(p, n.row, v, prevEventIsNote(p, v, n.row) ? { ...EMPTY, note: NOTE_OFF } : EMPTY);
  return cell;
}

// put a note in [row, row+len): what was there is replaced
function place(p, v, row, len, cell) {
  const s = app.song, plen = s.patlen;
  len = clamp(len, 1, plen - row);
  // the notes there go; effects stay (the piano roll does not show them)
  for (let r = row; r < row + len; r++) {
    const c = s.getCell(p, r, v), f2 = s.getFx2(p, r, v);
    s.setCell(p, r, v, { ...EMPTY, fx: c.fx, param: c.param, fx2: f2.fx, param2: f2.param });
  }
  const at = s.getCell(p, row, v), at2 = s.getFx2(p, row, v);
  s.setCell(p, row, v, {
    ...cell,
    ...(cell.fx == null ? { fx: at.fx, param: at.param } : {}),
    ...(cell.fx2 == null ? { fx2: at2.fx, param2: at2.param } : {}),
  });
  const end = row + len;
  if (end < plen) {                    // a note-off ends it; a volume or effect there stays
    const e = s.getCell(p, end, v);
    if (!e.note) s.setCell(p, end, v, { ...e, note: NOTE_OFF });
  } else {
    // a note to the end of the pattern ends there too (as drawn), not in the
    // next pattern: a C (cut) on its last row, in a free effect column
    const r = plen - 1, g = s.groove, fpr = g.length ? Math.min(...g) : s.speed;
    const c = s.getCell(p, r, v), f2 = s.getFx2(p, r, v), cut = Math.max(0, fpr - 1);
    if (c.fx == null || c.fx === 12) s.setCell(p, r, v, { ...c, fx: 12, param: cut });
    else if (app.system.lastColumn(v) > 5 && (f2.fx == null || f2.fx === 12)) s.setCell(p, r, v, { ...c, fx2: 12, param2: cut });
  }
}

// rows free after `row` before the next note starts
function room(p, v, row, ignoreRow = -1) {
  const s = app.song;
  for (let r = row + 1; r < s.patlen; r++) {
    const n = s.getCell(p, r, v).note;
    if (n && n < NOTE_OFF && r !== ignoreRow) return r - row;
  }
  return s.patlen - row;
}

// ---- drawing ----
function size() {
  const dpr = window.devicePixelRatio || 1, len = app.song.patlen;
  const w = len * CW, h = NOTES * RH;
  for (const [cv, cw, ch] of [[gridCv, w, h], [keysCv, KW, h], [velCv, w, 64]]) {
    cv.width = cw * dpr; cv.height = ch * dpr;
    cv.style.width = `${cw}px`; cv.style.height = `${ch}px`;
    cv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

function render() {
  if (app.view !== 'roll') return;
  if (app.rollVoice >= voiceCount()) app.rollVoice = 0;
  const vb = document.querySelector('.pr-bar .voices'), n = voiceCount();
  if (vb.children.length !== n) {
    vb.innerHTML = Array.from({ length: n }, (_, v) => `<button role="radio" data-voice="${v}" class="${voiceCss(v).trim()}" title="${chipLabel(chipOf(v))} voice ${voiceName(v)}">${n > 3 ? '' : 'Voice '}${voiceName(v)}</button>`).join('');
  }
  document.querySelectorAll('.pr-bar [data-voice]').forEach((b) => b.setAttribute('aria-checked', +b.dataset.voice === app.rollVoice));
  const pi = $('pr-ins');
  pi.textContent = app.song.insName(app.ins) || `instrument ${app.ins}`;
  pi.style.color = insColor(app.ins);
  size();
  draw();
  drawKeys();
  const key = `${app.pat}:${app.rollVoice}`;
  if (key !== lastKey) { lastKey = key; didScroll = false; sel.clear(); }
  if (!didScroll) {           // start where the notes are
    const ns = voiceNotes(app.pat, app.rollVoice);
    const mid = ns.length ? ns.reduce((a, n) => a + n.note, 0) / ns.length : 49;
    scroller.scrollTop = yOf(Math.round(mid)) - scroller.clientHeight / 2;
    didScroll = true;
  }
}

function draw() {
  const ctx = gridCv.getContext('2d'), s = app.song, len = s.patlen, w = len * CW, h = NOTES * RH;
  const cs = getComputedStyle(document.body);
  ctx.fillStyle = cs.getPropertyValue('--pr-bg');
  ctx.fillRect(0, 0, w, h);
  for (let n = 1; n <= NOTES; n++) {
    if (isBlack(n)) { ctx.fillStyle = cs.getPropertyValue('--pr-black'); ctx.fillRect(0, yOf(n), w, RH); }
    if ((n - 1) % 12 === 0) { ctx.fillStyle = cs.getPropertyValue('--pr-line2'); ctx.fillRect(0, yOf(n) + RH - 1, w, 1); }
  }
  for (let r = 0; r <= len; r++) {
    ctx.fillStyle = cs.getPropertyValue(r % 16 === 0 ? '--pr-line2' : r % 4 === 0 ? '--pr-line1' : '--pr-line0');
    ctx.fillRect(r * CW, 0, 1, h);
  }
  // ghost notes of the other voices
  for (let v = 0; v < voiceCount(); v++) {
    if (v === app.rollVoice) continue;
    ctx.fillStyle = 'rgba(255,255,255,.10)';
    for (const n of voiceNotes(app.pat, v)) ctx.fillRect(n.row * CW + 1, yOf(n.note) + 1, n.len * CW - 2, RH - 2);
  }
  const notes = voiceNotes(app.pat, app.rollVoice);
  notes.forEach((n) => {
    const x = n.row * CW, y = yOf(n.note), nw = n.len * CW;
    ctx.fillStyle = insColor(n.ins || app.ins, 58);
    ctx.globalAlpha = n.vol == null ? 1 : 0.45 + 0.55 * (n.vol / 15);
    ctx.fillRect(x + 1, y + 1, nw - 2, RH - 2);
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.fillRect(x + nw - 4, y + 2, 2, RH - 4);           // resize handle
    if (sel.has(n.row)) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, nw - 2, RH - 2); }
    if (nw > 34) {
      ctx.fillStyle = 'rgba(0,0,0,.75)';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(noteName(n.note), x + 4, y + RH - 3);
    }
  });
  if (band) {
    ctx.fillStyle = 'rgba(255,200,80,.12)'; ctx.strokeStyle = 'rgba(255,200,80,.9)'; ctx.lineWidth = 1;
    const bx = Math.min(band.x0, band.x1), by = Math.min(band.y0, band.y1), bw = Math.abs(band.x1 - band.x0), bh = Math.abs(band.y1 - band.y0);
    ctx.fillRect(bx, by, bw, bh); ctx.strokeRect(bx + 0.5, by + 0.5, bw, bh);
  }
  drawVel(notes);
  drawHead();
}

function drawVel(notes) {
  const ctx = velCv.getContext('2d'), len = app.song.patlen;
  const cs = getComputedStyle(document.body);
  ctx.fillStyle = cs.getPropertyValue('--pr-bg');
  ctx.fillRect(0, 0, len * CW, 64);
  for (let r = 0; r <= len; r += 4) { ctx.fillStyle = cs.getPropertyValue('--pr-line1'); ctx.fillRect(r * CW, 0, 1, 64); }
  for (const n of notes) {
    const v = n.vol ?? 15, hgt = 4 + (v / 15) * 56;
    ctx.fillStyle = insColor(n.ins || app.ins, n.vol == null ? 40 : 58);
    ctx.fillRect(n.row * CW + 4, 64 - hgt, CW - 8, hgt);
  }
}

function drawKeys() {
  const ctx = keysCv.getContext('2d');
  for (let n = 1; n <= NOTES; n++) {
    const y = yOf(n), black = isBlack(n);
    ctx.fillStyle = black ? '#1d2024' : '#e9e9ec';
    ctx.fillRect(0, y, KW, RH);
    ctx.fillStyle = '#7d848c';
    ctx.fillRect(0, y + RH - 1, KW, 1);
    if ((n - 1) % 12 === 0) {
      ctx.fillStyle = '#222';
      ctx.font = '9px ui-monospace, monospace';
      ctx.fillText(noteName(n), 4, y + RH - 3);
    }
  }
}

function drawHead() {
  if (app.playing && app.playPat === app.pat) {
    const ctx = gridCv.getContext('2d');
    ctx.fillStyle = 'rgba(143,209,79,.85)';
    ctx.fillRect(app.playRow * CW, 0, 2, NOTES * RH);
  }
}

// other windows (playlist previews, rack) show the change too
function emitChange() { for (const f of afterEdit) f(); }
const afterEdit = [];
export function onRollEdit(f) { afterEdit.push(f); }

function onPos() {
  if (app.view !== 'roll') return;
  draw();
}

// ---- selection and group edits ----
// notes are remembered by their start rows, so a selection survives edits elsewhere
const sel = new Set();
let clip = null, hoverRow = -1, band = null;
const selected = () => voiceNotes(app.pat, app.rollVoice).filter((n) => sel.has(n.row));
function select(rows) { sel.clear(); for (const r of rows) sel.add(r); }

// one undo step for a group edit
function change(fn) {
  const before = app.song.data.slice();
  const res = fn();
  if (app.song.data.some((b, i) => b !== before[i])) { pushUndo(before); songChanged(); emitChange(); }
  draw();
  return res;
}

// take notes out and put them back where f() says ({ row, note, len }, or
// null to drop it). Two notes landing on one row cannot both play on a voice:
// the first one stays. Returns the new start rows and how many were dropped.
function rewrite(list, f) {
  const p = app.pat, v = app.rollVoice, s = app.song;
  const items = list.map((n) => {
    const cell = s.getCell(p, n.row, v);
    return { n, cell: { ...cell, ins: cell.ins || n.ins || app.ins }, t: f(n) };
  });
  [...list].sort((x, y) => y.row - x.row).forEach((n) => lift(p, v, n));   // last first keeps the rest tidy
  const rows = [];
  let dropped = 0;
  const noteAtRow = (r) => { const x = s.getCell(p, r, v).note; return x && x < NOTE_OFF; };
  // (on a tie, the note that does not move wins: quantizing keeps a note already on the grid)
  items.filter((it) => it.t).sort((x, y) => x.t.row - y.t.row || (x.n.row !== x.t.row) - (y.n.row !== y.t.row)).forEach(({ cell, t }) => {
    // a row taken by a note that stays is not overwritten
    if (t.row < 0 || t.row >= s.patlen || rows.includes(t.row) || noteAtRow(t.row)) { dropped++; return; }
    // and a note that stays after it is not covered: this one ends there
    place(p, v, t.row, Math.min(t.len, room(p, v, t.row)), { ...cell, note: t.note });
    rows.push(t.row);
  });
  return { rows, dropped };
}

// how far a group may go and stay inside the pattern and the 8 octaves
function limitMove(list, dRow, dNote) {
  const len = app.song.patlen;
  const r0 = Math.min(...list.map((n) => n.row)), r1 = Math.max(...list.map((n) => n.row));
  const n0 = Math.min(...list.map((n) => n.note)), n1 = Math.max(...list.map((n) => n.note));
  return [clamp(dRow, -r0, len - 1 - r1), clamp(dNote, 1 - n0, NOTES - n1)];
}

// would moving the notes by dRow put one on the start of a note that stays?
function blocked(list, dRow) {
  if (!dRow) return false;
  const moving = new Set(list.map((n) => n.row));
  const stay = new Set(voiceNotes(app.pat, app.rollVoice).filter((n) => !moving.has(n.row)).map((n) => n.row));
  return list.some((n) => stay.has(n.row + dRow));
}

function moveSelection(dRow, dNote) {
  const list = selected();
  if (!list.length) { showStatus('Select notes first: click one, Shift+click to add, Ctrl+drag a box'); return; }
  [dRow, dNote] = limitMove(list, dRow, dNote);
  if (!dRow && !dNote) return;
  if (blocked(list, dRow)) { showStatus('Another note starts there: a voice plays one note at a time'); return; }
  change(() => { select(rewrite(list, (n) => ({ row: n.row + dRow, note: n.note + dNote, len: n.len })).rows); });
  if (dNote && list.length) jam(list[0].note + dNote, app.rollVoice, 8, list[0].ins || app.ins);
}

export function transpose(semis) {
  const list = selected().length ? selected() : voiceNotes(app.pat, app.rollVoice);
  if (!list.length) return;
  const was = new Set(sel);
  if (!was.size) select(list.map((n) => n.row));
  const [, d] = limitMove(list, 0, semis);
  if (d) change(() => { select(rewrite(list, (n) => ({ row: n.row, note: n.note + d, len: n.len })).rows); });
  if (!was.size) sel.clear();
  showStatus(d === semis ? `Transposed ${list.length} note${list.length > 1 ? 's' : ''} ${semis > 0 ? '+' : ''}${semis}` : d ? `Transposed by ${d}: more would leave the 8 octaves` : 'Already at the edge of the 8 octaves');
}

// snap the starts of the selected notes (or all) to a grid of q rows
export function quantize(q) {
  const all = !sel.size, list = all ? voiceNotes(app.pat, app.rollVoice) : selected();
  if (!list.length) return;
  const len = app.song.patlen;
  const res = change(() => {
    const r = rewrite(list, (n) => {
      const row = Math.min(Math.round(n.row / q) * q, Math.floor((len - 1) / q) * q);
      return { row, note: n.note, len: Math.max(1, n.len + n.row - row) };   // the end stays where it was
    });
    if (!all) select(r.rows);
    return r;
  });
  showStatus(`Quantized ${list.length - res.dropped} note${list.length - res.dropped === 1 ? '' : 's'} to every ${q} step${q > 1 ? 's' : ''}` +
    (res.dropped ? ` – ${res.dropped} landed on a row already taken and ${res.dropped > 1 ? 'were' : 'was'} removed (a voice plays one note at a time)` : ''));
}

function copySel(cut) {
  const list = selected();
  if (!list.length) { showStatus('Nothing selected to copy'); return; }
  const r0 = list[0].row, s = app.song;
  clip = list.map((n) => { const c = s.getCell(app.pat, n.row, app.rollVoice); return { dr: n.row - r0, len: n.len, cell: { ...c, ins: c.ins || n.ins || app.ins } }; });
  clip.span = list[list.length - 1].row + list[list.length - 1].len - r0;
  clip.from = r0;
  if (cut) { change(() => { rewrite(list, () => null); }); sel.clear(); draw(); }
  showStatus(`${cut ? 'Cut' : 'Copied'} ${list.length} note${list.length > 1 ? 's' : ''} – Ctrl+V pastes them where the mouse is`);
}

function paste(at) {
  if (!clip) { showStatus('Copy some notes first (select them, Ctrl+C)'); return; }
  const p = app.pat, v = app.rollVoice, len = app.song.patlen;
  if (at < 0 || at >= len) at = 0;
  const rows = [];
  change(() => {
    for (const c of clip) {
      const r = at + c.dr;
      if (r >= len) break;
      place(p, v, r, c.len, { ...c.cell });
      rows.push(r);
    }
  });
  select(rows);
  draw();
  showStatus(rows.length < clip.length ? `Pasted ${rows.length} of ${clip.length} notes: the rest is past the pattern's end` : `Pasted ${rows.length} note${rows.length > 1 ? 's' : ''}`);
}

function deleteSel() {
  const list = selected();
  if (!list.length) return;
  change(() => { rewrite(list, () => null); });
  sel.clear();
  draw();
}

// ---- mouse ----
function hit(e) {
  const rect = gridCv.getBoundingClientRect();
  const x = e.clientX - rect.left, y = e.clientY - rect.top;
  const row = clamp(Math.floor(x / CW), 0, app.song.patlen - 1), note = noteAt(y);
  const notes = voiceNotes(app.pat, app.rollVoice);
  const idx = notes.findIndex((n) => n.note === note && row >= n.row && row < n.row + n.len);
  const edge = idx >= 0 && x >= (notes[idx].row + notes[idx].len) * CW - 6;
  return { x, y, row, note, notes, idx, edge };
}

gridCv.addEventListener('pointermove', (e) => { hoverRow = hit(e).row; });
gridCv.addEventListener('pointerleave', () => { hoverRow = -1; });

// Ctrl+drag: select the notes in a box (Shift as well: add to the selection)
function rubberBand(e, h) {
  const keep = e.shiftKey ? new Set(sel) : new Set();
  band = { x0: h.x, y0: h.y, x1: h.x, y1: h.y };
  const update = (ev) => {
    const m = hit(ev);
    band.x1 = m.x; band.y1 = m.y;
    const c0 = Math.floor(Math.min(band.x0, band.x1) / CW), c1 = Math.floor(Math.max(band.x0, band.x1) / CW);
    const nHi = noteAt(Math.min(band.y0, band.y1)), nLo = noteAt(Math.max(band.y0, band.y1));
    select(keep);
    for (const n of m.notes) if (n.note >= nLo && n.note <= nHi && n.row <= c1 && n.row + n.len - 1 >= c0) sel.add(n.row);
    draw();
  };
  const up = () => {
    window.removeEventListener('pointermove', update);
    window.removeEventListener('pointerup', up);
    band = null;
    draw();
    if (sel.size) showStatus(`${sel.size} note${sel.size > 1 ? 's' : ''} selected – drag to move, ↑↓ transpose, Ctrl+C copy, Delete`);
  };
  update(e);
  window.addEventListener('pointermove', update);
  window.addEventListener('pointerup', up);
}

gridCv.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  gridCv.focus();
  const p = app.pat, v = app.rollVoice, h = hit(e);
  if ((e.ctrlKey || e.metaKey) && h.idx < 0) { rubberBand(e, h); return; }
  if ((e.shiftKey || e.ctrlKey || e.metaKey) && h.idx >= 0) {     // add or take away one note
    const r = h.notes[h.idx].row;
    if (sel.has(r)) sel.delete(r); else sel.add(r);
    draw();
    return;
  }
  const before = app.song.data.slice();
  let mode, n0, group = null, goodRow = 0;
  if (h.idx >= 0) {
    n0 = h.notes[h.idx];
    mode = h.edge ? 'resize' : 'move';
    if (mode === 'move' && sel.has(n0.row) && sel.size > 1) group = selected();
    else select([n0.row]);
    if (n0.ins && n0.ins !== app.ins) selectIns(n0.ins);   // (also its waveform in the editor)
    jam(n0.note, v, 10, n0.ins || app.ins);
  } else {
    mode = 'draw';
    const len = Math.min(lastLen, room(p, v, h.row));
    n0 = { row: h.row, len, note: h.note };
    place(p, v, h.row, len, { note: h.note, ins: insForVoice(app.ins, v), vol: null, fx: null, param: 0 });
    jam(h.note, v, 10);
    songChanged();
    select([h.row]);
  }
  const startCol = h.row, startNote = h.note;
  const drawCell = { note: h.note, ins: insForVoice(app.ins, v), vol: null, fx: null, param: 0 };
  let last = '';
  draw();
  const moveFn = (ev) => {
    const m = hit(ev), s = app.song;
    s.data.set(before);                 // start again from the song as it was
    if (mode === 'draw') {
      const len = clamp(m.row - n0.row + 1, 1, room(p, v, n0.row));
      place(p, v, n0.row, len, drawCell);
      lastLen = len;
    } else if (mode === 'resize') {
      const len = clamp(m.row - n0.row + 1, 1, room(p, v, n0.row));
      const cell = s.getCell(p, n0.row, v);
      lift(p, v, n0);
      place(p, v, n0.row, len, cell);
      lastLen = len;
    } else {                            // move one note, or the whole selection
      const list = group || [n0];
      let [dRow, dNote] = limitMove(list, m.row - startCol, m.note - startNote);
      if (blocked(list, dRow)) dRow = goodRow;          // not onto a note that stays
      goodRow = dRow;
      // the instrument is written out, so a note keeps its sound wherever it lands
      select(rewrite(list, (n) => ({ row: n.row + dRow, note: n.note + dNote, len: n.len })).rows);
      if (`${dNote}` !== last) { last = `${dNote}`; jam(n0.note + dNote, v, 6, n0.ins || app.ins); }
    }
    songChanged();
    draw();
  };
  const upFn = () => {
    window.removeEventListener('pointermove', moveFn);
    window.removeEventListener('pointerup', upFn);
    if (app.song.data.some((b, i) => b !== before[i])) pushUndo(before);
    emitChange();
  };
  window.addEventListener('pointermove', moveFn);
  window.addEventListener('pointerup', upFn);
});

gridCv.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const h = hit(e);
  if (h.idx < 0) return;
  const n = h.notes[h.idx];
  if (sel.has(n.row) && sel.size > 1) { deleteSel(); return; }   // right-click a selected note: delete the selection
  sel.delete(n.row);
  change(() => { lift(app.pat, app.rollVoice, n); });
});

// with the keyboard: a piano key picks the pitch (and plays it), Enter puts that
// note right after the selected one (or on the first row); the arrows then move it
let keyNote = 0;
function enterNote() {
  const p = app.pat, v = app.rollVoice, s = app.song, list = selected();
  const at = list.length ? list[list.length - 1].row + list[list.length - 1].len : 0;
  if (at >= s.patlen) { showStatus('No room after the selection: the pattern ends there'); return; }
  const note = keyNote || (app.octave - 1) * 12 + 1;
  const len = Math.min(lastLen, room(p, v, at));
  change(() => { place(p, v, at, len, { note, ins: insForVoice(app.ins, v), vol: null, fx: null, param: 0 }); });
  select([at]);
  draw();
  showStatus(`${noteName(note)} on row ${at + 1} (arrows move it, Enter adds the next)`);
}

gridCv.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey, k = keyOf(e);
  const done = () => { e.preventDefault(); e.stopPropagation(); };
  if (!mod && !e.altKey) { const n = noteFromCode(e.code); if (n) keyNote = n; }   // (it still plays, as anywhere)
  if (!mod && (k === 'Enter' || k === 'Insert') && !e.repeat) { done(); enterNote(); return; }
  if (k === 'Delete' || k === 'Backspace') { done(); deleteSel(); return; }
  if (mod && (k === 'a' || k === 'A')) { done(); select(voiceNotes(app.pat, app.rollVoice).map((n) => n.row)); draw(); return; }
  if (mod && (k === 'c' || k === 'C')) { done(); copySel(false); return; }
  if (mod && (k === 'x' || k === 'X')) { done(); copySel(true); return; }
  if (mod && (k === 'v' || k === 'V')) { done(); paste(hoverRow >= 0 ? hoverRow : clip ? clip.from : 0); return; }
  if (mod && (k === 'b' || k === 'B' || k === 'd' || k === 'D')) {        // duplicate right after the selection
    done();
    if (!sel.size) return;
    copySel(false);
    if (clip.from + clip.span >= app.song.patlen) { showStatus('No room after the selection: the pattern ends there'); return; }
    paste(clip.from + clip.span);
    return;
  }
  if (!mod && sel.size && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) {
    done();
    const big = e.shiftKey;
    if (k === 'ArrowUp') moveSelection(0, big ? 12 : 1);
    if (k === 'ArrowDown') moveSelection(0, big ? -12 : -1);
    if (k === 'ArrowLeft') moveSelection(big ? -4 : -1, 0);
    if (k === 'ArrowRight') moveSelection(big ? 4 : 1, 0);
    return;
  }
  if (!mod && (k === 'q' || k === 'Q') && !e.repeat) { done(); quantize(+$('pr-q').value); return; }
  if (k === 'Escape' && sel.size) { sel.clear(); draw(); }
});

// the tool buttons above the roll
document.querySelector('.pr-tools').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tr) transpose(+b.dataset.tr);
  else if (b.dataset.act === 'quant') quantize(+$('pr-q').value);
  else if (b.dataset.act === 'all') { select(voiceNotes(app.pat, app.rollVoice).map((n) => n.row)); draw(); }
  else if (b.dataset.act === 'none') { sel.clear(); draw(); }
  gridCv.focus();
});
export const rollSelection = () => [...sel].sort((a, b) => a - b);

// velocity lane: drag to set the volume of the notes under the pointer
velCv.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const before = app.song.data.slice();
  const setVel = (ev) => {
    const rect = velCv.getBoundingClientRect();
    const row = Math.floor((ev.clientX - rect.left) / CW);
    const vol = clamp(Math.round(((64 - (ev.clientY - rect.top)) - 4) / 56 * 15), 0, 15);
    const n = voiceNotes(app.pat, app.rollVoice).find((x) => row >= x.row && row < x.row + x.len);
    if (!n) return;
    const c = app.song.getCell(app.pat, n.row, app.rollVoice);
    if (c.vol === vol) return;
    c.vol = vol;
    app.song.setCell(app.pat, n.row, app.rollVoice, c);
    songChanged();
    draw();
  };
  setVel(e);
  const up = () => {
    window.removeEventListener('pointermove', setVel);
    window.removeEventListener('pointerup', up);
    if (app.song.data.some((b, i) => b !== before[i])) { pushUndo(before); emitChange(); }
  };
  window.addEventListener('pointermove', setVel);
  window.addEventListener('pointerup', up);
});

// the keyboard on the left plays notes
keysCv.addEventListener('pointerdown', (e) => {
  const rect = keysCv.getBoundingClientRect();
  const n = noteAt(e.clientY - rect.top), v = app.rollVoice;
  jam(n, v);
  const up = () => { jamOff(v); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointerup', up);
});

scroller.addEventListener('scroll', () => { velScroll.scrollLeft = scroller.scrollLeft; });
velScroll.addEventListener('scroll', () => { scroller.scrollLeft = velScroll.scrollLeft; });

document.querySelector('.pr-bar .voices').addEventListener('click', (e) => {
  const b = e.target.closest('[data-voice]');
  if (!b) return;
  app.rollVoice = +b.dataset.voice;
  // the voice's own instrument bank (PSG for A-C, SCC for D-H)
  if (app.ins && chipOf(app.rollVoice) !== insChip(app.ins)) selectIns(insForVoice(app.ins, app.rollVoice));
  sel.clear();
  saveUI();
  renderAll();                         // also the title: "Pattern xx · voice F"
  showStatus(`Piano roll: voice ${voiceName(app.rollVoice)}${voiceCss(app.rollVoice) ? ` (${chipLabel(chipOf(app.rollVoice))})` : ''}`);
});

export function resetRollScroll() { didScroll = false; sel.clear(); }
registerView({ render, onPos, onInsChanged: render });
