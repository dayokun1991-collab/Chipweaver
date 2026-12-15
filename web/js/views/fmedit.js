// The FM sound editor (MSX-MUSIC, Sound Blaster, Mega Drive): under an FM
// instrument's steps, the sound its SND row picks: algorithm, feedback, and
// each operator's settings in the chip's own ranges.
import { app, $, edit, registerView, setVal, jam, jamOff, insChip, firstVoiceOf, showStatus, esc, previewNote } from '../core.js';
import { FM_KINDS, FM_STARTERS, FM_SOUNDS, carriers, unpackSound, packSound, soundOffset, starterSound } from '../systems/common/fm.js';
import { FM_WAVE_NAMES, OPLL_ROM_NAMES } from '../systems/chips/fm.js';
import { clamp, I_LEN } from '../mtk.js';

const ALGS = {
  2: ['1 → 2 (FM: 1 modulates 2)', '1 + 2 (both heard)'],
  4: ['1 → 2 → 3 → 4', '(1 + 2) → 3 → 4', '(1 + (2 → 3)) → 4', '((1 → 2) + 3) → 4', '(1 → 2) + (3 → 4)', '1 → (2 + 3 + 4)', '(1 → 2) + 3 + 4', '1 + 2 + 3 + 4'],
};
// the rows of the operator table: [key, label, title, max(kind) or null when the kind has none]
const ROWS = [
  ['mul', 'MUL', 'Frequency multiple (0 = ½)', () => 15],
  ['dt', 'DT', 'Detune: 1-3 up, 5-7 down', (k) => (k.dt ? 7 : null)],
  ['tl', 'TL', 'Attenuation, 0.75 dB a step: on a carrier the loudness, on a modulator how bright', (k) => k.tl],
  ['ar', 'AR', 'Attack rate (0 never starts)', (k) => k.rate],
  ['dr', 'DR', 'Decay rate to the sustain level', (k) => k.rate],
  ['sr', 'SR', 'Second decay rate while the note is held (0 holds)', (k) => (k.sr === 'rate' ? k.rate : null)],
  ['hold', 'Hold', 'Hold the sustain level while the note is held (else it fades at RR)', (k) => (k.sr === 'sustain' ? 1 : null)],
  ['sl', 'SL', 'Sustain level, 3 dB a step (15: silent)', () => 15],
  ['rr', 'RR', 'Release rate after the note ends', () => 15],
  ['ws', 'Wave', 'Waveform', (k) => (k.waves > 1 ? k.waves - 1 : null)],
  ['am', 'AM', 'Tremolo', (k) => (k.ops === 2 ? 1 : null)],
  ['vib', 'VIB', 'Vibrato', (k) => (k.ops === 2 ? 1 : null)],
  ['ks', 'KS', 'Key scaling: higher notes have faster envelopes', (k) => k.ks],
];

const kindOf = () => app.system.chips[insChip(app.ins)]?.fm;
let shownIns = -1, shownB0 = -1;
const sound = () => unpackSound(app.song.data.subarray(soundOffset(app.fmSound), soundOffset(app.fmSound) + 32));
function store(s, what) {
  edit(() => { app.song.data.set(packSound(s), soundOffset(app.fmSound)); });
  if (what) showStatus(`FM sound ${app.fmSound}: ${what}`);
}

