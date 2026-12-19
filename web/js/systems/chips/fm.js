// Yamaha FM sound chips, written as VGM writes them:
//   OPLL  YM2413 (MSX-MUSIC, FM-PAC): 9 two-operator voices, 15 built-in
//         sounds and one of your own (VGM 0x51)
//   OPL3  YMF262 (Sound Blaster 16, Pro 2): 18 two-operator voices, 8
//         waveforms, stereo (VGM 0x5E, 0x5F)
//   OPN2  YM2612 (Mega Drive / Genesis): 6 four-operator voices, 8
//         algorithms, stereo, an 8-bit DAC on voice 6 (VGM 0x52, 0x53)
// One operator engine plays all three: sine-based waveforms, phase
// modulation, feedback, and envelopes timed as the chips time them (the
// attenuation in dB rises at 96 dB per "decay time" of the rate; attacks
// are exponential). Close to the chips, not exact: VGM players play the
// exported writes with exact emulations.
import { ChanMix } from '../common/driver.js';

const TAB = 1024;
// the waveforms of a cycle (OPL3's eight; the OPLL's half sine is 1)
export const FM_WAVES = [
  (p) => Math.sin(2 * Math.PI * p),
  (p) => (p < 0.5 ? Math.sin(2 * Math.PI * p) : 0),
  (p) => Math.abs(Math.sin(2 * Math.PI * p)),
  (p) => (p % 0.5 < 0.25 ? Math.abs(Math.sin(2 * Math.PI * p)) : 0),
  (p) => (p < 0.5 ? Math.sin(4 * Math.PI * p) : 0),
  (p) => (p < 0.5 ? Math.abs(Math.sin(4 * Math.PI * p)) : 0),
  (p) => (p < 0.5 ? 1 : -1),
  (p) => (p < 0.5 ? 2 ** (-16 * p) : -(2 ** (-16 * (1 - p)))),
].map((f) => Float32Array.from({ length: TAB }, (_, i) => f(i / TAB)));
export const FM_WAVE_NAMES = ['sine', 'half sine', 'absolute sine', 'quarter sine', 'alternating sine', 'camel sine', 'square', 'log saw'];

// attenuation (1/16 dB steps) to a gain
const DB16 = Float32Array.from({ length: 96 * 16 + 1 }, (_, i) => (i >= 96 * 16 ? 0 : 10 ** (-i / 16 / 20)));
const gainOf = (db) => (db >= 96 ? 0 : DB16[(db * 16) | 0]);

