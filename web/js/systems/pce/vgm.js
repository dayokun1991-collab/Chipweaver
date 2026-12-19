// VGM export of a PC Engine song: the HuC6280's register writes (VGM 1.61),
// for VGM players. Like the MSX's (vgm.js): the intro, then the part from
// the song's loop point, which players loop.
import { playFrames, gd3, VGM_RATE } from '../../vgm.js';
import { PceEngine } from './engine.js';
import { PCE_HZ } from './player.js';
import { SCCWBASE, WAVESZ } from '../../mtk.js';
import { PCE_CLOCK } from './huc6280.js';

// a frame: per voice [period, control (on | volume), noise], and its waveform (5-bit)
// (the same waveform is one shared array: a long song keeps one per waveform,
// not one per voice and frame)
const WAVES = new Map();
function waveOf(bytes) {
  const key = bytes.join();
  let w = WAVES.get(key);
  if (!w) { w = Array.from(bytes, (b) => (((b << 24) >> 24) + 128) >> 3); WAVES.set(key, w); }
  return w;
}
function snap(e) {
  return e.voices().map((o) => {
    const a = SCCWBASE + o.wave * WAVESZ;
    return {
      per: o.per & 4095,                         // (0: 4096, as on the chip)
      ctl: o.vol ? 0x80 | (o.vol * 2 + 1) : 0,
      noise: o.noise ? 0x80 | (o.nf & 31) : 0,
      wave: o.noise ? null : waveOf(e.data.subarray(a, a + WAVESZ)),
    };
  });
}

// a voice's balance register: left level in the high nibble, right in the
// low one, 3 dB a step (15: full); from the mixer's gain and pan, with the
// same constant-power panning as the player
export function balance(gain = 1, pan = 0) {
  const a = (pan + 1) * Math.PI / 4;
  const nib = (x) => (x <= 0 ? 0 : Math.max(0, Math.min(15, 15 + Math.round(20 * Math.log10(x) / 3))));
  return (nib(gain * Math.SQRT2 * Math.cos(a)) << 4) | nib(gain * Math.SQRT2 * Math.sin(a));
}

export function makePceVgm(songData, { title = '', date = '', mixer = null } = {}) {
  const engine = new PceEngine(songData.slice());
  WAVES.clear();
  // (the loop needs the voices playing the same: see playFrames)
  const state = (e) => e.voices().map((v) => (v.vol ? `${v.per},${v.vol},${v.noise},${v.wave},${v.nf}` : '-')).join(';');
  const { frames, loopStart } = playFrames(songData, { engine, snap, state });
  const perFrame = VGM_RATE / PCE_HZ;
  const cmd = [];
  const w = (r, v) => cmd.push(0xb9, r, v & 255);
  let last, acc = 0, total = 0, loopOffset = -1, loopSample = 0;
  const reset = () => { last = Array.from({ length: 6 }, () => ({ per: -1, ctl: -1, noise: -1, wave: '' })); };
  reset();
  w(1, 0xff);                                   // main volume: full, both sides
  w(8, 0); w(9, 0);                             // no LFO
  for (let c = 0; c < 6; c++) { w(0, c); w(5, mixer ? balance(mixer.gain[c], mixer.pan[c]) : 0xff); w(4, 0); }   // each voice: the mixer's balance, off
  let sel = 5;
  const select = (c) => { if (sel !== c) { w(0, c); sel = c; } };
  frames.forEach((f, i) => {
    if (i === loopStart) { loopOffset = cmd.length; loopSample = total; reset(); sel = -1; }
    f.forEach((o, c) => {
      const l = last[c];
      const key = o.wave ? o.wave.join(',') : l.wave;
      if (o.wave && key !== l.wave) {           // a new waveform: written with the voice off
        select(c);
        w(4, 0x40); w(4, 0);                    // (resets the waveform's write position)
        for (const x of o.wave) w(6, x);
        l.wave = key; l.ctl = 0;
      }
      if (o.per !== l.per) { select(c); w(2, o.per & 255); w(3, o.per >> 8); l.per = o.per; }
      if (c >= 4 && o.noise !== l.noise) { select(c); w(7, o.noise); l.noise = o.noise; }
      if (o.ctl !== l.ctl) { select(c); w(4, o.ctl); l.ctl = o.ctl; }
    });
    acc += perFrame;
    let n = Math.floor(acc);
    acc -= n;
    total += n;
    while (n > 0) { const k = Math.min(n, 65535); if (k === 735) cmd.push(0x62); else cmd.push(0x61, k & 255, k >> 8); n -= k; }
  });
  cmd.push(0x66);
  const tag = gd3({ title, date, system: 'PC Engine', notes: 'Made with Chipweaver' });
  const head = 0x100, size = head + cmd.length + tag.length;
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  out.set([0x56, 0x67, 0x6d, 0x20], 0);         // "Vgm "
  v.setUint32(0x04, size - 0x04, true);
  v.setUint32(0x08, 0x161, true);               // version 1.61
  v.setUint32(0x14, head + cmd.length - 0x14, true);
  v.setUint32(0x18, total, true);
  if (loopOffset >= 0) {
    v.setUint32(0x1c, head + loopOffset - 0x1c, true);
    v.setUint32(0x20, total - loopSample, true);
  }
  v.setUint32(0x24, 60, true);
  v.setUint32(0x34, head - 0x34, true);
  v.setUint32(0xa4, PCE_CLOCK, true);           // HuC6280
  out.set(cmd, head);
  out.set(tag, head + cmd.length);
  return { vgm: out, seconds: total / VGM_RATE, loopSeconds: loopOffset >= 0 ? (total - loopSample) / VGM_RATE : 0 };
}
