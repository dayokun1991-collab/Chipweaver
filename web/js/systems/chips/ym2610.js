// The Yamaha YM2610 (OPNB) of the Neo Geo, written as VGM writes it (0x58
// port A, 0x59 port B; the sample memories as VGM data blocks 0x82, 0x83):
//   FM       four four-operator voices (the OPN2's channels 2, 3, 5, 6)
//   SSG      an AY-3-8910 at clock / 4 (port A registers 0x00-0x0F)
//   ADPCM-A  six sample voices at a fixed clock / 432 (18.5 kHz), 4-bit
//            ADPCM, each with its own level and panning (port B 0x00-0x2F)
//   ADPCM-B  one sample voice at any rate (delta-N), 4-bit delta-T ADPCM,
//            for pitched samples (port A 0x10-0x1C)
// The two ADPCM codecs are here as well: the driver encodes the song's
// samples into the chip's memories.
import { OPN2 } from './fm.js';
import { PSG } from '../../psg.js';
import { ChanMix } from '../common/driver.js';

export const YM2610_CLOCK = 8000000;
export const ADPCMA_RATE = YM2610_CLOCK / 432;          // 18518.5 Hz
export const ADPCMB_BASE = YM2610_CLOCK / 144;          // delta-N 65536: 55.5 kHz

// ---- ADPCM-A (as MAME's ymadpcm.cpp has it) ----
const A_STEPS = [16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157,
  173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552];
const A_INC = [-1, -1, -1, -1, 2, 5, 7, 9];
const JEDI = new Int16Array(49 * 16);
for (let s = 0; s < 49; s++) for (let n = 0; n < 16; n++) { const v = ((2 * (n & 7) + 1) * A_STEPS[s]) >> 3; JEDI[s * 16 + n] = n & 8 ? -v : v; }
// one nibble: the accumulator after it (12-bit, wraps) and the step after it
const aAcc = (acc, step, nib) => { const a = (acc + JEDI[step * 16 + nib]) & 0xfff; return a & 0x800 ? a - 0x1000 : a; };
const aStep = (step, nib) => Math.max(0, Math.min(48, step + A_INC[nib & 7]));
const aNext = (acc, step, nib) => [aAcc(acc, step, nib), aStep(step, nib)];

// ---- ADPCM-B / delta-T (as MAME's ymadpcm.cpp has it) ----
const B_SCALE = [57, 57, 57, 57, 77, 102, 128, 153];
const bAcc = (acc, step, nib) => { const d = ((2 * (nib & 7) + 1) * step) >> 3; return Math.max(-32768, Math.min(32767, acc + (nib & 8 ? -d : d))); };
const bStep = (step, nib) => Math.max(127, Math.min(24576, (step * B_SCALE[nib & 7]) >> 6));
const bNext = (acc, step, nib) => [bAcc(acc, step, nib), bStep(step, nib)];

// audio (-1…1) to ADPCM bytes (high nibble first), padded with quiet to a
// multiple of 256 bytes (the chip's address unit), at least QUIET nibbles of
// it (the decoder comes back to 0 before the sample ends): each nibble is the
// one that comes closest (an accumulator that would wrap is never chosen)
const QUIET = 32;
function encode(x, accOf, stepOf, init, full, wraps) {
  const out = new Uint8Array(Math.max(256, Math.ceil((x.length + QUIET) / 512) * 256));
  let [acc, step] = init;
  for (let i = 0; i < out.length * 2; i++) {
    const xi = i < x.length ? x[i] : 0;
    const want = Math.round((Number.isFinite(xi) ? Math.max(-1, Math.min(1, xi)) : 0) * full);
    let best = 0, bestErr = Infinity, bestAcc = acc;
    for (let nib = 0; nib < 16; nib++) {
      if (wraps && Math.abs(acc + JEDI[step * 16 + nib]) > 2047) continue;
      const a = accOf(acc, step, nib), e = Math.abs(a - want);
      if (e < bestErr) { bestErr = e; best = nib; bestAcc = a; }
    }
    acc = bestAcc; step = stepOf(step, best);
    out[i >> 1] |= i & 1 ? best : best << 4;
  }
  return out;
}
export const encodeAdpcmA = (x) => encode(x, aAcc, aStep, [0, 0], 2047 * 0.9, true);
export const encodeAdpcmB = (x) => encode(x, bAcc, bStep, [0, 127], 32767 * 0.9, false);
function decode(bytes, next, init, full) {
  const out = new Float32Array(bytes.length * 2);
  let [acc, step] = init;
  for (let i = 0; i < out.length; i++) { [acc, step] = next(acc, step, (bytes[i >> 1] >> (i & 1 ? 0 : 4)) & 15); out[i] = acc / full; }
  return out;
}
export const decodeAdpcmA = (b) => decode(b, aNext, [0, 0], 2048);
export const decodeAdpcmB = (b) => decode(b, bNext, [0, 127], 32768);

