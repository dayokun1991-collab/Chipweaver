// Channel settings, "Knobs" style: the same instrument as the classic
// editor, shown as turning knobs and step sliders.
import { STEPS, clamp, I_LEN, I_LOOP, I_SPEED, I_SHAPE, I_EMODE, I_EPERL, I_EPERH, INSSZ } from '../mtk.js';
import { SHAPES } from '../hints.js';
import { app, $, hex, edit, emit, songChanged, pushUndo, insColor, jam, previewVoice, previewNote, keepFocus } from '../core.js';

const ib = (k) => app.song.insByte(app.ins, k);
const setIb = (k, v) => app.song.setInsByte(app.ins, k, v);
const EMODES = ['Fixed', 'Oct −1', 'Buzz', 'Oct +1', 'Oct +2'];

// ---- the knobs ----
const KNOBS = {
  len: {
    label: 'Steps', min: 1, max: 16, def: 1, title: 'How many steps the sound has',
    get: () => ib(I_LEN), set: (v) => app.song.setInsLen(app.ins, v), text: (v) => v,
  },
  loop: {
    label: 'Loop', min: -1, get max() { return Math.max(0, ib(I_LEN) - 1); }, def: -1,   // (a step of the sound)
    title: 'After the last step, go back to this step (hold: stay on the last step)',
    get: () => (ib(I_LOOP) < 16 && ib(I_LOOP) < ib(I_LEN) ? ib(I_LOOP) : -1), set: (v) => setIb(I_LOOP, v < 0 || v >= ib(I_LEN) ? 255 : v),
    text: (v) => (v < 0 ? 'hold' : `→ ${hex(v, 1)}`),
  },
  speed: {
    label: 'Speed', min: 1, max: 63, def: 1, title: 'Frames per step: turn up for a slower sound',
    get: () => ib(I_SPEED), set: (v) => setIb(I_SPEED, v), text: (v) => `${v} fr`,
  },
  shape: {
    label: 'Shape', min: 0, max: 15, def: 0, title: 'Envelope shape (heard on steps with E on)',
    get: () => ib(I_SHAPE) & 15, set: (v) => setIb(I_SHAPE, (ib(I_SHAPE) & 0xf0) | v), text: (v) => SHAPES[v].slice(2, 6),
  },
  emode: {
    label: 'Env pitch', min: 0, max: 4, def: 0, title: 'Envelope speed: fixed (Period knob) or following the note',
    get: () => Math.min(4, ib(I_EMODE)), set: (v) => setIb(I_EMODE, v), text: (v) => EMODES[v],
  },
  eper: {
    label: 'Period', min: 0, max: 65535, def: 0, log: true, title: 'Envelope period when Env pitch is Fixed (bigger = slower)',
    get: () => ib(I_EPERL) | (ib(I_EPERH) << 8), set: (v) => { setIb(I_EPERL, v & 255); setIb(I_EPERH, v >> 8); }, text: (v) => v,
  },
};
const pos = (k, v) => (k.log ? Math.log1p(v) / Math.log1p(k.max) : (v - k.min) / (k.max - k.min));
const valAt = (k, p) => clamp(k.log ? Math.round(Math.expm1(p * Math.log1p(k.max))) : Math.round(k.min + p * (k.max - k.min)), k.min, k.max);