function render() {
  const kindId = kindOf();
  if (!kindId) return;
  const k = FM_KINDS[kindId], box = $('fm-edit');
  // the sound of the instrument's first step (again when it changes)
  const b0 = app.song.stepByte(app.ins, 0, 3) & 31;
  if (shownIns !== app.ins || b0 !== shownB0 || app.fmSound == null) { app.fmSound = b0; shownIns = app.ins; shownB0 = b0; }
  box.classList.toggle('opll', !!k.rom);
  const s = sound();
  // which instruments use each sound
  const sel = $('fm-num'), chip = app.system.chips[insChip(app.ins)], users = Array.from({ length: FM_SOUNDS }, () => []);
  for (let i = chip.bank + 1; i <= chip.bank + chip.count; i++) {
    const n = app.song.insByte(i, I_LEN) || 0;
    for (let st = 0; st < Math.max(1, n); st++) { const b = app.song.stepByte(i, st, 3) & 31; if (!users[b].includes(i)) users[b].push(i); }
  }
  sel.innerHTML = users.map((u, n) => `<option value="${n}">${n}${u.length ? ` – ${esc(u.map((i) => app.song.insName(i).trim()).slice(0, 2).join(', '))}${u.length > 2 ? '…' : ''}` : ''}</option>`).join('');
  sel.value = app.fmSound;
  const pre = $('fm-preset');
  if (pre.options.length < 2) FM_STARTERS.forEach((st, n) => pre.add(new Option(st.name, n)));
  if (document.activeElement !== pre) pre.value = '';   // (while it has focus the arrow keys go on from the one chosen)
  const rom = $('fm-rom');
  if (!rom.options.length) OPLL_ROM_NAMES.forEach((t, n) => rom.add(new Option(`${n} ${t}`, n)));
  rom.value = s.rom;
  const alg = $('fm-alg'), names = ALGS[k.ops];
  if (alg.dataset.kind !== kindId) { alg.innerHTML = names.slice(0, k.algs).map((t, n) => `<option value="${n}">${n}: ${t}</option>`).join(''); alg.dataset.kind = kindId; }
  alg.value = Math.min(s.alg, k.algs - 1);
  alg.disabled = k.algs < 2 || !!(k.rom && s.rom);
  setVal('fm-fb', s.fb);
  $('fm-fb').disabled = !!(k.rom && s.rom);
  const car = carriers(kindId, s.alg);
  $('fm-alg-note').textContent = k.rom && s.rom
    ? `Plays the YM2413's built-in "${OPLL_ROM_NAMES[s.rom]}": choose 0 to make a sound of your own (the chip plays one of your own at a time).`
    : car.length === k.ops ? 'Heard: every operator (all of them are carriers).'
    : `Heard: operator ${car.map((c) => c + 1).join(', ')}; the others change their sound.`;
  // the operator table
  const opNames = k.ops === 2 ? ['1 Modulator', '2 Carrier'] : ['1', '2', '3', '4'];
  let h = `<thead><tr><th scope="col"><span class="sr">Setting</span></th>${opNames.map((n, o) => `<th scope="col" class="${car.includes(o) ? 'car' : ''}">Op ${n}</th>`).join('')}</tr></thead><tbody>`;
  for (const [key, label, title, maxOf] of ROWS) {
    const max = maxOf(k);
    if (max == null) continue;
    h += `<tr title="${esc(title)}"><th scope="row">${label}</th>`;
    for (let o = 0; o < k.ops; o++) {
      const op = s.ops[o], cls = car.includes(o) ? ' class="car"' : '', lab = `aria-label="Operator ${o + 1} ${label}"`;
      const dis = k.rom && s.rom ? ' disabled' : '';
      if (key === 'hold') h += `<td${cls}><input type="checkbox" data-op="${o}" data-k="hold" ${lab}${op.sr ? '' : ' checked'}${dis}></td>`;
      else if (key === 'ws') h += `<td${cls}><select data-op="${o}" data-k="ws" ${lab}${dis}>${FM_WAVE_NAMES.slice(0, k.waves).map((t, n) => `<option value="${n}"${n === op.ws ? ' selected' : ''}>${t}</option>`).join('')}</select></td>`;
      else if (max === 1) h += `<td${cls}><input type="checkbox" data-op="${o}" data-k="${key}" ${lab}${op[key] ? ' checked' : ''}${dis}></td>`;
      else h += `<td${cls}><input type="number" min="0" max="${max}" value="${Math.min(op[key], max)}" data-op="${o}" data-k="${key}" ${lab}${dis}></td>`;
    }
    h += '</tr>';
  }
  // a new table when its shape changes (focus stays on the same field);
  // else only the values, so Tab and undo work while a field has focus
  const tb = $('fm-ops'), shape = `${kindId}|${k.rom && s.rom ? 1 : 0}|${car.join()}`;
  if (tb.dataset.shape !== shape) {
    const f = tb.contains(document.activeElement) ? document.activeElement : null;
    tb.innerHTML = `${h}</tbody>`;
    tb.dataset.shape = shape;
    if (f) tb.querySelector(`[data-op="${f.dataset.op}"][data-k="${f.dataset.k}"]`)?.focus();
  } else {
    for (const el of tb.querySelectorAll('[data-k]')) {
      const op = s.ops[+el.dataset.op], key = el.dataset.k;
      if (key === 'hold') el.checked = !op.sr;
      else if (el.type === 'checkbox') el.checked = !!op[key];
      else if (key === 'ws') el.value = op.ws;
      else if (!(document.activeElement === el && el.dataset.typing)) el.value = Math.min(op[key], +el.max);
    }
  }
  $('fm-note').textContent = 'Every instrument that plays this sound changes too. On a voice the volume column and the instrument\'s volume steps make the carriers softer.';
}

$('fm-num').addEventListener('change', (e) => { app.fmSound = clamp(+e.target.value, 0, FM_SOUNDS - 1); render(); });
$('fm-preset').addEventListener('change', (e) => {
  if (e.target.value === '') return;
  const st = FM_STARTERS[+e.target.value];
  if (!st) return;
  edit(() => { app.song.data.set(starterSound(st, kindOf()), soundOffset(app.fmSound)); });
  showStatus(`FM sound ${app.fmSound}: ${st.name}`);
});
$('fm-rom').addEventListener('change', (e) => { const s = sound(); s.rom = clamp(+e.target.value, 0, 15); store(s, s.rom ? OPLL_ROM_NAMES[s.rom] : 'its own settings'); });
$('fm-alg').addEventListener('change', (e) => { const s = sound(); s.alg = clamp(+e.target.value, 0, 7); store(s, `algorithm ${s.alg}`); });
$('fm-fb').addEventListener('change', (e) => { const s = sound(); s.fb = clamp(Math.round(+e.target.value) || 0, 0, 7); store(s); });
$('fm-ops').addEventListener('change', (e) => {
  const t = e.target, o = +t.dataset.op, key = t.dataset.k;
  if (!key) return;
  const s = sound(), k = FM_KINDS[kindOf()], op = s.ops[o];
  const max = ROWS.find((r) => r[0] === key)[3](k);
  if (key === 'hold') op.sr = t.checked ? 0 : 1;
  else if (t.type === 'checkbox') op[key] = t.checked ? 1 : 0;
  else op[key] = clamp(Math.round(+t.value || 0), 0, max);
  store(s);
});
$('fm-hear').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const v = firstVoiceOf(insChip(app.ins));
  jam(previewNote(), v, 0xff, app.ins, app.fmSound);   // the sound shown, not only the one the steps pick
  const up = () => { jamOff(v); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointerup', up);
});

registerView({ onFmPatch: render });
