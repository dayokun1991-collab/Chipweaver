// Channel settings: the instrument / sound-effect editor.
import { NSMP, SMPMAX, STEPS, NWAVES, SCCINS, clamp, I_LEN, I_LOOP, I_SPEED, I_SHAPE, I_EMODE, I_EPERL, I_EPERH, I_NEXT, INSSZ, I_STEPS, STEPSZ } from '../mtk.js';
import { SHAPES } from '../hints.js';
import {
  app, $, hex, edit, registerView, renderAll, emit, songChanged, pushUndo, showStatus, setVal, jam, jamOff, insColor, saveUI,
  insLabel, esc, sharpCanvas, insChip, rememberIns, insBank, voiceIns, firstVoiceOf, insCss, chipLabel, chipRange, previewVoice, previewNote, keepFocus,
} from '../core.js';
import { WAVES } from '../sccdefaults.js';
import { renderKnobs } from './insknobs.js';
import { KIT, kitSample, toLevels, resample, levelToAudio, SMP_RATE } from '../samples.js';

// a wavetable instrument (the MSX's SCC, the PC Engine) and the step flags its chip has
const isWaveIns = (i) => !!app.system.chips[insChip(i)].wave;
const insFlags = (i) => app.system.chips[insChip(i)].stepFlags || [1, 2, 4, 8];
// a row of the step editor; the step's 0-31 byte is what it is on the
// instrument's chip (noise period, waveform, duty, FM sound)
function stepRow(i, key) {
  const r0 = STEP_ROWS.find((x) => x.key === key), chip = app.system.chips[insChip(i)];
  if (key !== 3) return r0;
  if (chip.byteRow) return { ...r0, ...chip.byteRow };
  return chip.wave ? { ...r0, label: 'WAV', title: chip.waveTitle || 'Waveform 0-31 for this step' } : r0;
}
// what the instrument's chip has: the AY's envelope, sample drums, the knobs editor
const chipHas = (i, what) => !!app.system.chips[insChip(i)][what];

const STEP_ROWS = [
  { key: 1, label: 'ARP', min: -96, max: 96, signed: true, title: 'Semitones added to the note' },
  { key: 2, label: 'SWP', min: -128, max: 127, signed: true, title: 'Pitch sweep added every tick (minus = up)' },
  { key: 3, label: 'NOI', min: 0, max: 31, title: 'Noise period 0-31 (needs N on)' },
];
const FLAGS = [{ bit: 1, label: 'T', title: 'Tone on' }, { bit: 2, label: 'N', title: 'Noise on' }, { bit: 4, label: 'E', title: 'Hardware envelope' },
  { bit: 8, label: 'F', title: 'Fine pitch: SWP is a fixed offset on this step, not added up every tick' }];

// an instrument of a chip's bank (on the MSX 1-15: PSG; SCCINS + 1-15: SCC)
export function setIns(i) {
  const chip = app.system.chips[insChip(i)];
  app.ins = clamp(i, chip.bank + 1, chip.bank + chip.count);
  rememberIns(app.ins);
  if (isWaveIns(app.ins)) app.wave = app.song.stepByte(app.ins, 0, 3) & 31;
  renderAll();
}

// two editor styles for the same instrument: classic (numbers) or knobs
export function setInsUi(ui) {
  app.insUi = ui === 'knobs' ? 'knobs' : 'classic';
  document.querySelectorAll('.ins-ui [data-ui]').forEach((b) => b.setAttribute('aria-checked', b.dataset.ui === app.insUi));
  $('ins-classic').hidden = app.insUi !== 'classic';
  $('ins-knobs').hidden = app.insUi !== 'knobs';
  render();
}
document.querySelector('.ins-ui').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ui]');
  if (!b) return;
  setInsUi(b.dataset.ui);
  saveUI();
});