export const OPL_MUL = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 12, 12, 15, 15];
const OPN_MUL = [0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
// OPN detune: a small fixed offset (about 0, 1, 2, 3 cents up; 4-7 down)
const OPN_DT = [0, 1, 2, 3, 0, -1, -2, -3];

// The 96 dB decay time (seconds) of an effective rate 0-63 ("4 × rate +
// key scaling"); attacks take about 7% of it
function decayTime(base, R) { return R <= 0 ? Infinity : base * 2 ** ((4 - R) / 4); }

class Op {
  constructor() {
    this.mul = 1; this.dt = 0; this.tl = 0; this.ar = 0; this.dr = 0; this.sr = 0; this.sl = 0; this.rr = 0;
    this.ws = 0; this.am = 0; this.vib = 0; this.hold = 1; this.ksr = 0;
    this.phase = 0; this.inc = 0; this.a = 96; this.st = 0;   // st: 0 off, 1 attack, 2 decay, 3 sustain, 4 release
    this.k = new Float64Array(5);                             // per sample: attack factor, decay, sustain, release dB
    this.y = 0;
  }
}

class Chan {
  constructor(n) { this.op = Array.from({ length: n }, () => new Op()); this.alg = 0; this.fb = 0; this.fb1 = 0; this.fb2 = 0; this.hz = 0; this.kc = 0; this.l = 1; this.r = 1; this.vol = 0; }
}

// what each chip family shares: envelopes, LFOs and a voice's sample
class FmCore {
  constructor(sampleRate, nch, nop, { egBase, modDepth, ksrFn, damp = false }) {
    this.sr = sampleRate;
    // (the OPLL's damp: a note keyed on while the last one still sounds first
    // fades that one out fast, then starts; no click from the phase starting again)
    this.damp = damp ? 96 / (0.006 * sampleRate) : 0;
    this.ch = Array.from({ length: nch }, () => new Chan(nop));
    this.egBase = egBase; this.modDepth = modDepth;
    this.ksrFn = ksrFn;
    this.lfo = 0; this.amDb = 1; this.vibC = 7;               // AM depth (dB), vibrato (cents)
    this.mix = new ChanMix(nch);
    this.gain = 0.25;
  }
  // the per-sample steps of an operator's envelope (after a change of its rates or pitch)
  rates(c, o) {
    const ks = this.ksrFn(c, o), sr = this.sr;
    const R = (r) => (r ? Math.min(63, r + ks) : 0);
    const att = decayTime(this.egBase, R(o.ar)) * 0.072;
    o.k[1] = R(o.ar) >= 60 ? 1 : (att === Infinity ? 0 : 1 - Math.exp(-Math.log(129) / (att * sr)));
    o.k[2] = 96 / decayTime(this.egBase, R(o.dr)) / sr;
    o.k[3] = o.hold ? 0 : 96 / decayTime(this.egBase, R(o.sr)) / sr;
    o.k[4] = 96 / decayTime(this.egBase, R(o.rr)) / sr;
  }
  keyOn(c, o) {
    if (o.st !== 0 && o.st !== 4) return;
    if (this.damp && o.st === 4 && o.a < 90) { o.st = 5; o.dc = c; return; }
    this.start(c, o);
  }
  start(c, o) { this.rates(c, o); o.st = 1; o.phase = 0; if (o.k[1] >= 1) { o.a = 0; o.st = 2; } }
  keyOff(o) { if (o.st && o.st !== 4) o.st = 4; }
  env(o) {
    switch (o.st) {
      case 1: o.a -= (o.a + 0.75) * o.k[1]; if (o.a <= 0.01) { o.a = 0; o.st = 2; } break;
      case 2: o.a += o.k[2]; if (o.a >= o.sl) { o.a = o.sl; o.st = 3; } break;
      case 3: o.a += o.k[3]; break;
      case 4: o.a += o.k[4]; break;
      case 5: o.a += this.damp; if (o.a >= 90) this.start(o.dc, o); break;
      default: return;
    }
    if (o.a >= 96) { o.a = 96; if (o.st > 2) o.st = 0; }
  }
  // an operator's output, -1…1, phase-modulated by mod (cycles)
  opOut(o, mod, amDb, vib) {
    this.env(o);
    o.phase += o.vib ? o.inc * vib : o.inc;
    if (o.phase >= 1) o.phase -= Math.floor(o.phase);
    if (o.st === 0) return 0;
    const g = gainOf(o.a + o.tl + (o.am ? amDb : 0));
    if (!g) return 0;
    const p = o.phase + mod;
    return FM_WAVES[o.ws][((p - Math.floor(p)) * TAB) | 0] * g;
  }
  setPitch(c) { for (const o of c.op) { o.inc = c.hz * o.mul / this.sr * 2 ** (o.dt / 1200); if (o.st) this.rates(c, o); } }
  // the voice's sample (algorithms: OPL 0 FM 1 AM; OPN 0-7)
  voice(c, amDb, vib) {
    const op = c.op, d = this.modDepth;
    // (feedback 1-7: π/16 … 4π of the last two outputs' mean, in cycles)
    const fbm = c.fb ? (c.fb1 + c.fb2) * 2 ** (c.fb - 1) / 64 : 0;
    const m = this.opOut(op[0], fbm, amDb, vib);
    c.fb2 = c.fb1; c.fb1 = m;
    if (op.length === 2) {
      if (c.alg & 1) return m + this.opOut(op[1], 0, amDb, vib);
      return this.opOut(op[1], m * d, amDb, vib);
    }
    let s2, s3;
    switch (c.alg) {
      case 0: s2 = this.opOut(op[1], m * d, amDb, vib); s3 = this.opOut(op[2], s2 * d, amDb, vib); return this.opOut(op[3], s3 * d, amDb, vib);
      case 1: s2 = this.opOut(op[1], 0, amDb, vib); s3 = this.opOut(op[2], (m + s2) * d, amDb, vib); return this.opOut(op[3], s3 * d, amDb, vib);
      case 2: s2 = this.opOut(op[1], 0, amDb, vib); s3 = this.opOut(op[2], s2 * d, amDb, vib); return this.opOut(op[3], (m + s3) * d, amDb, vib);
      case 3: s2 = this.opOut(op[1], m * d, amDb, vib); s3 = this.opOut(op[2], 0, amDb, vib); return this.opOut(op[3], (s2 + s3) * d, amDb, vib);
      case 4: s2 = this.opOut(op[1], m * d, amDb, vib); s3 = this.opOut(op[2], 0, amDb, vib); return s2 + this.opOut(op[3], s3 * d, amDb, vib);
      case 5: return this.opOut(op[1], m * d, amDb, vib) + this.opOut(op[2], m * d, amDb, vib) + this.opOut(op[3], m * d, amDb, vib);
      case 6: return this.opOut(op[1], m * d, amDb, vib) + this.opOut(op[2], 0, amDb, vib) + this.opOut(op[3], 0, amDb, vib);
      default: return m + this.opOut(op[1], 0, amDb, vib) + this.opOut(op[2], 0, amDb, vib) + this.opOut(op[3], 0, amDb, vib);
    }
  }
  extra() { return null; }           // a voice replaced by something else (the OPN2's DAC): its sample, or null
  render(outL, outR, i, n) {
    const lfoInc = 1 / this.sr, chs = this.ch, g = this.gain;
    for (let s = i; s < i + n; s++) {
      this.lfo += lfoInc; if (this.lfo >= 100) this.lfo -= 100;
      const amDb = this.amDb * (0.5 - 0.5 * Math.cos(2 * Math.PI * 3.7 * this.lfo));
      const vib = 2 ** (this.vibC * Math.sin(2 * Math.PI * 6.1 * this.lfo) / 1200);
      for (let k = 0; k < chs.length; k++) {
        const c = chs[k];
        const x = this.extra(k);
        let y;
        // (the voice's own envelopes and phases go on under the DAC, as on the chip)
        if (x !== null) { y = x; if (c.op.some((o) => o.st)) this.voice(c, amDb, vib); } else {
          if (!c.op.some((o) => o.st)) { this.mix.add(outL, outR, s, k, 0); continue; }
          y = this.voice(c, amDb, vib);
        }
        this.mix.add(outL, outR, s, k, y * g, c.l, c.r);
      }
    }
  }
}

// ---- OPLL (YM2413) ----
// ROM sounds 1-15 (as emu2413 has them: the registers 0-7 of each)
export const OPLL_ROM = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0x71, 0x61, 0x1e, 0x17, 0xd0, 0x78, 0x00, 0x17],
  [0x13, 0x41, 0x1a, 0x0d, 0xd8, 0xf7, 0x23, 0x13],
  [0x13, 0x01, 0x99, 0x00, 0xf2, 0xc4, 0x11, 0x23],
  [0x31, 0x61, 0x0e, 0x07, 0xa8, 0x64, 0x70, 0x27],
  [0x32, 0x21, 0x1e, 0x06, 0xe0, 0x76, 0x00, 0x28],
  [0x31, 0x22, 0x16, 0x05, 0xe0, 0x71, 0x00, 0x18],
  [0x21, 0x61, 0x1d, 0x07, 0x82, 0x81, 0x10, 0x07],
  [0x23, 0x21, 0x2d, 0x14, 0xa2, 0x72, 0x00, 0x07],
  [0x61, 0x61, 0x1b, 0x06, 0x64, 0x65, 0x10, 0x17],
  [0x41, 0x61, 0x0b, 0x18, 0x85, 0xf7, 0x71, 0x07],
  [0x13, 0x01, 0x83, 0x11, 0xfa, 0xe4, 0x10, 0x04],
  [0x17, 0xc1, 0x24, 0x07, 0xf8, 0xf8, 0x22, 0x12],
  [0x61, 0x50, 0x0c, 0x05, 0xc2, 0xf5, 0x20, 0x42],
  [0x01, 0x01, 0x55, 0x03, 0xc9, 0x95, 0x03, 0x02],
  [0x61, 0x41, 0x89, 0x03, 0xf1, 0xe4, 0x40, 0x13],
];
export const OPLL_ROM_NAMES = ['your own', 'violin', 'guitar', 'piano', 'flute', 'clarinet', 'oboe', 'trumpet', 'organ', 'horn', 'synthesizer', 'harpsichord', 'vibraphone', 'synth bass', 'wood bass', 'electric guitar'];
export const OPLL_CLOCK = 3579545;

