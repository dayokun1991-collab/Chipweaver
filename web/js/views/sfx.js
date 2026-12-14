// Sound effect tester: fires the song's instruments over the music the way
// the game replayer's mtk_sfx does (the engine's sfx voice), with 8 pads.
import { noteName } from '../mtk.js';
import { app, $, hex, insColor, registerView, audio, togglePlay, showStatus, esc } from '../core.js';

const KEY = 'msxtrack-sfx-pads';
let pads = load(), last = null, open = false;

function load() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (Array.isArray(p) && p.length === 8) return p;
  } catch { /* storage unavailable */ }
  // the demo's effects are instruments 10-15; any song can change them
  return [10, 11, 12, 13, 15, 6, 7, 8].map((ins) => ({ ins, note: 49, ch: 2 }));
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(pads)); } catch { /* ignore */ } }

const opts = (n, from, label, cur) => Array.from({ length: n }, (_, k) => k + from)
  .map((v) => `<option value="${v}"${v === cur ? ' selected' : ''}>${label(v)}</option>`).join('');

function render() {
  if (!open) return;
  const s = app.song;
  $('sfx-pads').innerHTML = pads.map((p, k) => `
    <div class="sfx-pad" data-k="${k}" style="--c:${insColor(p.ins)}">
      <button class="fire" data-fire="${k}" title="Fire (key ${k + 1})">${k + 1} ${esc(s.insName(p.ins) || `INSTR ${hex(p.ins, 1)}`)}</button>
      <select data-f="ins" aria-label="Pad ${k + 1} instrument">${opts(15, 1, (i) => `${hex(i, 1)} ${esc(s.insName(i))}`, p.ins)}</select>
      <div class="row">
        <select data-f="note" aria-label="Pad ${k + 1} note">${opts(96, 1, noteName, p.note)}</select>
        <select data-f="ch" aria-label="Pad ${k + 1} voice">${opts(3, 0, (c) => 'ABC'[c], p.ch)}</select>
      </div>
    </div>`).join('');
  $('sfx-play').textContent = app.playing ? '■ Music' : '▶ Music';
}

export async function fire(k) {
  const p = pads[k];
  last = { ...p, k };
  await audio.cmd({ type: 'sfx', ins: p.ins, note: p.note, ch: p.ch });
  $('sfx-code').textContent = `ld a,${p.ins} : ld b,${p.note} : ld c,${p.ch} : call mtk_sfx`;
  const el = document.querySelector(`.sfx-pad[data-k="${k}"]`);
  if (el) { el.classList.add('on'); setTimeout(() => el.classList.remove('on'), 150); }
}

function setOpen(on) {
  open = on;
  $('sfx-panel').hidden = !on;
  $('btn-sfx').setAttribute('aria-pressed', on);
  $('btn-sfx').classList.toggle('on', on);
  if (on) { render(); $('sfx-panel').focus(); } else audio.send({ type: 'sfxstop' });
}

$('btn-sfx').onclick = () => setOpen(!open);
$('sfx-close').onclick = () => setOpen(false);
$('sfx-stop').onclick = () => audio.send({ type: 'sfxstop' });
$('sfx-play').onclick = () => { togglePlay(); };
$('sfx-copy').onclick = async () => {
  try { await navigator.clipboard.writeText($('sfx-code').textContent); showStatus('Copied the mtk_sfx call'); } catch { showStatus('Copy is not allowed here: select the text instead'); }
};
$('sfx-pads').addEventListener('click', (e) => {
  const b = e.target.closest('[data-fire]');
  if (b) fire(+b.dataset.fire);
});
$('sfx-pads').addEventListener('change', (e) => {
  const sel = e.target.closest('select'), pad = e.target.closest('.sfx-pad');
  if (!sel || !pad) return;
  pads[+pad.dataset.k][sel.dataset.f] = +sel.value;
  save();
  render();
  document.querySelector(`.sfx-pad[data-k="${pad.dataset.k}"] select[data-f="${sel.dataset.f}"]`)?.focus();
});
// keys 1-8 fire the pads while the tester has the focus (not inside a list)
$('sfx-panel').addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || e.ctrlKey || e.metaKey || e.altKey) return;
  // (by the key's place: on an AZERTY keyboard the 2 key types "é")
  const d = /^(?:Digit|Numpad)([1-8])$/.exec(e.code || '') || (!e.code && /^([1-8])$/.exec(e.key));
  if (d) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) fire(+d[1] - 1); }
  else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); $('btn-sfx').focus(); }
  // (Space on one of its buttons reached with Tab presses that button)
  else if (e.key === ' ' && !(e.target.tagName === 'BUTTON' && e.target.matches(':focus-visible'))) { e.preventDefault(); e.stopPropagation(); togglePlay(); }
});

function onLevels(m) {
  if (!open) return;
  const st = $('sfx-state');
  if (!m.sfx) { st.textContent = 'No effect playing'; return; }
  const name = last ? app.song.insName(last.ins) || `instrument ${last.ins}` : 'effect';
  st.textContent = `${name} on voice ${'ABC'[m.sfx.ch]}${m.sfx.left ? ` – ${m.sfx.left} frame${m.sfx.left === 1 ? '' : 's'} left` : ' – loops until Stop effect'}`;
}

registerView({ render, onLevels, onPos: () => { if (open) $('sfx-play').textContent = app.playing ? '■ Music' : '▶ Music'; } });