function render() {
  const s = app.song, i = app.ins;
  const scc = isWaveIns(i);
  $('ins-title').textContent = `${insCss(i) ? `${chipLabel(insChip(i))} ` : ''}${insLabel(i)} ${s.insName(i)}`;
  $('ins-title').style.color = insColor(i);
  const box = document.querySelector('.instr'), knobs = !scc && chipHas(i, 'knobs');
  box.classList.toggle('scc', scc);
  box.classList.toggle('no-env', !chipHas(i, 'env'));
  box.classList.toggle('no-smp', !chipHas(i, 'samples'));
  box.classList.toggle('no-knobs', !knobs);
  box.classList.toggle('fm', chipHas(i, 'fm'));
  setVal('ins-name', s.insName(i));
  renderNext();
  if (!knobs) {                      // a wavetable instrument (the SCC's) or a chip without knobs: the classic editor
    $('ins-classic').hidden = false;
    $('ins-knobs').hidden = true;
  } else {
    $('ins-classic').hidden = app.insUi !== 'classic';
    $('ins-knobs').hidden = app.insUi !== 'knobs';
  }
  if (chipHas(i, 'samples')) renderSample();   // (also on chips without knobs: the NES's DPCM, the Mega Drive's DAC)
  if (app.insUi === 'knobs' && knobs) { renderKnobs(); markStep(app.shownStep); return; }
  setVal('ins-len', s.insByte(i, I_LEN));
  setVal('ins-speed', s.insByte(i, I_SPEED));
  setVal('ins-eper', s.insByte(i, I_EPERL) | (s.insByte(i, I_EPERH) << 8));
  const loopSel = $('ins-loop');
  if (!loopSel.options.length) {
    loopSel.add(new Option('none (hold)', 255));
    for (let k = 0; k < STEPS; k++) loopSel.add(new Option(`to step ${k}`, k));
  }
  const lp = s.insByte(i, I_LOOP), ln = s.insByte(i, I_LEN);
  loopSel.value = lp < 16 && lp < ln ? lp : 255;    // a loop past the end does nothing
  [...loopSel.options].forEach((o) => { if (+o.value !== 255) o.disabled = +o.value >= ln; });
  const shape = $('ins-shape');
  if (!shape.options.length) SHAPES.forEach((t, k) => shape.add(new Option(t, k)));
  shape.value = s.insByte(i, I_SHAPE) & 15;
  $('ins-emode').value = Math.min(4, s.insByte(i, I_EMODE));
  renderSteps();
  if (scc) renderWave();
  if (chipHas(i, 'fm')) emit('onFmPatch');
}

// ---- SCC waveforms ----
function renderWave() {
  const sel = $('wave-num'), s = app.song;
  app.wave = clamp(app.wave ?? 0, 0, NWAVES - 1);
  // which instruments use each waveform
  const users = Array.from({ length: NWAVES }, () => []);
  for (let k = 1; k < 16; k++) {
    const i = SCCINS + k, len = s.insByte(i, I_LEN);
    for (let st = 0; st < len; st++) { const w = s.stepByte(i, st, 3) & 31; if (!users[w].includes(k)) users[w].push(k); }
  }
  sel.innerHTML = Array.from({ length: NWAVES }, (_, w) => `<option value="${w}">${w}${users[w].length ? ` · used by ${users[w].map((k) => hex(k, 1)).join(' ')}` : ''}</option>`).join('');
  sel.value = app.wave;
  const pre = $('wave-preset');
  if (pre.options.length < 2) WAVES.forEach(([name, w], k) => { if (w.some((x) => x)) pre.add(new Option(name, k)); });
  if (document.activeElement !== pre) pre.value = '';   // (while it has focus the arrow keys go on from the one chosen)
  $('wave-note').textContent = app.system.chips[insChip(app.ins)].waveNote || '';
  const lv = app.system.chips[insChip(app.ins)].waveLevels;
  $('wave-canvas').title = `Draw the waveform: 32 steps, -128 to 127${lv ? ` (the chip plays ${lv} levels: ↑ ↓ move by one)` : ''}. Keys: ← → choose a step, ↑ ↓ change it (Shift: by more), Home/End: top/bottom`;
  drawWave();
}