export class OPLL extends FmCore {
  constructor(sampleRate, clock = OPLL_CLOCK) {
    super(sampleRate, 9, 2, { egBase: 39.28064 * OPLL_CLOCK / clock, modDepth: 2, ksrFn: (c, o) => (o.ksr ? c.kc : c.kc >> 2), damp: true });
    this.base = clock / 72;
    this.r = new Uint8Array(0x40);
    this.amDb = 4.8; this.vibC = 13.75;
    this.gain = 0.16;
  }
  // a voice's sound: the ROM's, or registers 0-7
  patch(k) { const ins = this.r[0x30 + k] >> 4; return ins ? OPLL_ROM[ins] : this.r.subarray(0, 8); }
  load(k) {
    const c = this.ch[k], p = this.patch(k);
    for (let n = 0; n < 2; n++) {
      const o = c.op[n], a = p[n];
      o.am = a >> 7; o.vib = (a >> 6) & 1; o.hold = (a >> 5) & 1; o.ksr = (a >> 4) & 1; o.mul = OPL_MUL[a & 15];
      o.ar = (p[4 + n] >> 4) * 4; o.dr = (p[4 + n] & 15) * 4;
      o.sl = (p[6 + n] >> 4) === 15 ? 93 : (p[6 + n] >> 4) * 3;
      o.rr = (p[6 + n] & 15) * 4; o.sr = o.rr;
      o.ws = (p[3] >> (3 + n)) & 1;
    }
    c.op[0].tl = (p[2] & 63) * 0.75;
    c.op[1].tl = (this.r[0x30 + k] & 15) * 3;
    c.fb = p[3] & 7; c.alg = 0;
    const lo = this.r[0x10 + k], hi = this.r[0x20 + k], fnum = lo | ((hi & 1) << 8), block = (hi >> 1) & 7;
    c.hz = fnum * this.base / 2 ** (19 - block); c.kc = block * 2 + (fnum >> 8);
    // released: with "sustain" slowly (rate 5), a percussive sound at rate 7, else at its release rate
    if (!(hi & 0x10)) for (const o of c.op) { if (hi & 0x20) o.rr = 20; else if (!o.hold) o.rr = 28; }
    this.setPitch(c);
  }
  write(_cmd, a, d) {
    a &= 0x3f;
    const was = this.r[a];
    this.r[a] = d;
    if (a < 8) { for (let k = 0; k < 9; k++) if (!(this.r[0x30 + k] >> 4)) this.load(k); return; }
    const k = a & 15;
    if (k > 8 || a < 0x10) return;
    this.load(k);
    if ((a & 0xf0) === 0x20) {
      const c = this.ch[k];
      if ((d & 0x10) && !(was & 0x10)) for (const o of c.op) this.keyOn(c, o);
      if (!(d & 0x10) && (was & 0x10)) for (const o of c.op) { this.rates(c, o); this.keyOff(o); }
    }
  }
}

