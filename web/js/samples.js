// Sample drums: sounds played through a PSG volume register (4-bit levels,
// 128 samples a frame). A built-in drum kit made here, and conversion of any
// audio (e.g. a WAV file) to the PSG levels.
import { SMPMAX, SMPBASE, SMPDATA } from './mtk.js';

export const SMP_PER_FRAME = 128;
// The replayer writes a frame's 128 levels in one burst, 357 and 344 Z80
// T-states apart in turn (engine.js SMP_T): that is the rate a sample plays at
// (10.2 kHz), so its pitch is right, although a frame's burst then takes ¾ of
// the frame and its time stretches by about a third. The other chips play the
// samples at this rate too.
export const SMP_RATE = 3579545 * 2 / (357 + 344);
// measured AY-3-8910 output for volume 0-15 (as in psg.js)
const LEVELS = [0, 0.0137, 0.0205, 0.0291, 0.0423, 0.0618, 0.0847, 0.1369,
  0.1691, 0.2647, 0.3527, 0.4499, 0.5704, 0.6873, 0.8482, 1.0];

// audio in -1..1 at SMP_RATE -> PSG levels 0-15 (the chip's output can only
// go up from 0, so the wave is centred on the middle of the range, with
// error feedback to keep the quiet parts)
export function toLevels(x, gain = 1) {
  const n = Math.min(SMPMAX, x.length), out = new Uint8Array(n);
  let peak = 1e-9;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(x[i]));
  let err = 0;
  for (let i = 0; i < n; i++) {
    const want = Math.max(0, Math.min(1, 0.5 + 0.5 * gain * x[i] / peak + err));
    let best = 0;
    for (let v = 1; v < 16; v++) if (Math.abs(LEVELS[v] - want) < Math.abs(LEVELS[best] - want)) best = v;
    err = (want - LEVELS[best]) * 0.5;
    out[i] = best;
  }
  // fade out so the end does not click (over a quarter of a short sound at most)
  const F = Math.min(24, n >> 2);
  for (let i = n - F, k = F; i < n; i++, k--) out[i] = Math.min(out[i], Math.round(8 * k / F));
  return out;
}

// resample audio (linear) from its rate to SMP_RATE
export function resample(data, rate) {
  const n = Math.min(SMPMAX, Math.floor(data.length * SMP_RATE / rate)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i * rate / SMP_RATE, k = Math.floor(t), f = t - k;
    out[i] = (data[k] || 0) * (1 - f) + (data[k + 1] || 0) * f;
  }
  return out;
}

// levels back to audio (for drawing and previews)
export const levelToAudio = (v) => LEVELS[v & 15] * 2 - 1;

// ---- the built-in kit ----
function noise(seed) { let s = seed; return () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s / 0x3fffffff) - 1; }; }
function synth(len, f) { const x = new Float32Array(Math.round(len * SMP_RATE)); for (let i = 0; i < x.length; i++) x[i] = f(i / SMP_RATE, i); return x; }