function drawWave() {
  const cv = $('wave-canvas');
  if (!cv.getContext) return;
  const W = 512, H = 128, g = sharpCanvas(cv, W, H), v = app.song.getWave(app.wave);
  g.clearRect(0, 0, W, H);
  g.strokeStyle = 'rgba(255,255,255,.15)';
  g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
  g.fillStyle = insColor(app.ins);
  const bw = W / 32;
  v.forEach((x, k) => {
    const y = H / 2 - (x / 128) * (H / 2);
    g.fillRect(k * bw + 1, Math.min(y, H / 2), bw - 2, Math.max(2, Math.abs(y - H / 2)));
  });
  // the step the keys change, while the canvas has the focus
  if (document.activeElement === cv) {
    g.strokeStyle = '#ff9c28'; g.lineWidth = 2;
    g.strokeRect(waveCur * bw + 1, 1, bw - 2, H - 2);
    g.lineWidth = 1;
  }
  cv.setAttribute('aria-valuenow', v[waveCur]);
  cv.setAttribute('aria-valuetext', `step ${waveCur + 1} of 32: ${v[waveCur]}`);
}

// the waveform from the keyboard: ← → choose a step, ↑ ↓ change it
// (a run of keys is one undo step: it ends when the focus or the mouse moves,
// or with another key, such as Ctrl+Z)
let waveCur = 0, waveRun = false;
$('wave-canvas').addEventListener('focus', () => { waveRun = false; drawWave(); });
$('wave-canvas').addEventListener('blur', () => { waveRun = false; drawWave(); });
$('wave-canvas').addEventListener('keydown', (e) => {
  // one key press: one level the chip can play (the SCC: 256; the Game Boy: 16)
  const step = 256 / (app.system.chips[insChip(app.ins)]?.waveLevels || 256);
  const w = app.song.getWave(app.wave), big = e.shiftKey ? Math.max(16, step * 4) : step;
  let v = w[waveCur];
  switch (e.key) {
    case 'ArrowLeft': case 'ArrowRight':      // another step: nothing changes
      waveCur = (waveCur + (e.key === 'ArrowLeft' ? 31 : 1)) % 32;
      e.preventDefault(); e.stopPropagation();
      drawWave();
      return;
    case 'ArrowUp': v += big; break;
    case 'ArrowDown': v -= big; break;
    case 'PageUp': v += 32; break;
    case 'PageDown': v -= 32; break;
    case 'Home': v = 127; break;
    case 'End': v = -128; break;
    default: if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) waveRun = false; return;
  }
  e.preventDefault();
  e.stopPropagation();
  v = clamp(v, -128, 127);
  if (v !== w[waveCur]) {
    const before = app.song.data.slice();
    w[waveCur] = v;
    app.song.setWave(app.wave, w);
    if (!waveRun) pushUndo(before);
    waveRun = true;
    songChanged();
  }
  drawWave();
});

$('wave-num').addEventListener('change', (e) => { app.wave = +e.target.value; waveRun = false; drawWave(); });
$('wave-preset').addEventListener('change', (e) => {
  if (e.target.value === '') return;
  const [name, w] = WAVES[+e.target.value];
  edit(() => { app.song.setWave(app.wave, w); });
  emit('onInsChanged');
  showStatus(`Waveform ${app.wave}: ${name}`);
});
$('wave-hear').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const v = firstVoiceOf(insChip(app.ins));
  jam(previewNote(), v, 0xff, app.ins, app.wave);   // the waveform shown, at the pitch of ▶ Test
  const up = () => { jamOff(v); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointerup', up);
});
// draw: one undo step per stroke
$('wave-canvas').addEventListener('pointerdown', (e) => {
  waveRun = false;
  const cv = e.currentTarget, before = app.song.data.slice();
  cv.setPointerCapture(e.pointerId);
  let last = null;
  const at = (ev) => {
    const b = cv.getBoundingClientRect();
    const k = clamp(Math.floor(((ev.clientX - b.left) / b.width) * 32), 0, 31);
    const y = clamp(Math.round((0.5 - (ev.clientY - b.top) / b.height) * 256), -128, 127);
    const w = app.song.getWave(app.wave);
    // fill between the last point and this one, so a fast stroke leaves no gaps
    const from = last ?? [k, y];
    const n = Math.abs(k - from[0]);
    for (let j = 0; j <= n; j++) {
      const kk = n ? from[0] + Math.sign(k - from[0]) * j : k;
      w[kk] = n ? Math.round(from[1] + (y - from[1]) * (j / n)) : y;
    }
    app.song.setWave(app.wave, w);
    last = [k, y];
    drawWave();
    songChanged();
  };
  at(e);
  const move = (ev) => at(ev);
  const up = () => {
    cv.removeEventListener('pointermove', move);
    cv.removeEventListener('pointerup', up);
    if (before.some((b, i) => b !== app.song.data[i])) pushUndo(before);
    renderWave();
  };
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerup', up);
});