// ---- OPL3 (YMF262; the OPL2's registers are its first half) ----
export const OPL3_CLOCK = 14318180;
const SLOT_CH = [0, 1, 2, 0, 1, 2, -1, -1, 3, 4, 5, 3, 4, 5, -1, -1, 6, 7, 8, 6, 7, 8];
const SLOT_OP = [0, 0, 0, 1, 1, 1, -1, -1, 0, 0, 0, 1, 1, 1, -1, -1, 0, 0, 0, 1, 1, 1];

export class OPL3 extends FmCore {
  constructor(sampleRate, clock = OPL3_CLOCK) {
    super(sampleRate, 18, 2, { egBase: 39.28064 * OPL3_CLOCK / clock, modDepth: 2, ksrFn: (c, o) => (o.ksr ? c.kc : c.kc >> 2) });
    this.base = clock / 288;
    this.r = new Uint8Array(0x200);
    this.gain = 0.15;
  }
  op(a) {
    const s = a & 0x1f;
    if (s > 21 || SLOT_CH[s] < 0) return null;
    const k = SLOT_CH[s] + (a & 0x100 ? 9 : 0);
    return [this.ch[k], this.ch[k].op[SLOT_OP[s]]];
  }
  write(cmd, a, d) {
    a = (a & 255) | (cmd === 0x5f ? 0x100 : 0);
    this.r[a] = d;
    const lo = a & 0xff, hi = a & 0x100;
    if (lo >= 0x20 && lo < 0xa0 || lo >= 0xe0) {
      const x = this.op(a);
      if (!x) return;
      const [c, o] = x;
      switch (lo & 0xe0) {
        case 0x20: o.am = d >> 7; o.vib = (d >> 6) & 1; o.hold = (d >> 5) & 1; o.ksr = (d >> 4) & 1; o.mul = OPL_MUL[d & 15]; this.setPitch(c); break;
        case 0x40: o.tl = (d & 63) * 0.75; break;
        case 0x60: o.ar = (d >> 4) * 4; o.dr = (d & 15) * 4; break;
        case 0x80: o.sl = (d >> 4) === 15 ? 93 : (d >> 4) * 3; o.rr = (d & 15) * 4; o.sr = o.rr; break;
        default: o.ws = d & 7;
      }
      if (o.st) this.rates(c, o);
      return;
    }
    if (lo === 0xbd) { this.amDb = d & 0x80 ? 4.8 : 1; this.vibC = d & 0x40 ? 14 : 7; return; }
    const n = lo & 15;
    if (n > 8) return;
    const k = n + (hi ? 9 : 0), c = this.ch[k];
    if ((lo & 0xf0) === 0xa0 || (lo & 0xf0) === 0xb0) {
      const b = this.r[hi | 0xb0 | n], fnum = this.r[hi | 0xa0 | n] | ((b & 3) << 8), block = (b >> 2) & 7;
      c.hz = fnum * this.base / 2 ** (20 - block); c.kc = block * 2 + ((fnum >> 9) & 1);
      this.setPitch(c);
      if ((lo & 0xf0) === 0xb0) {
        const was = c.on; c.on = !!(d & 0x20);
        if (c.on && !was) for (const o of c.op) this.keyOn(c, o);
        if (!c.on && was) for (const o of c.op) this.keyOff(o);
      }
    } else if ((lo & 0xf0) === 0xc0) {
      c.fb = (d >> 1) & 7; c.alg = d & 1;
      const opl3 = this.r[0x105] & 1;
      c.l = opl3 ? (d >> 4) & 1 : 1; c.r = opl3 ? (d >> 5) & 1 : 1;
    }
  }
}