const OUT = 0.22;                       // a sample voice at full level: a little louder than a loud FM voice
const SSG_GAIN = 0.63;                  // (the SSG sits under the FM on the Neo Geo: 4 dB softer than the AY systems)

// the six ADPCM-A voices
class AdpcmA {
  constructor(sampleRate, clock) {
    this.inc = clock / 432 / sampleRate;
    this.rom = new Uint8Array(0);
    this.r = new Uint8Array(0x30);
    this.tl = 63;
    this.mix = new ChanMix(6);
    this.v = Array.from({ length: 6 }, () => ({ on: false, nib: 0, end: 0, acc: 0, step: 0, pos: 0, prev: 0, cur: 0 }));
  }
  write(a, d) {
    this.r[a] = d;
    if (a === 0x00) {
      for (let k = 0; k < 6; k++) {
        if (!(d & (1 << k))) continue;
        const c = this.v[k];
        if (d & 0x80) { c.on = false; continue; }
        c.nib = ((this.r[0x18 + k] << 8) | this.r[0x10 + k]) << 9;
        c.end = ((((this.r[0x28 + k] << 8) | this.r[0x20 + k]) << 8) | 0xff) * 2 + 1;
        c.acc = 0; c.step = 0; c.pos = 0; c.prev = 0; c.cur = 0; c.on = true;
      }
    } else if (a === 0x01) this.tl = d & 63;
  }
  render(outL, outR, i, n) {
    const tlDb = (63 - this.tl) * 0.75;
    for (let k = 0; k < 6; k++) {
      const c = this.v[k], lr = this.r[0x08 + k];
      if (!c.on) { for (let s = i; s < i + n; s++) this.mix.add(outL, outR, s, k, 0); continue; }
      // (0.75 dB a step of the voice's level and the total level: 63 steps or more is silence)
      const att = (31 - (lr & 31)) + (63 - this.tl);
      const g = att >= 63 ? 0 : OUT * 10 ** (-((31 - (lr & 31)) * 0.75 + tlDb) / 20) / 2048, gl = lr >> 7, gr = (lr >> 6) & 1;
      for (let s = i; s < i + n; s++) {
        c.pos += this.inc;
        while (c.pos >= 1 && c.on) {
          c.pos -= 1;
          if (c.nib > c.end || (c.nib >> 1) >= this.rom.length) { c.on = false; c.cur = 0; break; }
          c.prev = c.cur;
          [c.acc, c.step] = aNext(c.acc, c.step, (this.rom[c.nib >> 1] >> (c.nib & 1 ? 0 : 4)) & 15);
          c.cur = c.acc; c.nib++;
        }
        const x = c.on ? c.prev + (c.cur - c.prev) * c.pos : 0;
        this.mix.add(outL, outR, s, k, x * g, gl, gr);
      }
    }
  }
}

