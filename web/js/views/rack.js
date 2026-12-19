// Channel rack: an FL-style step sequencer. Each channel is an instrument
// played on one of the MSX's 3 voices at a default note; a lit step is a
// note of that instrument in the pattern.
import { noteName, MAXPAT, clamp } from '../mtk.js';
import {
  app, $, hex, edit, registerView, renderAll, songChanged, pushUndo, insColor, jam, jamOff,
  voiceInstruments, saveUI, showStatus, voiceName, voiceCount, chipOf, insChip, chipVoices, chipLabel, chipRange, voiceCss, insCss, firstVoiceOf, chipShown, insLabel, esc, selectIns, ask,
} from '../core.js';
import { setIns } from './instrument.js';

const rows = $('rk-rows');
// the step buttons are one Tab stop: the arrow keys move between them
const cur = { i: -1, r: 0 };
// a line moves between the voices of its own chip (on the MSX PSG A-C or SCC D-H)
const sameChip = (v) => chipVoices(chipOf(v));

function render() {
  if (app.view !== 'rack') return;
  const s = app.song, len = s.patlen, p = app.pat;
  const insOf = Array.from({ length: voiceCount() }, (_, v) => voiceInstruments(p, v));
  let h = '';
  const shown = app.rack.map((ch, i) => i).filter((i) => app.rack[i].voice < voiceCount());
  if (!shown.includes(cur.i)) cur.i = shown[0] ?? -1;
  cur.r = clamp(cur.r, 0, len - 1);
  app.rack.forEach((ch, i) => {
    if (ch.voice >= voiceCount()) return;      // SCC lines while the SCC is off
    let st = '';
    for (let r = 0; r < len; r++) {
      const c = s.getCell(p, r, ch.voice);
      const isNote = c.note && c.note < 97;
      const mine = isNote && insOf[ch.voice][r] === ch.ins;
      const cls = mine ? (c.note === ch.note ? ' on' : ' on alt') : isNote ? ' busy' : c.note === 97 ? ' off' : '';
      const title = mine ? noteName(c.note) : isNote ? `voice ${voiceName(ch.voice)} plays ${esc(s.insName(insOf[ch.voice][r]) || '?')} here` : `step ${r + 1}`;
      st += `<button class="st g${(r >> 2) & 1}${cls}" data-r="${r}" title="${title}" aria-pressed="${!!mine}" aria-label="${esc(s.insName(ch.ins) || insLabel(ch.ins))} step ${r + 1}" tabindex="${i === cur.i && r === cur.r ? 0 : -1}"></button>`;
    }
    h += `<div class="rk-row${ch.ins === app.ins ? ' sel' : ''}" data-i="${i}" style="--c:${insColor(ch.ins)}">
      <select class="rk-voice" aria-label="Voice" title="${app.system.voiceTitle?.(chipOf(ch.voice)) ?? `${chipLabel(chipOf(ch.voice))} voice`}">${sameChip(ch.voice).map((v) => `<option value="${v}"${v === ch.voice ? ' selected' : ''}>${voiceName(v)}</option>`).join('')}</select>
      <button class="rk-name${insCss(ch.ins)}" title="Select ${esc(s.insName(ch.ins))} (channel settings on the right)">${esc(s.insName(ch.ins) || `Ins ${insLabel(ch.ins)}`)}</button>
      <span class="rk-note"><button class="rk-dn" aria-label="Lower note">−</button><span title="Note for new steps">${noteName(ch.note)}</span><button class="rk-up" aria-label="Higher note">+</button></span>
      <div class="rk-steps" style="--n:${len}">${st}</div>
      <button class="rk-roll" title="Open in the piano roll" aria-label="Open in the piano roll">♫</button>
      <button class="rk-del" title="Remove from the rack (the notes stay)" aria-label="Remove from the rack">×</button>
    </div>`;
  });
  const had = rows.contains(document.activeElement) && document.activeElement.classList.contains('st');
  rows.innerHTML = h;
  if (had) stepButton(cur.i, cur.r)?.focus();     // the step keeps the focus after a redraw
  onPos();
}

const stepButton = (i, r) => rows.querySelector(`.rk-row[data-i="${i}"] .st[data-r="${r}"]`);

// Enter / Space toggle the step; the arrow keys move (Home / End: the row's ends)
function toggleStep(ch, r) {
  const on = !stepIsMine(ch, r);
  edit(() => setStep(ch, r, on));
  if (on) jam(ch.note, ch.voice, 8, ch.ins);
}
rows.addEventListener('click', (e) => {
  const b = e.target.closest('.st');
  if (!b || e.detail !== 0) return;         // the mouse uses pointerdown; this is a key
  const i = +b.closest('.rk-row').dataset.i;
  cur.i = i; cur.r = +b.dataset.r;
  toggleStep(app.rack[i], cur.r);
});
rows.addEventListener('keydown', (e) => {
  const b = e.target.closest?.('.st');
  if (!b || e.ctrlKey || e.metaKey || e.altKey) return;
  const shown = [...rows.querySelectorAll('.rk-row')].map((x) => +x.dataset.i);
  let k = shown.indexOf(+b.closest('.rk-row').dataset.i), r = +b.dataset.r;
  const len = app.song.patlen;
  if (e.key === 'ArrowLeft') r = Math.max(0, r - 1);
  else if (e.key === 'ArrowRight') r = Math.min(len - 1, r + 1);
  else if (e.key === 'ArrowUp') k = Math.max(0, k - 1);
  else if (e.key === 'ArrowDown') k = Math.min(shown.length - 1, k + 1);
  else if (e.key === 'Home') r = 0;
  else if (e.key === 'End') r = len - 1;
  else return;
  e.preventDefault(); e.stopPropagation();
  const old = stepButton(cur.i, cur.r);
  cur.i = shown[k]; cur.r = r;
  const nb = stepButton(cur.i, cur.r);
  if (!nb) return;
  if (old) old.tabIndex = -1;
  nb.tabIndex = 0;
  nb.focus();
});