// ---- OPN2 (YM2612) ----
export const OPN2_CLOCK = 7670454;
const OPN_SLOT = [0, 2, 1, 3];         // register order S1 S3 S2 S4

export class OPN2 extends FmCore {
  constructor(sampleRate, clock = OPN2_CLOCK) {
    super(sampleRate, 6, 4, { egBase: 59.05 * OPN2_CLOCK / clock, modDepth: 4, ksrFn: (c, o) => c.kc >> (3 - o.ksr) });
    this.base = clock / 144;
    this.r = new Uint8Array(0x200);
    this.dac = 0; this.dacOn = false;
    this.amDb = 0; this.vibC = 0;                         // (its LFO stays off)
    this.gain = 0.14;
  }
  extra(k) { return k === 5 && this.dacOn ? (this.dac - 128) / 128 : null; }
  write(cmd, a, d) {
    a = (a & 255) | (cmd === 0x53 ? 0x100 : 0);
    this.r[a] = d;
    const lo = a & 0xff, part = a & 0x100 ? 3 : 0;
    if (!part) {
      if (lo === 0x28) {
        const n = d & 7, k = (n & 3) + (n & 4 ? 3 : 0);
        if ((n & 3) === 3 || k > 5) return;
        const c = this.ch[k];
        c.op.forEach((o, i) => { if (d & (0x10 << i)) this.keyOn(c, o); else this.keyOff(o); });
        return;
      }
      if (lo === 0x2a) { this.dac = d; return; }
      if (lo === 0x2b) { this.dacOn = !!(d & 0x80); return; }
    }
    if (lo < 0x30) return;
    const n = lo & 3;
    if (n === 3) return;
    const c = this.ch[n + part];
    if (lo < 0xa0) {
      const o = c.op[OPN_SLOT[(lo >> 2) & 3]];
      switch (lo & 0xf0) {
        case 0x30: o.dt = OPN_DT[(d >> 4) & 7]; o.mul = OPN_MUL[d & 15]; this.setPitch(c); break;
        case 0x40: o.tl = (d & 127) * 0.75; break;
        case 0x50: o.ksr = d >> 6; o.ar = (d & 31) * 2; break;
        case 0x60: o.am = d >> 7; o.dr = (d & 31) * 2; break;
        case 0x70: o.sr = (d & 31) * 2; o.hold = !(d & 31); break;
        case 0x80: o.sl = (d >> 4) === 15 ? 93 : (d >> 4) * 3; o.rr = (d & 15) * 4 + 2; break;
        default: return;
      }
      if (o.st) this.rates(c, o);
      return;
    }
    const base = a & 0x100;
    if ((lo & 0xfc) === 0xa0 || (lo & 0xfc) === 0xa4) {
      const hi = this.r[base | 0xa4 | n], fnum = this.r[base | 0xa0 | n] | ((hi & 7) << 8), block = (hi >> 3) & 7;
      c.hz = fnum * this.base / 2 ** (21 - block);
      c.kc = (block << 2) | (fnum >> 9);
      this.setPitch(c);
    } else if ((lo & 0xfc) === 0xb0) { c.fb = (d >> 3) & 7; c.alg = d & 7; }
    else if ((lo & 0xfc) === 0xb4) { c.l = d >> 7; c.r = (d >> 6) & 1; }
  }
}