const A0 = -135, A1 = 135;
const pt = (a, r) => { const t = ((a - 90) * Math.PI) / 180; return [24 + r * Math.cos(t), 24 + r * Math.sin(t)]; };
function arc(a0, a1, r) {
  const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
function knobSvg(p) {
  const a = A0 + p * (A1 - A0), [x, y] = pt(a, 11);
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><path class="kn-track" d="${arc(A0, A1, 20)}"/>`
    + `${p > 0.002 ? `<path class="kn-arc" d="${arc(A0, a, 20)}"/>` : ''}`
    + `<circle class="kn-cap" cx="24" cy="24" r="15"/><line class="kn-ptr" x1="${pt(a, 4)[0].toFixed(2)}" y1="${pt(a, 4)[1].toFixed(2)}" x2="${x.toFixed(2)}" y2="${y.toFixed(2)}"/></svg>`;
}
function knobHTML(key) {
  const k = KNOBS[key], v = k.get();
  return `<div class="knob" data-k="${key}" role="slider" tabindex="0" title="${k.title}" aria-label="${k.label}"
    aria-valuemin="${k.min}" aria-valuemax="${k.max}" aria-valuenow="${v}" aria-valuetext="${k.text(v)}">
    ${knobSvg(pos(k, v))}<span class="kn-val">${k.text(v)}</span><span class="kn-lab">${k.label}</span></div>`;
}
function updateKnob(el) {
  const k = KNOBS[el.dataset.k], v = k.get();
  el.querySelector('svg').outerHTML = knobSvg(pos(k, v));
  el.querySelector('.kn-val').textContent = k.text(v);
  el.setAttribute('aria-valuenow', v);
  el.setAttribute('aria-valuetext', k.text(v));
}

// ---- the step lanes ----
const LANES = [
  { key: 0, label: 'Volume', min: 0, max: 15, def: 15, big: 4, hint: 'Loudness of each step (0-15)' },
  { key: 1, label: 'Pitch', min: -96, max: 96, def: 0, big: 12, signed: true, octaves: true,
    hint: 'Semitones added to the note, ±96 (lines: octaves). Shift+drag: fine · ↑↓ ±1 · PgUp/PgDn ±1 octave' },
  { key: 2, label: 'Sweep', min: -128, max: 127, def: 0, big: 16, signed: true, hint: 'Pitch slide every frame (minus = up). Shift+drag: fine' },
  { key: 3, label: 'Noise', min: 0, max: 31, def: 0, big: 4, hint: 'Noise pitch 0-31 (heard on steps with N on)' },
];
const FLAGS = [
  { bit: 1, label: 'Tone', title: 'Tone on' }, { bit: 2, label: 'Noise', title: 'Noise on' }, { bit: 4, label: 'Env', title: 'Hardware envelope on' },
  { bit: 8, label: 'Fine', title: 'Fine pitch: the sweep value is a fixed offset on this step (not added up)' },
];
let lane = 0;

function stepVal(L, k) {
  let v = app.song.stepByte(app.ins, k, L.key);
  if (L.key === 0) v &= 15;
  if (L.key === 3) v &= 31;
  if (L.signed && v > 127) v -= 256;
  return v;
}
function fill(L, v) {
  const c = clamp(v, L.min, L.max);
  if (!L.signed) return `bottom:0;height:${((c - L.min) / (L.max - L.min)) * 100}%`;
  return c >= 0 ? `bottom:50%;height:${(c / L.max) * 50}%` : `top:50%;height:${(c / L.min) * 50}%`;
}
function sliderHTML(L, k, len) {
  const v = stepVal(L, k);
  return `<div class="ks${k >= len ? ' off' : ''}${L.signed ? ' signed' : ''}${L.octaves ? ' oct' : ''}" data-step="${k}" tabindex="${k ? -1 : 0}"`
    + ` role="slider" aria-label="${L.label}, step ${k}" aria-valuemin="${L.min}" aria-valuemax="${L.max}" aria-valuenow="${v}"`
    + ` title="${L.label} ${v}, step ${hex(k, 1)}">`
    + `<i style="${fill(L, v)}"></i><span>${v}</span></div>`;
}

function renderLane() {
  const L = LANES[lane], len = ib(I_LEN), loop = ib(I_LOOP);
  keepFocus($('kn-lanes'), () => { $('kn-lanes').innerHTML = LANES.map((x, i) => `<button role="radio" data-lane="${i}" aria-checked="${i === lane}">${x.label}</button>`).join(''); });
  $('kn-lane-hint').textContent = L.hint;
  let h = '<span></span>';
  for (let k = 0; k < STEPS; k++) h += `<span class="hd${k === loop && loop < len ? ' loop' : ''}${k >= len ? ' off' : ''}" data-hd="${k}">${hex(k, 1)}</span>`;
  h += `<span class="ks-scale"><b>${L.max}</b><b>${L.signed ? 0 : ''}</b><b>${L.min}</b></span>`;
  for (let k = 0; k < STEPS; k++) h += sliderHTML(L, k, len);
  keepFocus($('kn-lane'), () => { $('kn-lane').innerHTML = h; });
  let f = '';
  for (const F of FLAGS) {
    f += `<span class="lab">${F.label}</span>`;
    for (let k = 0; k < STEPS; k++) {
      const on = !!(app.song.stepByte(app.ins, k, 4) & F.bit);
      f += `<button class="led${k >= len ? ' off' : ''}" data-step="${k}" data-bit="${F.bit}" aria-pressed="${on}" aria-label="${F.title}, step ${k}" title="${F.title}, step ${hex(k, 1)}"></button>`;
    }
  }
  keepFocus($('kn-leds'), () => { $('kn-leds').innerHTML = f; });
}

export function renderKnobs() {
  const box = $('ins-knobs');
  box.style.setProperty('--ins', insColor(app.ins));
  $('kn-sound').innerHTML = `<span class="kn-group">Sound</span>${['len', 'loop', 'speed'].map(knobHTML).join('')}`;
  $('kn-env').innerHTML = `<span class="kn-group">Envelope</span>${['shape', 'emode', 'eper'].map(knobHTML).join('')}`;
  renderLane();
}

// ---- editing ----
const insBytes = () => { const o = app.song.insOffset(app.ins); return app.song.data.slice(o, o + INSSZ); };
const same = (a, b) => a.every((x, i) => x === b[i]);

// one change, one undo step (none if nothing changed)
function change(fn) {
  const before = insBytes();
  edit(() => { fn(); return !same(before, insBytes()); }, false);
  renderKnobs();
  emit('onInsChanged');
}
const preview = () => jam(previewNote(), previewVoice(), 24);

const box = $('ins-knobs');

// knobs: drag up/down (Shift: fine), wheel, keys, double-click to reset
box.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.knob');
  if (!el || e.button !== 0) return;
  e.preventDefault();
  el.focus();
  const k = KNOBS[el.dataset.k], before = app.song.data.slice(), ins0 = insBytes();
  let y0 = e.clientY, p = pos(k, k.get());
  el.classList.add('turning');
  const move = (ev) => {
    p = clamp01(p + (y0 - ev.clientY) / (ev.shiftKey ? 800 : 160));
    y0 = ev.clientY;
    const v = valAt(k, p);
    if (v !== k.get()) {
      k.set(v);
      updateKnob(el);
      songChanged();
      if (el.dataset.k === 'len' || el.dataset.k === 'loop') renderLane();
    }
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    el.classList.remove('turning');
    if (!same(ins0, insBytes())) { pushUndo(before); emit('onInsChanged'); preview(); }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});
const clamp01 = (x) => Math.max(0, Math.min(1, x));

function nudge(el, dir, big = false) {
  const k = KNOBS[el.dataset.k], v = k.get();
  let n;
  if (k.log) n = dir > 0 ? Math.max(v + 1, Math.round(v * (big ? 2 : 1.1))) : Math.min(v - 1, Math.round(v / (big ? 2 : 1.1)));
  else n = v + dir * (big ? Math.max(1, Math.round((k.max - k.min) / 8)) : 1);
  change(() => k.set(clamp(n, k.min, k.max)));
  box.querySelector(`.knob[data-k="${el.dataset.k}"]`)?.focus();
}
box.addEventListener('wheel', (e) => {
  const el = e.target.closest('.knob');
  if (el) { e.preventDefault(); nudge(el, e.deltaY < 0 ? 1 : -1, e.shiftKey); return; }
  const s = e.target.closest('.ks');
  if (s) {
    e.preventDefault();
    const L = LANES[lane], k = +s.dataset.step;
    stepBy(L, k, (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? L.big : 1));
  }
}, { passive: false });
// a step slider from the keyboard: ↑↓ ±1, PgUp/PgDn big steps, Home/End,
// ←→ the next step, Delete resets
function stepBy(L, k, d) {
  const v = clamp(stepVal(L, k) + d, L.min, L.max);
  change(() => setStep(L, k, v));
  $('kn-lane').querySelector(`.ks[data-step="${k}"]`)?.focus();
}
function sliderKey(e, s) {
  const L = LANES[lane], k = +s.dataset.step;
  const d = { ArrowUp: 1, ArrowDown: -1, PageUp: L.big, PageDown: -L.big }[e.key];
  if (d) stepBy(L, k, d);
  else if (e.key === 'Home' || e.key === 'End') stepBy(L, k, (e.key === 'Home' ? L.min : L.max) - stepVal(L, k));
  else if (e.key === 'Delete' || e.key === 'Backspace') stepBy(L, k, L.def - stepVal(L, k));
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const n = clamp(k + (e.key === 'ArrowLeft' ? -1 : 1), 0, STEPS - 1);
    $('kn-lane').querySelector(`.ks[data-step="${n}"]`)?.focus();
  } else return;
  e.preventDefault();
  e.stopPropagation();
}
box.addEventListener('keydown', (e) => {
  const s = e.target.closest('.ks');
  if (s) { sliderKey(e, s); return; }
  const el = e.target.closest('.knob');
  if (!el) return;
  const k = KNOBS[el.dataset.k];
  const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 1, PageDown: -1 }[e.key];
  if (dir) { e.preventDefault(); e.stopPropagation(); nudge(el, dir, e.key.startsWith('Page')); }
  else if (e.key === 'Home' || e.key === 'End') {
    e.preventDefault(); e.stopPropagation();
    change(() => k.set(e.key === 'Home' ? k.min : k.max));
    box.querySelector(`.knob[data-k="${el.dataset.k}"]`)?.focus();
  }
});
box.addEventListener('dblclick', (e) => {
  const el = e.target.closest('.knob');
  if (el) { const k = KNOBS[el.dataset.k]; change(() => k.set(k.def)); return; }
  const s = e.target.closest('.ks');
  if (s) { const L = LANES[lane]; change(() => setStep(L, +s.dataset.step, L.def)); }
});

// step sliders: drag across them like drawing a line (one undo step);
// Shift+drag changes the step under the pointer finely (4 px per value)
function setStep(L, k, v) {
  if (L.key === 0) app.song.setStepByte(app.ins, k, 0, (app.song.stepByte(app.ins, k, 0) & 0xf0) | v);
  else app.song.setStepByte(app.ins, k, L.key, v);
}
function showSlider(s, L, v) {
  s.querySelector('i').style.cssText = fill(L, v);
  s.querySelector('span').textContent = v;
  s.title = `${L.label} ${v}, step ${hex(s.dataset.step, 1)}`;
  s.setAttribute('aria-valuenow', v);
}
let fine = null;   // { k, y, v }: where a fine drag started on a step
function sliderAt(e) {
  const s = document.elementFromPoint(e.clientX, e.clientY)?.closest('#kn-lane .ks');
  if (!s) return;
  const L = LANES[lane], r = s.getBoundingClientRect(), k = +s.dataset.step;
  let v;
  if (e.shiftKey) {
    if (!fine || fine.k !== k) fine = { k, y: e.clientY, v: stepVal(L, k) };
    v = clamp(fine.v + Math.round((fine.y - e.clientY) / 4), L.min, L.max);
  } else {
    fine = null;
    const pad = 6;   // the ends snap to the limits: no need to hit the edge pixel
    v = clamp(Math.round(L.min + ((r.bottom - pad - e.clientY) / (r.height - 2 * pad)) * (L.max - L.min)), L.min, L.max);
  }
  if (v === stepVal(L, k)) return;
  setStep(L, k, v);
  showSlider(s, L, v);
  songChanged();
}
$('kn-lane').addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.ks') || e.button !== 0 || e.detail > 1) return;
  e.preventDefault();
  e.target.closest('.ks').focus();
  const before = app.song.data.slice(), ins0 = insBytes();
  fine = null;
  sliderAt(e);
  const move = (ev) => sliderAt(ev);
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    fine = null;
    if (!same(ins0, insBytes())) { pushUndo(before); emit('onInsChanged'); }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
});

$('kn-lanes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-lane]');
  if (!b) return;
  lane = +b.dataset.lane;
  renderLane();
});
$('kn-leds').addEventListener('click', (e) => {
  const b = e.target.closest('.led');
  if (!b) return;
  const k = +b.dataset.step;
  change(() => app.song.setStepByte(app.ins, k, 4, app.song.stepByte(app.ins, k, 4) ^ +b.dataset.bit));
});