// "then play": a chained instrument continues after the last step (more than 16 steps)
function renderNext() {
  const s = app.song, i = app.ins, sel = $('ins-next'), bank = insBank(i);
  let h = '<option value="0">nothing (loop or hold)</option>';
  for (let k = 1; k < 16; k++) h += `<option value="${k}">${hex(k, 1)} ${esc(s.insName(bank + k))}${bank + k === i ? ' (itself)' : ''}</option>`;
  sel.innerHTML = h;
  sel.value = s.insByte(i, I_NEXT) & 15;
  // the whole chain, as the player will follow it (in the same bank)
  const seen = [i & 15];
  let n = s.insByte(i, I_NEXT) & 15, total = s.insByte(i, I_LEN);
  while (n && !seen.includes(n)) { seen.push(n); total += s.insByte(bank + n, I_LEN); n = s.insByte(bank + n, I_NEXT) & 15; }
  $('ins-chain').textContent = seen.length > 1 || n
    ? `${seen.map((k) => hex(k, 1)).join(' → ')}${n ? ` → ${hex(n, 1)} …` : ''}: ${total} steps${n ? ', then round again' : ''}`
    : '';
}

// a sample's length in seconds: 0.40 s, or 0.004 s for very short ones
const smpSecs = (L) => `${(L / SMP_RATE).toFixed(L / SMP_RATE >= 0.1 ? 2 : 3)} s`;

// sample drums: the instrument's shape byte holds the sample number (high nibble)
function renderSample() {
  const s = app.song, k = s.insByte(app.ins, I_SHAPE) >> 4, sel = $('ins-smp');
  let h = '<option value="0">none</option>';
  for (let j = 1; j < NSMP; j++) {
    const L = s.sampleLength(j);
    h += `<option value="${j}">${j}${L ? ` · ${smpSecs(L)}` : ' · empty'}</option>`;
  }
  sel.innerHTML = h;
  sel.value = k;
  $('smp-edit').hidden = !k;
  const kit = $('smp-kit');
  if (kit.options.length < 2) KIT.forEach((d, j) => kit.add(new Option(d.name, j)));
  if (document.activeElement !== kit) kit.value = '';
  let used = 0;
  for (let j = 1; j < NSMP; j++) used += (s.sampleLength(j) + 1) >> 1;
  $('smp-info').textContent = !k ? (used ? `samples use ${used} bytes of the song` : '')
    : !s.sampleLength(k) ? 'Empty: pick a drum or a sound file below'
      : app.system.sampleInfo ? `${app.system.sampleInfo} Samples use ${used} bytes.`
      : app.system.sampleVoice != null
        ? `Plays on voice ${app.system.voiceNames[app.system.sampleVoice]} when this instrument plays there (▶ Test plays it there); samples use ${used} bytes.`
        : `Replaces the voice's tone while it plays; samples use ${used} bytes. One sample plays at a time: a new one cuts the one playing (in the same row, C wins over B and B over A).${app.system.id === 'msx' ? ' The MSX spends ¾ of its time on a playing sample.' : ''}`;
  drawSample(k);
}