export const KIT = [
  { name: 'KICK', make: () => { let ph = 0; return synth(0.22, (t) => { ph += 2 * Math.PI * (45 + 160 * Math.exp(-t * 30)) / SMP_RATE; return Math.sin(ph) * Math.exp(-t * 14); }); } },
  { name: 'SNARE', make: () => { const r = noise(7); let ph = 0; return synth(0.2, (t) => { ph += 2 * Math.PI * 190 / SMP_RATE; return (0.55 * r() * Math.exp(-t * 16) + 0.5 * Math.sin(ph) * Math.exp(-t * 30)); }); } },
  { name: 'CLAP', make: () => { const r = noise(3); return synth(0.18, (t) => r() * (t < 0.03 ? (Math.floor(t * 100) % 2 ? 0.4 : 1) : Math.exp(-(t - 0.03) * 22))); } },
  { name: 'HIHAT', make: () => { const r = noise(11); let last = 0; return synth(0.06, (t) => { const n = r(); const y = n - last; last = n; return y * Math.exp(-t * 60); }); } },
  { name: 'OPENHAT', make: () => { const r = noise(13); let last = 0; return synth(0.3, (t) => { const n = r(); const y = n - last; last = n; return y * Math.exp(-t * 9); }); } },
  { name: 'TOM', make: () => { let ph = 0; return synth(0.3, (t) => { ph += 2 * Math.PI * (90 + 70 * Math.exp(-t * 12)) / SMP_RATE; return Math.sin(ph) * Math.exp(-t * 9); }); } },
  { name: 'RIM', make: () => { let ph = 0; return synth(0.05, (t) => { ph += 2 * Math.PI * 800 / SMP_RATE; return Math.sign(Math.sin(ph)) * Math.exp(-t * 70); }); } },
  { name: 'CRASH', make: () => { const r = noise(5); let last = 0; return synth(0.4, (t) => { const n = r(); const y = (n - last) * 0.6 + n * 0.4; last = n; return y * Math.exp(-t * 6); }); } },
  { name: 'COWBELL', make: () => { let a = 0, b = 0; return synth(0.2, (t) => { a += 2 * Math.PI * 560 / SMP_RATE; b += 2 * Math.PI * 845 / SMP_RATE; return (Math.sign(Math.sin(a)) + Math.sign(Math.sin(b))) * 0.5 * Math.exp(-t * 18); }); } },
  { name: 'VOX HEY', make: () => { const r = noise(17); let ph = 0; return synth(0.25, (t) => { ph += 2 * Math.PI * (220 - 60 * t) / SMP_RATE; const f = Math.sin(ph) + 0.6 * Math.sin(ph * 3.1) + 0.4 * Math.sin(ph * 5.2); return (f * 0.5 + 0.15 * r()) * Math.min(1, t * 40) * Math.exp(-t * 6); }); } },
  // pitched sounds (C-5): for a voice that plays a sample at the note's pitch (the Neo Geo's ADPCM-B)
  // (band-limited saws, the lowest one in tune: a hit that stays clean as 4-bit levels)
  { name: 'ORCH HIT', make: () => { const f = 523.25, ph = [0, 0, 0, 0, 0]; return synth(0.4, (t) => { let y = 0; [1, 1.5, 2, 3, 4].forEach((m, k) => { const hz = f * m * (k ? 1 + 0.003 * (k % 2 ? 1 : -1) : 1); ph[k] += 2 * Math.PI * hz / SMP_RATE; for (let h = 1; hz * h < 3600; h++) y += Math.sin(ph[k] * h) / h / (k + 1); }); return y * 0.3 * Math.min(1, t * 300) * Math.exp(-t * 8); }); } },
  { name: 'CHOIR', make: () => { const f = 523.25; let ph = 0; return synth(0.4, (t) => { ph += 2 * Math.PI * f * (1 + 0.006 * Math.sin(2 * Math.PI * 5.5 * t)) / SMP_RATE; let y = 0; for (let h = 1; h <= 7; h++) { const hz = f * h, g = Math.exp(-(((hz - 700) / 260) ** 2)) + 0.6 * Math.exp(-(((hz - 1150) / 300) ** 2)) + 0.15; y += Math.sin(ph * h) * g / h; } return y * 0.7 * Math.min(1, t * 12) * Math.min(1, (0.4 - t) * 20); }); } },
];

export function kitSample(k) { return toLevels(KIT[k].make()); }

// a song's sample k as audio (-1…1) at SMP_RATE, centred on 0: for a chip that
// plays samples as sound (not as the PSG's levels). Its last levels fade to the
// PSG's 0, its lowest level; here they fade to the middle, or the sample would
// end with a thump.
export function sampleAudioOf(d, k) {
  const L = d[SMPBASE + k * 2] | (d[SMPBASE + k * 2 + 1] << 8), base = SMPDATA + k * (SMPMAX / 2);
  const x = new Float32Array(L);
  for (let i = 0; i < L; i++) x[i] = levelToAudio((d[base + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15);
  let mean = 0; for (const v of x) mean += v / Math.max(1, L);
  for (let i = 0; i < L; i++) x[i] -= mean;
  const F = Math.min(24, L >> 2), from = L > F ? x[L - F - 1] : 0;
  for (let i = L - F, n = F; i < L; i++, n--) x[i] = from * n / (F + 1);
  return x;
}