function onPos() {
  if (app.view !== 'rack') return;
  rows.querySelectorAll('.st.now').forEach((b) => b.classList.remove('now'));
  if (app.playing && app.playPat === app.pat) {
    rows.querySelectorAll(`.st[data-r="${app.playRow}"]`).forEach((b) => b.classList.add('now'));
  }
}

// ---- steps: click to toggle, drag to paint ----
function setStep(ch, r, on) {
  const s = app.song, p = app.pat;
  const c = s.getCell(p, r, ch.voice);
  if (on) { c.note = ch.note; c.ins = ch.ins; c.vol = null; }
  else { c.note = 0; c.ins = 0; c.vol = null; }
  s.setCell(p, r, ch.voice, c);
}

function stepIsMine(ch, r) {
  const c = app.song.getCell(app.pat, r, ch.voice);
  return c.note && c.note < 97 && voiceInstruments(app.pat, ch.voice)[r] === ch.ins;
}

rows.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.st');
  if (!b || e.button !== 0) return;
  e.preventDefault();
  const ch = app.rack[+b.closest('.rk-row').dataset.i];
  cur.i = +b.closest('.rk-row').dataset.i; cur.r = +b.dataset.r;
  const paintOn = !stepIsMine(ch, +b.dataset.r);
  const before = app.song.data.slice();
  const done = new Set();
  const apply = (btn) => {
    const r = +btn.dataset.r;
    if (done.has(r)) return;
    done.add(r);
    setStep(ch, r, paintOn);
    if (paintOn) jam(ch.note, ch.voice, 8, ch.ins);
    songChanged();
    render();
  };
  apply(b);
  const move = (ev) => {
    const t = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.st');
    if (t && t.closest('.rk-row') && app.rack[+t.closest('.rk-row').dataset.i] === ch) apply(t);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    pushUndo(before);
    renderAll();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

rows.addEventListener('click', (e) => {
  const row = e.target.closest('.rk-row');
  if (!row) return;
  const i = +row.dataset.i, ch = app.rack[i];
  if (e.target.closest('.rk-name')) setIns(ch.ins);
  else if (e.target.closest('.rk-dn, .rk-up')) retune(ch, ch.note + (e.target.closest('.rk-up') ? 1 : -1));
  else if (e.target.closest('.rk-roll')) {
    app.rollVoice = ch.voice;
    selectIns(ch.ins);
    document.getElementById('tab-roll').click();
  } else if (e.target.closest('.rk-del')) {
    edit(() => { app.rack.splice(i, 1); });
    saveUI();
    showStatus('Channel removed from the rack; its notes stay in the patterns');
  }
});

rows.addEventListener('pointerdown', (e) => {   // hear the channel when its name is pressed
  const b = e.target.closest('.rk-name');
  if (!b) return;
  const ch = app.rack[+b.closest('.rk-row').dataset.i];
  jam(ch.note, ch.voice, 0xff, ch.ins);
  const up = () => { jamOff(ch.voice); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointerup', up);
});

// a new note for the channel: steps at the old note move with it
function retune(ch, note) {
  note = clamp(note, 1, 96);
  if (note === ch.note) return;
  const old = ch.note, p = app.pat, insOf = voiceInstruments(p, ch.voice);
  edit(() => {
    for (let r = 0; r < app.song.patlen; r++) {
      const c = app.song.getCell(p, r, ch.voice);
      if (c.note === old && insOf[r] === ch.ins) { c.note = note; app.song.setCell(p, r, ch.voice, c); }
    }
    ch.note = note;
  });
  saveUI();
  jam(note, ch.voice, 12, ch.ins);
}

// moving a channel to another voice moves its notes in every pattern
rows.addEventListener('change', async (e) => {
  const sel = e.target.closest('.rk-voice');
  if (!sel) return;
  const ch = app.rack[+sel.closest('.rk-row').dataset.i], to = +sel.value, from = ch.voice;
  if (to === from) return;
  // notes already on the new voice at the same rows would be replaced: ask
  let clash = 0;
  for (let p = 0; p < MAXPAT; p++) {
    const insOf = voiceInstruments(p, from);
    for (let r = 0; r < app.song.patlen; r++) {
      const c = app.song.getCell(p, r, from);
      if (c.note && c.note < 97 && insOf[r] === ch.ins && app.song.getCell(p, r, to).note) clash++;
    }
  }
  if (clash && !await ask(`Voice ${voiceName(to)} already has ${clash} note${clash > 1 ? 's' : ''} on the same rows. Replace ${clash > 1 ? 'them' : 'it'} with ${app.song.insName(ch.ins) || 'this line'}'s notes?`, 'Replace')) {
    sel.value = from;
    return;
  }
  edit(() => {
    for (let p = 0; p < MAXPAT; p++) {
      const insOf = voiceInstruments(p, from);
      for (let r = 0; r < app.song.patlen; r++) {
        const c = app.song.getCell(p, r, from);
        if (c.note && c.note < 97 && insOf[r] === ch.ins) {
          app.song.setCell(p, r, to, { ...c, ins: ch.ins });
          app.song.setCell(p, r, from, { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 });
        }
      }
    }
    ch.voice = to;
  });
  saveUI();
  showStatus(`${app.song.insName(ch.ins)} now plays on voice ${voiceName(to)}${clash ? ` (${clash} note${clash > 1 ? 's' : ''} replaced – Ctrl+Z brings them back)` : ''}`);
});

// Give a rack line another instrument (an instrument dropped on it): its
// steps stay and play the new sound in every pattern.
// Give a rack line another instrument: its notes in the open pattern (or,
// with all = true, in every pattern) play the new instrument.
export function setChannelIns(i, ins, all = false) {
  const ch = app.rack[i];
  if (!ch || ch.ins === ins) return;
  if (insChip(ins) !== chipOf(ch.voice)) {
    const c = insChip(ins), l = chipLabel(c);
    const an = /^[AEIOU]|^[AEFHILMNORSX][A-Z0-9]/.test(l);           // (an SSG, an FM, an ADPCM; a PSG)
    showStatus(`${an ? 'An' : 'A'} ${l} instrument plays on ${voiceCss(firstVoiceOf(c)) ? `the ${l} voices` : 'voices'} ${chipRange(c)}: drop it on ${an ? 'an' : 'a'} ${l} line or the empty rack`);
    return;
  }
  const old = ch.ins, v = ch.voice, s = app.song, note = ch.note;
  const other = (want) => app.rack.findIndex((c, k) => k !== i && c.voice === v && c.ins === want);
  const plays = (p, want) => {          // does this pattern play the instrument on the voice?
    const insOf = voiceInstruments(p, v);
    for (let r = 0; r < s.patlen; r++) { const c = s.getCell(p, r, v); if (c.note && c.note < 97 && insOf[r] === want) return true; }
    return false;
  };
  let changed = 0, oldLeft = false;
  edit(() => {
    for (let p = 0; p < MAXPAT; p++) {
      if (s.patternEmpty(p) || (!all && p !== app.pat)) continue;
      const insOf = voiceInstruments(p, v);
      for (let r = 0; r < s.patlen; r++) {
        const c = s.getCell(p, r, v);
        const isNote = c.note && c.note < 97;
        if ((isNote && insOf[r] === old) || c.ins === old) { c.ins = ins; s.setCell(p, r, v, c); changed++; }
      }
    }
    for (let p = 0; p < MAXPAT && !oldLeft; p++) if (!s.patternEmpty(p) && plays(p, old)) oldLeft = true;
    // one line per instrument and voice: a line for the new instrument, and
    // one for the old instrument while other patterns still play it
    const needNew = other(ins) < 0, needOld = oldLeft && other(old) < 0;
    if (needNew) ch.ins = ins;
    if (needNew && needOld) app.rack.splice(i + 1, 0, { ins: old, voice: v, note });
    if (!needNew && !needOld) app.rack.splice(i, 1);
  });
  saveUI();
  selectIns(ins);
  const from = s.insName(old) || 'The line', to = s.insName(ins);
  if (all) showStatus(`${from} → ${to} in every pattern`);
  else {
    const uses = Array.from({ length: s.length }, (_, k) => s.order(k)).filter((p) => p === app.pat).length;
    showStatus(`${from} → ${to} in pattern ${hex(app.pat)}${uses > 1 ? ` (it plays ${uses}× in the playlist)` : ''}`
      + `${oldLeft ? `; other patterns keep ${from}` : ''} – Shift+drop changes every pattern`);
  }
  if (!changed && !all) showStatus(`${from} plays no notes in pattern ${hex(app.pat)}: the line now plays ${to} here`);
  jam(note, v, 12, ins);
}

// a new rack line for an instrument, on the least used voice
export function addChannel(ins) {
  const chip = insChip(ins), voices = chipVoices(chip);
  if (!chipShown(app.system.chips[chip])) return;
  const used = voices.map((v) => app.rack.filter((c) => c.voice === v).length);
  const voice = voices[used.indexOf(Math.min(...used))];
  edit(() => { app.rack.push({ ins, voice, note: (app.octave) * 12 + 1 }); });
  saveUI();
  showStatus(`${app.song.insName(ins)} added on voice ${voiceName(voice)}`);
}

$('rk-add').onclick = () => addChannel(app.ins);

registerView({ render, onPos, onInsChanged: render });