function drawSample(k) {
  const cv = $('smp-wave');
  if (!k || !cv.getContext) return;
  const w = 480, h = 56, g = sharpCanvas(cv, w, h);
  g.clearRect(0, 0, w, h);
  const v = app.song.getSample(k);
  g.strokeStyle = insColor(app.ins);
  g.beginPath();
  const n = SMPMAX;                            // the same scale for every sample: 0.40 s
  for (let x = 0; x < w; x++) {
    const a = Math.floor(x * n / w), b = Math.max(a + 1, Math.floor((x + 1) * n / w));
    if (a >= v.length) break;
    let lo = 1, hi = -1;
    for (let i = a; i < b && i < v.length; i++) { const y = levelToAudio(v[i]); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    g.moveTo(x + 0.5, (1 - hi) * h / 2); g.lineTo(x + 0.5, (1 - lo) * h / 2 + 1);
  }
  g.stroke();
}

// (on the Neo Geo a sample makes an instrument a sample one: a change of chip is told)
function chipMoved(before) {
  const now = insChip(app.ins);
  if (now === before) return '';
  const name = app.song.insName(app.ins) || `instrument ${insLabel(app.ins)}`;
  return ` · ${name} is now ${/^[AEIOU]|^[AEFHILMNORSX][A-Z0-9]/.test(chipLabel(now)) ? 'an' : 'a'} ${chipLabel(now)} instrument: it plays on voices ${chipRange(now)}`;
}
function setSample(values, label) {
  const k = app.song.insByte(app.ins, I_SHAPE) >> 4;
  if (!k) return;
  const before = insChip(app.ins);
  edit(() => { app.song.setSample(k, values); });
  emit('onInsChanged');
  const moved = chipMoved(before);
  if (label || moved) showStatus(`Sample ${k}: ${label || 'changed'}${moved}`);
}

let barCur = 0;                        // the volume bar that Tab reaches
function renderSteps() {
  const s = app.song, i = app.ins, len = s.insByte(i, I_LEN), loop = s.insByte(i, I_LOOP);
  let h = '<span class="lab"></span>';
  for (let k = 0; k < STEPS; k++) h += `<span class="hd${k === loop && loop < len ? ' loop' : ''}${k >= len ? ' off' : ''}" data-hd="${k}" title="${k === loop ? 'loops back here' : ''}">${hex(k, 1)}</span>`;
  h += '<span class="lab">VOL</span>';
  for (let k = 0; k < STEPS; k++) {
    const v = s.stepByte(i, k, 0) & 15;
    h += `<div class="bar${k >= len ? ' off' : ''}" data-step="${k}" title="Volume ${v} (keys: ↑ ↓, ← → for the next step)" role="slider" aria-label="VOL step ${k}" aria-valuemin="0" aria-valuemax="15" aria-valuenow="${v}" tabindex="${k === barCur ? 0 : -1}"><i style="height:${(v / 15) * 100}%"></i><span>${hex(v, 1)}</span></div>`;
  }
  for (const r0 of STEP_ROWS) {
    const r = stepRow(i, r0.key);
    h += `<span class="lab" title="${r.title}">${r.label}</span>`;
    for (let k = 0; k < STEPS; k++) {
      let v = s.stepByte(i, k, r.key);
      if (r.signed && v > 127) v -= 256;
      if (r.key === 3) v &= 31;
      h += `<input type="text" inputmode="numeric" class="${k >= len ? 'off' : ''}" data-step="${k}" data-key="${r.key}" value="${v}" aria-label="${r.label} step ${k}" title="${r.title}, step ${k} (${r.min}…${r.max}, wheel to change)">`;
    }
  }
  for (const f of FLAGS) {
    if (!insFlags(i).includes(f.bit)) continue;   // (the SCC has no noise or envelope)
    h += `<span class="lab" title="${f.title}">${f.label}</span>`;
    for (let k = 0; k < STEPS; k++) {
      const on = !!(s.stepByte(i, k, 4) & f.bit);
      h += `<button class="tg${k >= len ? ' off' : ''}" data-step="${k}" data-bit="${f.bit}" aria-pressed="${on}" title="${f.title}, step ${k}">${on ? f.label : '·'}</button>`;
    }
  }
  keepFocus($('steps'), () => { $('steps').innerHTML = h; });
  $('steps').style.setProperty('--ins', insColor(i));
  markStep(app.shownStep);
}

function markStep(step) {
  document.querySelectorAll('.ins-edit .hd').forEach((el) => el.classList.toggle('now', +el.dataset.hd === step));
}

function onLevels(m) {
  const st = m.ch.findIndex((c, v) => c.active && voiceIns(v, c.cur ?? c.ins) === app.ins);   // along a chain: the instrument actually playing
  const step = st >= 0 ? m.ch[st].step : -1;
  if (step !== app.shownStep) { app.shownStep = step; markStep(step); }
}

// instrument edits redraw this window and the names elsewhere
// (a change that changes nothing makes no undo step)
function insEdit(fn, steps = true) {
  const o = app.song.insOffset(app.ins), before = app.song.data.slice(o, o + INSSZ);
  edit(() => { fn(); return app.song.data.subarray(o, o + INSSZ).some((b, i) => b !== before[i]); }, false);
  if (steps) render();   // shows the value kept (clamped)
  emit('onInsChanged');
}

// the name: typing it is one undo step, not one per letter
let nameBefore = null;
$('ins-name').addEventListener('focus', () => { nameBefore = app.song.data.slice(); });
$('ins-name').addEventListener('input', (e) => { app.song.setInsName(app.ins, e.target.value); songChanged(); emit('onInsChanged'); });
$('ins-name').addEventListener('blur', () => {
  if (nameBefore && nameBefore.some((b, i) => b !== app.song.data[i])) pushUndo(nameBefore);
  nameBefore = null;
});
// more steps: the new ones start as a copy of the last one (so they sound)
// (a field left empty changes nothing: it shows the value again)
const typed = (e) => (e.target.value.trim() === '' || Number.isNaN(+e.target.value) ? null : +e.target.value);
$('ins-len').addEventListener('change', (e) => { const v = typed(e); if (v == null) { render(); return; } insEdit(() => { app.song.setInsLen(app.ins, clamp(v, 1, 16)); }); });
$('ins-speed').addEventListener('change', (e) => { const v = typed(e); if (v == null) { render(); return; } insEdit(() => { app.song.setInsByte(app.ins, I_SPEED, clamp(v, 1, 63)); }); });
$('ins-loop').addEventListener('change', (e) => insEdit(() => { app.song.setInsByte(app.ins, I_LOOP, +e.target.value); }));
$('ins-shape').addEventListener('change', (e) => insEdit(() => { app.song.setInsByte(app.ins, I_SHAPE, (app.song.insByte(app.ins, I_SHAPE) & 0xf0) | +e.target.value); }));
$('ins-smp').addEventListener('change', (e) => {
  const before = insChip(app.ins);
  insEdit(() => { app.song.setInsByte(app.ins, I_SHAPE, (app.song.insByte(app.ins, I_SHAPE) & 15) | (+e.target.value << 4)); });
  const moved = chipMoved(before);
  if (moved) showStatus(moved.slice(3));
});
$('smp-kit').addEventListener('change', (e) => {
  if (e.target.value === '') return;
  const d = KIT[+e.target.value];
  setSample(kitSample(+e.target.value), d.name);
});
$('smp-clear').addEventListener('click', () => setSample(new Uint8Array(0), 'cleared'));
$('smp-wav').addEventListener('click', () => $('smp-file').click());
$('smp-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) await loadSampleFile(await f.arrayBuffer(), f.name);
});
// any sound file the browser can decode -> mono at the sample rate -> 4-bit levels
export async function loadSampleFile(buf, name) {
  try {
    const ctx = new OfflineAudioContext(1, 1, 44100);
    const a = await ctx.decodeAudioData(buf);
    const mono = new Float32Array(a.length);
    for (let c = 0; c < a.numberOfChannels; c++) { const d = a.getChannelData(c); for (let i = 0; i < d.length; i++) mono[i] += d[i] / a.numberOfChannels; }
    const peakOf = (d) => { let p = 0; for (const v of d) p = Math.max(p, Math.abs(v)); return p; };
    // stereo whose sides cancel out (out of phase): the left side alone
    let src = mono, note = '';
    if (a.numberOfChannels > 1 && peakOf(mono) < 1e-3 && peakOf(a.getChannelData(0)) >= 1e-3) { src = a.getChannelData(0); note = '; its sides cancel out, so the left side is used'; }
    const x = resample(src, a.sampleRate), cut = Math.floor(src.length * SMP_RATE / a.sampleRate) > SMPMAX;
    const peak = peakOf(x);
    if (x.length < 8) { showStatus(`${name} is too short for a sample drum (the sample is kept as it was)`); return; }
    if (peak < 1e-3) { showStatus(`${name} is silent (the sample is kept as it was)`); return; }
    // a very quiet sound is made louder, but not by more than 16× (its noise would be loud too)
    const gain = Math.min(1, peak * 16);
    if (gain < 1) note += '; it is very quiet: made 16× louder, not to full volume';
    setSample(toLevels(x, gain), `${name}${cut ? ` (cut to ${(SMPMAX / SMP_RATE).toFixed(2)} s)` : ''}${note}`);
  } catch {
    showStatus(`${name}: not a sound file this browser can read`);
  }
}
$('ins-next').addEventListener('change', (e) => insEdit(() => { app.song.setInsByte(app.ins, I_NEXT, +e.target.value); }));
$('ins-emode').addEventListener('change', (e) => insEdit(() => { app.song.setInsByte(app.ins, I_EMODE, +e.target.value); }));
$('ins-eper').addEventListener('change', (e) => typed(e) == null ? render() : insEdit(() => {
  const v = clamp(typed(e), 0, 65535);
  app.song.setInsByte(app.ins, I_EPERL, v & 255);
  app.song.setInsByte(app.ins, I_EPERH, v >> 8);
}));

