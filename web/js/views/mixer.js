// Mixer: volume, panning, mute and solo for the MSX voices (3 PSG, and the
// 5 SCC voices when they are on), plus master.
import { app, $, audio, registerView, setMixer, setMute, voiceCount, voiceName, voiceCss, chipOf, chipLabel } from '../core.js';

const strips = $('mx-strips');
let built = 0;

function build() {
  let h = '';
  built = voiceCount();
  for (let v = 0; v < built; v++) {
    const name = `Voice ${voiceName(v)}`;
    h += `<div class="mx-strip${voiceCss(v)}" data-v="${v}">
      <div class="mx-name" title="${name}${voiceCss(v) ? ` ${chipLabel(chipOf(v))}` : ''}">${name}${voiceCss(v) ? ` <small>${chipLabel(chipOf(v))}</small>` : ''}</div>
      <div class="mx-mid">
        <div class="mx-meter" aria-hidden="true"><i></i></div>
        <input class="mx-fader" type="range" min="0" max="150" aria-label="${name} volume" title="Volume">
      </div>
      <output class="mx-db"></output>
      <input class="mx-pan" type="range" min="-100" max="100" aria-label="${name} panning" title="Pan (double-click: centre)">
      <div class="mx-btns"><button class="mx-mute" aria-pressed="false" title="Mute" aria-label="${name} mute">M</button><button class="mx-solo" aria-pressed="false" title="Solo" aria-label="${name} solo">S</button></div>
    </div>`;
  }
  h += `<div class="mx-strip master">
    <div class="mx-name">Master</div>
    <div class="mx-mid"><div class="mx-meter" aria-hidden="true"><i></i></div>
    <input class="mx-fader" id="mx-master" type="range" min="0" max="100" aria-label="Master volume" title="Master volume"></div>
    <output class="mx-db" id="mx-master-val"></output>
  </div>`;
  strips.innerHTML = h;
}

function render() {
  if (built !== voiceCount()) build();
  strips.querySelectorAll('.mx-strip[data-v]').forEach((el) => {
    const v = +el.dataset.v;
    el.querySelector('.mx-fader').value = Math.round(app.mixer.gain[v] * 100);
    el.querySelector('.mx-pan').value = Math.round(app.mixer.pan[v] * 100);
    el.querySelector('.mx-db').textContent = `${Math.round(app.mixer.gain[v] * 100)}% ${panText(app.mixer.pan[v])}`;
  });
  $('mx-master').value = Math.round(audio.volume * 100);
  $('mx-master-val').textContent = `${Math.round(audio.volume * 100)}%`;
  onMute();
}

function panText(p) { return Math.abs(p) < 0.02 ? 'C' : p < 0 ? `L${Math.round(-p * 100)}` : `R${Math.round(p * 100)}`; }

function onMute() {
  const solo = soloVoice();
  strips.querySelectorAll('.mx-strip[data-v]').forEach((el) => {
    const v = +el.dataset.v;
    el.querySelector('.mx-mute').setAttribute('aria-pressed', app.mute[v] && solo < 0);
    el.querySelector('.mx-solo').setAttribute('aria-pressed', solo === v);
    el.classList.toggle('muted', app.mute[v]);
  });
}

// solo: the voice whose S was pressed, while every other voice is still muted
// (muting voices one by one until one is left is not a solo)
let soloed = -1;
function soloVoice() {
  const n = voiceCount();
  if (soloed < 0 || soloed >= n) return -1;
  return app.mute.slice(0, n).every((m, i) => m === (i !== soloed)) ? soloed : -1;
}
const none = () => new Array(app.system.maxVoices).fill(false);

function onLevels(m) {
  const meters = strips.querySelectorAll('.mx-meter i');
  let master = 0;
  m.ch.slice(0, built).forEach((c, v) => {
    const lvl = app.mute[v] ? 0 : Math.min(1, (c.vol / 15) * app.mixer.gain[v]);
    master = Math.max(master, lvl);
    if (meters[v]) meters[v].style.height = `${lvl * 100}%`;
  });
  const last = meters[meters.length - 1];
  if (last) last.style.height = `${master * audio.volume * 100}%`;
}

strips.addEventListener('input', (e) => {
  const t = e.target, strip = t.closest('.mx-strip');
  if (t.id === 'mx-master') {
    audio.volume = t.value / 100;
    audio.send({ type: 'volume', volume: audio.volume });
    $('volume').value = t.value;
    render();
    return;
  }
  if (!strip?.dataset.v) return;
  const v = +strip.dataset.v;
  if (t.classList.contains('mx-fader')) app.mixer.gain[v] = t.value / 100;
  if (t.classList.contains('mx-pan')) app.mixer.pan[v] = t.value / 100;
  setMixer();
  render();
});
strips.addEventListener('dblclick', (e) => {
  const t = e.target;
  const v = +t.closest('.mx-strip')?.dataset.v;
  if (Number.isNaN(v)) return;
  if (t.classList.contains('mx-pan')) app.mixer.pan[v] = 0;
  else if (t.classList.contains('mx-fader')) app.mixer.gain[v] = 1;
  else return;
  setMixer();
  render();
});
strips.addEventListener('click', (e) => {
  const strip = e.target.closest('.mx-strip[data-v]');
  if (!strip) return;
  const v = +strip.dataset.v;
  if (e.target.closest('.mx-mute')) {
    const m = soloVoice() >= 0 ? none() : [...app.mute];
    m[v] = !m[v];
    soloed = -1;
    setMute(m);
  } else if (e.target.closest('.mx-solo')) {
    const off = soloVoice() === v;
    soloed = off ? -1 : v;
    setMute(off ? none() : app.mute.map((m, i) => (i < voiceCount() ? i !== v : m)));   // hidden voices keep their state
  }
});

$('mx-reset').onclick = () => {
  app.mixer = { gain: new Array(app.system.maxVoices).fill(1), pan: new Array(app.system.maxVoices).fill(0) };
  setMixer();
  setMute(none());
  render();
};

build();
registerView({ render, onLevels, onMute });