// the ADPCM-B voice
class AdpcmB {
  constructor(sampleRate, clock) {
    this.base = clock / 144 / 65536 / sampleRate;
    this.rom = new Uint8Array(0);
    this.r = new Uint8Array(0x20);
    this.mix = new ChanMix(1);
    this.on = false; this.nib = 0; this.end = 0; this.acc = 0; this.step = 127; this.pos = 0; this.prev = 0; this.cur = 0;
  }
  start() {
    this.nib = ((this.r[0x13] << 8) | this.r[0x12]) << 9;
    this.end = ((((this.r[0x15] << 8) | this.r[0x14]) << 8) | 0xff) * 2 + 1;
    this.acc = 0; this.step = 127; this.pos = 0; this.prev = 0; this.cur = 0;
  }
  write(a, d) {
    this.r[a] = d;
    if (a === 0x10) {
      if (d & 1) { this.on = false; return; }
      if (d & 0x80) { this.start(); this.on = true; } else this.on = false;
    }
  }
  render(outL, outR, i, n) {
    const r = this.r;
    if (!this.on) { for (let s = i; s < i + n; s++) this.mix.add(outL, outR, s, 0, 0); return; }
    const inc = ((r[0x1a] << 8) | r[0x19]) * this.base, g = OUT * r[0x1b] / 255 / 32768, gl = r[0x11] >> 7, gr = (r[0x11] >> 6) & 1;
    for (let s = i; s < i + n; s++) {
      this.pos += inc;
      while (this.pos >= 1 && this.on) {
        this.pos -= 1;
        if (this.nib > this.end || (this.nib >> 1) >= this.rom.length) {
          if (r[0x10] & 0x10) this.start(); else { this.on = false; this.cur = 0; break; }
        }
        this.prev = this.cur;
        [this.acc, this.step] = bNext(this.acc, this.step, (this.rom[this.nib >> 1] >> (this.nib & 1 ? 0 : 4)) & 15);
        this.cur = this.acc; this.nib++;
      }
      const x = this.on ? this.prev + (this.cur - this.prev) * this.pos : 0;
      this.mix.add(outL, outR, s, 0, x * g, gl, gr);
    }
  }
}

// the whole chip
export class YM2610 {
  constructor(sampleRate, clock = YM2610_CLOCK) {
    this.fm = new OPN2(sampleRate, clock);
    this.ssg = new PSG(sampleRate, clock / 4);
    this.a = new AdpcmA(sampleRate, clock);
    this.b = new AdpcmB(sampleRate, clock);
    this.tmpL = new Float32Array(0); this.tmpR = new Float32Array(0);
  }
  write(cmd, a, d) {
    a &= 255;
    // (the FM part has no channels 1 and 4 and no DAC: their writes do nothing)
    if (cmd === 0x58) {
      if (a < 0x10) this.ssg.write(a, d);
      else if (a < 0x20) this.b.write(a, d);
      else if (a === 0x2a || a === 0x2b || (a === 0x28 && (d & 3) === 0) || (a >= 0x30 && (a & 3) === 0)) return;
      else this.fm.write(0x52, a, d);
    } else if (a < 0x30) this.a.write(a, d);
    else if ((a & 3) !== 0) this.fm.write(0x53, a, d);
  }
  // the sample memories (VGM data blocks: 0x82 ADPCM-A, 0x83 ADPCM-B)
  block(w) {
    const m = w.block === 0x82 ? this.a : w.block === 0x83 ? this.b : null;
    if (!m) return;
    const end = w.start + w.data.length;
    if (m.rom.length < end) { const r = new Uint8Array(end); r.set(m.rom); m.rom = r; }
    m.rom.set(w.data, w.start);
  }
  render(outL, outR, i, n) {
    // (the SSG writes its samples rather than adding them)
    if (this.tmpL.length < n) { this.tmpL = new Float32Array(n); this.tmpR = new Float32Array(n); }
    const L = this.tmpL.subarray(0, n), R = outR ? this.tmpR.subarray(0, n) : null;
    this.ssg.render(L, R, 0, n);
    for (let k = 0; k < n; k++) { outL[i + k] += L[k] * SSG_GAIN; if (outR) outR[i + k] += R[k] * SSG_GAIN; }
    this.fm.render(outL, outR, i, n);
    this.a.render(outL, outR, i, n);
    this.b.render(outL, outR, i, n);
  }
}