const steps = $('steps');
steps.addEventListener('change', (e) => {
  const t = e.target;
  if (t.tagName !== 'INPUT') return;
  const key = +t.dataset.key, r = stepRow(app.ins, key);
  const v = parseInt(t.value, 10);
  if (Number.isNaN(v)) { renderSteps(); return; }
  // the box is updated where it is (a redraw now would replace the box and
  // lose the focus that Tab or Enter is moving)
  const kept = clamp(v, r.min, r.max);
  t.value = kept;
  insEdit(() => { app.song.setStepByte(app.ins, +t.dataset.step, key, kept); }, false);
  // the waveform editor shows the wave of step 0
  if (isWaveIns(app.ins) && key === 3 && +t.dataset.step === 0 && app.wave !== kept) { app.wave = kept; renderWave(); }
});
steps.addEventListener('wheel', (e) => {
  const t = e.target;
  if (t.tagName !== 'INPUT') return;
  e.preventDefault();
  const key = +t.dataset.key, r = stepRow(app.ins, key);
  const v = clamp(+t.value + (e.deltaY < 0 ? 1 : -1), r.min, r.max);
  t.value = v;
  insEdit(() => { app.song.setStepByte(app.ins, +t.dataset.step, key, v); }, false);
}, { passive: false });
steps.addEventListener('click', (e) => {
  const b = e.target.closest('.tg');
  if (!b) return;
  const k = +b.dataset.step, f = FLAGS.find((x) => x.bit === +b.dataset.bit);
  insEdit(() => { app.song.setStepByte(app.ins, k, 4, app.song.stepByte(app.ins, k, 4) ^ f.bit); }, false);
  const on = !!(app.song.stepByte(app.ins, k, 4) & f.bit);   // the button keeps the focus
  b.setAttribute('aria-pressed', on);
  b.textContent = on ? f.label : '·';
});

