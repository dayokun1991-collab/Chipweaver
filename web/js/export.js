// Offline rendering of a song to MP3 or WAV.
import { createPlayer } from './systems/audio.js';

export const EXPORT_RATE = 44100;
export const MAX_SECONDS = 15 * 60;      // longer songs are cut here, with a fade (memory)

// Render the song from the start until it has looped `loops` times.
// With fade, a few seconds of the loop are added while fading out.
// mix = { gain, pan } from the mixer; panning gives a stereo result.
// Returns { left, right } (right is null for mono).
// system: the song's system (its player plays it)
export async function renderSong(songData, { system = 'msx', hz = 60, loops = 1, fade = true, mix = null, onProgress } = {}) {
  const sr = EXPORT_RATE;
  const synth = createPlayer(system, sr, songData.slice(), hz);
  const stereo = !!mix && mix.pan.some((p) => Math.abs(p) > 0.001);
  if (mix) synth.setMix(mix.gain, mix.pan);
  synth.playSong(0, 0);
  const chunk = 4096, fadeLen = sr * 4;
  const parts = [], partsR = [];
  let total = 0, wraps = 0, fadeAt = -1;   // fadeAt: sample where the end begins
  while (total < sr * MAX_SECONDS) {
    const buf = new Float32Array(chunk), bufR = stereo ? new Float32Array(chunk) : null;
    synth.process(buf, chunk, bufR);
    // each time round (a short loop can go round several times in one chunk)
    for (const at of synth.wrapList) if (fadeAt < 0 && ++wraps >= loops) fadeAt = total + at;
    parts.push(buf);
    if (bufR) partsR.push(bufR);
    total += chunk;
    if (fadeAt >= 0 && total >= fadeAt + (fade ? fadeLen : 0)) break;
    if (onProgress && parts.length % 64 === 0) { onProgress(0.5 * Math.min(1, total / (sr * 180))); await tick(); }
  }
  // a song too long to render: cut at the limit, fading out before it
  const cut = fadeAt < 0;
  if (cut) fadeAt = Math.max(0, total - fadeLen);
  const len = fade || cut ? Math.min(total, fadeAt + fadeLen) : fadeAt;
  const join = (list) => {
    const out = new Float32Array(len);
    let o = 0;
    for (const p of list) { out.set(p.subarray(0, Math.min(p.length, len - o)), o); o += p.length; if (o >= len) break; }
    if (fade || cut) for (let i = fadeAt; i < len; i++) out[i] *= (len - i) / fadeLen;
    return out;
  };
  return { left: join(parts), right: stereo ? join(partsR) : null, cut };
}

export function toWav({ left, right }, sr = EXPORT_RATE) {
  const ch = right ? 2 : 1, n = left.length, bytes = n * 2 * ch;
  const buf = new ArrayBuffer(44 + bytes);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2 * ch, true); v.setUint16(32, 2 * ch, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, bytes, true);
  const g = headroom(left, right), out = new Int16Array(buf, 44), l = toPcm16(left, g), r = right ? toPcm16(right, g) : null;
  if (!r) out.set(l);
  else for (let i = 0; i < n; i++) { out[i * 2] = l[i]; out[i * 2 + 1] = r[i]; }
  return new Blob([buf], { type: 'audio/wav' });
}

export async function toMp3({ left, right }, { kbps = 192, sr = EXPORT_RATE, onProgress } = {}) {
  const lame = await loadLame();
  const enc = new lame.Mp3Encoder(right ? 2 : 1, sr, kbps);
  const g = headroom(left, right, 0.95), pcm = toPcm16(left, g), pcmR = right ? toPcm16(right, g) : null;
  const out = [];
  const block = 1152 * 20;
  for (let i = 0; i < pcm.length; i += block) {
    const mp3 = pcmR ? enc.encodeBuffer(pcm.subarray(i, i + block), pcmR.subarray(i, i + block)) : enc.encodeBuffer(pcm.subarray(i, i + block));
    if (mp3.length) out.push(new Uint8Array(mp3));
    if (onProgress && (i / block) % 20 === 0) { onProgress(0.5 + 0.5 * i / pcm.length); await tick(); }
  }
  const end = enc.flush();
  if (end.length) out.push(new Uint8Array(end));
  return new Blob(out, { type: 'audio/mpeg' });
}

// 8 voices at full volume can add up to more than full scale: then the whole
// render is made quieter (the same amount for both channels), not clipped.
// MP3 gets more room (max 0.95): its encoding overshoots the peaks a little
function headroom(left, right, max = 0.99) {
  let peak = 0;
  for (const ch of right ? [left, right] : [left]) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  return peak > max ? max / peak : 1;
}

function toPcm16(samples, gain = 1) {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-32767, Math.min(32767, Math.round(samples[i] * gain * 32767)));
  return pcm;
}

let lamePromise = null;
function loadLame() {
  if (globalThis.lamejs) return Promise.resolve(globalThis.lamejs);
  lamePromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('../vendor/lame.min.js', import.meta.url).href;
    s.onload = () => (globalThis.lamejs ? resolve(globalThis.lamejs) : reject(new Error('MP3 encoder did not load')));
    s.onerror = () => reject(new Error('Could not load the MP3 encoder'));
    document.head.appendChild(s);
  });
  return lamePromise;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