// volume bars: drag up and down, across several steps (one undo step)
function barSet(e) {
  const bar = document.elementFromPoint(e.clientX, e.clientY)?.closest('#steps .bar');
  if (!bar) return;
  const rect = bar.getBoundingClientRect();
  const v = clamp(Math.round(((rect.bottom - e.clientY) / rect.height) * 15), 0, 15);
  const k = +bar.dataset.step;
  if (app.song.stepByte(app.ins, k, 0) === v) return;
  app.song.setStepByte(app.ins, k, 0, v);
  bar.querySelector('i').style.height = `${(v / 15) * 100}%`;
  bar.querySelector('span').textContent = hex(v, 1);
  bar.title = `Volume ${v}`;
  bar.setAttribute('aria-valuenow', v);
  songChanged();
}

// volume bars from the keyboard: ↑ ↓ change the volume, ← → go to the next bar
let barRun = false;                     // a run of keys on the bars: one undo step
steps.addEventListener('focusout', () => { barRun = false; });
steps.addEventListener('keydown', (e) => {
  const bar = e.target.closest?.('.bar');
  if (!bar) return;
  const k = +bar.dataset.step, old = app.song.stepByte(app.ins, k, 0) & 15;
  let v = old;
  if (e.key === 'ArrowUp') v++;
  else if (e.key === 'ArrowDown') v--;
  else if (e.key === 'PageUp' || e.key === 'Home') v = 15;
  else if (e.key === 'PageDown' || e.key === 'End') v = 0;
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault(); e.stopPropagation();
    const next = steps.querySelector(`.bar[data-step="${clamp(k + (e.key === 'ArrowLeft' ? -1 : 1), 0, STEPS - 1)}"]`);
    const was = barRun;
    bar.tabIndex = -1; next.tabIndex = 0; barCur = +next.dataset.step; next.focus();
    barRun = was;                       // focusout reset it: the run goes on
    return;
  } else { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) barRun = false; return; }
  e.preventDefault(); e.stopPropagation();
  v = clamp(v, 0, 15);
  if (v === old) return;
  const before = app.song.data.slice();
  app.song.setStepByte(app.ins, k, 0, (app.song.stepByte(app.ins, k, 0) & 0xf0) | v);
  bar.querySelector('i').style.height = `${(v / 15) * 100}%`;
  bar.querySelector('span').textContent = hex(v, 1);
  bar.title = `Volume ${v} (keys: ↑ ↓, ← → for the next step)`;
  bar.setAttribute('aria-valuenow', v);
  if (!barRun) pushUndo(before);
  barRun = true;
  songChanged();
});
steps.addEventListener('pointerdown', (e) => {
  barRun = false;
  if (!e.target.closest('.bar')) return;
  e.preventDefault();
  const before = app.song.data.slice();
  barSet(e);
  const move = (ev) => barSet(ev);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (before.some((x, i) => x !== app.song.data[i])) pushUndo(before);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

$('ins-test').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const v = previewVoice();                 // (an instrument with a sample drum: on the voice that plays it)
  jam(previewNote(), v);
  const up = () => { jamOff(v); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointerup', up);
});
$('ins-copy').onclick = () => {
  const o = app.song.insOffset(app.ins);
  app.clipIns = app.song.data.slice(o, o + 96);
  // a paste into another song needs the sample itself, not this song's slot number
  app.clipFrom = app.song;
  const k = app.clipIns[I_SHAPE] >> 4;
  app.clipSmp = !isWaveIns(app.ins) && k && app.song.sampleLength(k) ? app.song.getSample(k) : null;
  showStatus(`Instrument ${insLabel(app.ins)} copied`);
};
$('ins-paste').onclick = () => {
  if (!app.clipIns) { showStatus('Copy an instrument first'); return; }
  // the SCC voices have no noise or hardware envelope: drop those flags (the
  // SCC editor does not show them, and E would make the voice silent)
  const scc = isWaveIns(app.ins);
  const notes = [];
  let dropped = 0;                                         // the flags the pasted steps had that this chip lacks
  edit(() => {
    const o = app.song.insOffset(app.ins);
    app.song.data.set(app.clipIns, o);
    if (app.clipFrom !== app.song) {
      // from another song: its chain pointed at that song's instruments,
      // and its sample drum comes with it
      if (app.song.data[o + I_NEXT]) { app.song.data[o + I_NEXT] = 0; notes.push('its "then play" chain is left out'); }
      app.song.data[o + I_SHAPE] &= 15;
      if (app.clipSmp && !scc) {
        const slot = app.song.sampleSlot(app.clipSmp);
        if (slot > 0) {
          if (!app.song.sampleLength(slot)) app.song.setSample(slot, app.clipSmp);
          app.song.data[o + I_SHAPE] |= slot << 4;
          notes.push(`its sample drum is sample ${slot}`);
        } else notes.push('its sample drum is left out: no sample slot is free');
      }
    }
    const drop = [2, 4].filter((b) => !insFlags(app.ins).includes(b)).reduce((a, b) => a | b, 0);
    for (let k = 0; k < STEPS; k++) dropped |= app.song.data[o + I_STEPS + k * STEPSZ + 4] & drop;
    if (drop) for (let k = 0; k < STEPS; k++) app.song.data[o + I_STEPS + k * STEPSZ + 4] &= ~drop;
    if (scc) {
      app.wave = app.song.stepByte(app.ins, 0, 3) & 31;    // the editor shows the pasted wave
    }
  });
  if (dropped) notes.push(`the ${dropped === 6 ? 'noise and envelope flags are' : dropped & 4 ? 'envelope flag is' : 'noise flag is'} left out on the ${chipLabel(insChip(app.ins))}`);
  showStatus(notes.length ? `Pasted (${notes.join('; ')})` : 'Pasted');
};

registerView({ render, onLevels });
