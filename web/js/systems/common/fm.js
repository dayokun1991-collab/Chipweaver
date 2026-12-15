// FM sounds for the FM systems (MSX-MUSIC, Sound Blaster, Mega Drive): a
// song keeps 32 of them in the waveform slots (32 bytes each), and an FM
// instrument's step byte picks one. A sound, in the chip's own ranges:
//   0  algorithm (OPL: 0 FM, 1 additive; OPN: 0-7)
//   1  feedback 0-7
//   2  OPLL: a built-in sound 1-15, or 0 for this one
//   4 + 7 × operator (2 operators: modulator, carrier; 4: S1-S4)
//      +0 MUL 0-15 | DT 0-7 << 4 (OPN)
//      +1 TL  0-63 (OPL) / 0-127 (OPN), attenuation in 0.75 dB steps
//      +2 AR  +3 DR  +4 SR (OPN: the second decay; OPL: 0 holds the
//         sustain, anything else lets it fade at RR), 0-15 (OPL) / 0-31 (OPN)
//      +5 SL << 4 | RR
//      +6 WS 0-7 | AM << 3 | VIB << 4 | KS << 5 (OPL 0-1, OPN 0-3)
// The drivers below turn a voice's sound, pitch, volume and notes into the
// chip's register writes.
import { SCCWBASE, WAVESZ } from '../../mtk.js';
import { PSG_HZ } from './voices.js';

export const FM_SOUNDS = 32;
export const OPS = 4, OPSZ = 7;

// an operator from its values
export const op = (mul, tl, ar, dr, sr, sl, rr, { ws = 0, am = 0, vib = 0, ks = 0, dt = 0 } = {}) => ({ mul, tl, ar, dr, sr, sl, rr, ws, am, vib, ks, dt });
export function packSound({ alg = 0, fb = 0, rom = 0, ops }) {
  const b = new Uint8Array(WAVESZ);
  b[0] = alg; b[1] = fb; b[2] = rom;
  ops.forEach((o, i) => {
    const p = 4 + i * OPSZ;
    b[p] = (o.mul & 15) | ((o.dt & 7) << 4); b[p + 1] = o.tl; b[p + 2] = o.ar; b[p + 3] = o.dr; b[p + 4] = o.sr;
    b[p + 5] = ((o.sl & 15) << 4) | (o.rr & 15);
    b[p + 6] = (o.ws & 7) | ((o.am & 1) << 3) | ((o.vib & 1) << 4) | ((o.ks & 3) << 5);
  });
  return b;
}
export function unpackSound(b) {
  const ops = [];
  for (let i = 0; i < OPS; i++) {
    const p = 4 + i * OPSZ;
    ops.push({
      mul: b[p] & 15, dt: (b[p] >> 4) & 7, tl: b[p + 1] & 127, ar: b[p + 2] & 31, dr: b[p + 3] & 31, sr: b[p + 4] & 31,
      sl: b[p + 5] >> 4, rr: b[p + 5] & 15, ws: b[p + 6] & 7, am: (b[p + 6] >> 3) & 1, vib: (b[p + 6] >> 4) & 1, ks: (b[p + 6] >> 5) & 3,
    });
  }
  return { alg: b[0] & 7, fb: b[1] & 7, rom: b[2] & 15, ops };
}
export const soundOffset = (n) => SCCWBASE + (n & 31) * WAVESZ;
export const soundBytes = (data, n) => data.subarray(soundOffset(n), soundOffset(n) + WAVESZ);

// what each chip family allows: the editor's ranges, and a sound cut to them
export const FM_KINDS = {
  opll: { ops: 2, algs: 1, tl: 63, rate: 15, waves: 2, ks: 1, rom: true, dt: false, sr: 'sustain' },
  opl: { ops: 2, algs: 2, tl: 63, rate: 15, waves: 8, ks: 1, rom: false, dt: false, sr: 'sustain' },
  opn: { ops: 4, algs: 8, tl: 127, rate: 31, waves: 1, ks: 3, rom: false, dt: true, sr: 'rate' },
};
// the carriers (operators heard) of an algorithm
export const carriers = (kind, alg) => (FM_KINDS[kind].ops === 2 ? (alg & 1 ? [0, 1] : [1])
  : [[3], [3], [3], [3], [1, 3], [1, 2, 3], [1, 2, 3], [0, 1, 2, 3]][alg & 7]);

// the starting sounds: two-operator ones (OPLL, OPL), made four-operator
// for the OPN as two detuned pairs (algorithm 4)
const S = (name, alg, fb, rom, m, c) => ({ name, alg, fb, rom, ops: [m, c] });
export const FM_STARTERS = [
  S('PIANO', 0, 4, 3, op(1, 34, 15, 5, 1, 6, 5), op(1, 0, 15, 3, 1, 8, 6)),
  S('E.PIANO', 0, 3, 0, op(14, 40, 15, 6, 1, 8, 6), op(1, 0, 15, 4, 1, 8, 6)),
  S('BASS', 0, 5, 14, op(1, 24, 15, 6, 1, 6, 8), op(1, 0, 15, 5, 1, 6, 8)),
  S('SYN BASS', 0, 6, 13, op(1, 18, 15, 3, 0, 3, 8, { ws: 1 }), op(1, 0, 15, 2, 0, 2, 8)),
  S('BRASS', 0, 6, 7, op(1, 22, 10, 2, 0, 2, 6), op(1, 0, 12, 2, 0, 2, 6)),
  S('STRINGS', 0, 3, 1, op(1, 30, 7, 2, 0, 2, 5, { vib: 1 }), op(1, 0, 6, 1, 0, 1, 5, { vib: 1 })),
  S('ORGAN', 1, 0, 8, op(2, 8, 15, 0, 0, 0, 7), op(1, 0, 15, 0, 0, 0, 7)),
  S('FLUTE', 0, 2, 4, op(1, 40, 9, 1, 0, 1, 6, { vib: 1 }), op(1, 0, 8, 1, 0, 1, 6, { vib: 1 })),
  S('LEAD', 0, 6, 10, op(1, 16, 15, 1, 0, 1, 6, { ws: 1 }), op(1, 0, 15, 1, 0, 1, 6, { ws: 1 })),
  S('BELL', 0, 2, 12, op(7, 30, 15, 4, 1, 6, 4), op(2, 0, 15, 3, 1, 7, 4)),
  S('GUITAR', 0, 5, 2, op(3, 26, 15, 5, 1, 7, 5), op(1, 0, 15, 4, 1, 7, 6)),
  S('HARPSI', 0, 5, 11, op(5, 28, 15, 6, 1, 8, 6), op(1, 0, 15, 4, 1, 8, 6)),
  S('KICK', 0, 0, 0, op(1, 63, 15, 15, 1, 15, 15), op(1, 0, 15, 6, 1, 15, 7)),
  S('SNARE', 0, 7, 0, op(15, 0, 15, 7, 1, 15, 8), op(1, 4, 15, 7, 1, 15, 8)),
  S('HIHAT', 0, 7, 0, op(15, 0, 15, 9, 1, 15, 9), op(12, 6, 15, 10, 1, 15, 10)),
];
// a starting sound as one family has it
export function starterSound(st, kind) {
  const k = FM_KINDS[kind];
  if (k.ops === 2) {
    return packSound({ alg: st.alg, fb: st.fb, rom: k.rom ? st.rom : 0, ops: st.ops.map((o) => ({ ...o, ws: Math.min(o.ws, k.waves - 1) })) });
  }
  // four operators: rates doubled, the pair twice (detuned up and down), 3 dB softer each
  const up = (o, car, dt) => ({ ...o, ar: Math.min(31, o.ar * 2 + 1), dr: o.dr * 2, sr: o.sr * 2, tl: Math.min(127, o.tl + (car ? 4 : 0)), ws: 0, dt });
  const [m, c] = st.ops;
  if (st.alg & 1) return packSound({ alg: 7, fb: st.fb, ops: [up(m, 1, 1), up(c, 1, 1), up(m, 1, 5), up(c, 1, 5)] });
  return packSound({ alg: 4, fb: st.fb, ops: [up(m, 0, 1), up(c, 1, 1), up(m, 0, 5), up(c, 1, 5)] });
}
// the song's FM sounds and the instruments that play them (bank: the FM
// instruments' bank)
export function putFmStarters(song, bank, kind, putInstruments) {
  FM_STARTERS.forEach((st, n) => song.data.set(starterSound(st, kind), soundOffset(n)));
  const T = 1;
  putInstruments(song, bank, FM_STARTERS.map((st, n) => {
    if (st.name === 'KICK') return [st.name, 1, 255, [[15, 0, 0, n, T], [15, 0, 40, n, T], [15, 0, 40, n, T], [15, 0, 40, n, T], [0, 0, 0, n, 0]]];
    if (st.name === 'SNARE' || st.name === 'HIHAT') return [st.name, 1, 255, [[15, 0, 0, n, T], [15, 0, 0, n, T], [0, 0, 0, n, 0]]];
    return [st.name, 1, 0, [[15, 0, 0, n, T]]];
  }));
}

// ---- pitch ----
// F-number and block of a frequency: fnum = hz · 2^(shift - block) / rate
function fnumOf(hz, rate, shift, max) {
  for (let block = 0; block < 8; block++) {
    const f = Math.round(hz * 2 ** (shift - block) / rate);
    if (f <= max) return [Math.max(0, f), block];
  }
  return [max, 7];
}
const hzOf = (per) => (per > 0 ? PSG_HZ / per : 0);
const panBits = (p = 0) => (p < -0.34 ? 1 : p > 0.34 ? 2 : 3);    // bit 0 left, 1 right
const TRIG_GAP = 0.0005;                                            // a new note: key off, then on this much later (s)

// a voice is heard (a note, the tone on, not muted, not silent)
const sounding = (v) => v.active && v.tone && !v.mute && v.vol > 0;
// a sound's carrier TL for a volume 0-15: 3 dB a step softer
const volTl = (tl, vol, max) => Math.min(max, tl + (15 - Math.min(15, vol)) * 4);

// A base for a chip's driver: remembers what it wrote (and writes only
// changes), the sound and the note of each voice
class FmWriter {
  constructor(n) { this.n = n; this.reset(); }
  reset() { this.r = new Map(); this.trig = new Int32Array(this.n).fill(-1); this.on = new Uint8Array(this.n); this.snd = new Array(this.n).fill(''); }
  put(w, cmd, a, d, force = false) {
    const k = cmd * 512 + a;
    if (!force && this.r.get(k) === d) return;
    this.r.set(k, d); w.push([cmd, a, d]);
  }
}

// OPLL: voices 0-8. Its one sound of your own is the last one a voice asked for.
export class OpllWriter extends FmWriter {
  constructor() { super(9); this.cmd = 0x51; }
  init() { return [[0x51, 0x0e, 0x00], [0x51, 0x0f, 0x00]]; }
  frame(w, vs, data) {
    for (let k = 0; k < Math.min(9, vs.length); k++) {
      const v = vs[k], b = soundBytes(data, v.byte), s = unpackSound(b);
      const play = sounding(v);
      if (!s.rom && play) {
        const [m, c] = s.ops, f = (o) => ((o.am & 1) << 7) | ((o.vib & 1) << 6) | ((o.sr ? 0 : 1) << 5) | ((o.ks & 1) << 4) | (o.mul & 15);
        const regs = [f(m), f(c), m.tl & 63, ((c.ws & 1) << 4) | ((m.ws & 1) << 3) | (s.fb & 7),
          ((m.ar & 15) << 4) | (m.dr & 15), ((c.ar & 15) << 4) | (c.dr & 15), (m.sl << 4) | m.rr, (c.sl << 4) | c.rr];
        regs.forEach((d, a) => this.put(w, 0x51, a, d));
      }
      const [fnum, block] = fnumOf(hzOf(v.per), 49716, 19, 511);
      this.put(w, 0x51, 0x30 + k, (s.rom << 4) | (play ? 15 - Math.min(15, v.vol) : 15));
      this.put(w, 0x51, 0x10 + k, fnum & 255);
      const hi = (block << 1) | (fnum >> 8);
      if (play && (v.trig !== this.trig[k] || !this.on[k])) {
        if (this.on[k]) w.push([0x51, 0x20 + k, hi]);
        this.r.set(0x51 * 512 + 0x20 + k, hi | 0x10);
        w.push([0x51, 0x20 + k, hi | 0x10, this.on[k] ? TRIG_GAP : 0]);
        this.on[k] = 1;
      } else if (!play) { this.put(w, 0x51, 0x20 + k, hi); this.on[k] = 0; }
      else this.put(w, 0x51, 0x20 + k, hi | 0x10);
      this.trig[k] = v.trig;
    }
  }
}

// OPL3: voices 0-17 (two-operator), stereo
const OPL_SLOT = [0, 1, 2, 8, 9, 10, 16, 17, 18];
export class Opl3Writer extends FmWriter {
  constructor(n = 9) { super(n); }
  init() { return [[0x5f, 0x05, 0x01], [0x5f, 0x04, 0x00], [0x5e, 0x01, 0x20], [0x5e, 0x08, 0x00], [0x5e, 0xbd, 0x00]]; }
  frame(w, vs, data, pan = []) {
    for (let k = 0; k < Math.min(this.n, vs.length); k++) {
      const v = vs[k], s = unpackSound(soundBytes(data, v.byte)), play = sounding(v);
      const cmd = k < 9 ? 0x5e : 0x5f, n = k % 9, sl = OPL_SLOT[n], car = carriers('opl', s.alg);
      s.ops.slice(0, 2).forEach((o, i) => {
        const a = sl + i * 3;
        this.put(w, cmd, 0x20 + a, ((o.am & 1) << 7) | ((o.vib & 1) << 6) | ((o.sr ? 0 : 1) << 5) | ((o.ks & 1) << 4) | (o.mul & 15));
        this.put(w, cmd, 0x40 + a, car.includes(i) ? volTl(o.tl & 63, play ? v.vol : 0, 63) : o.tl & 63);
        this.put(w, cmd, 0x60 + a, ((o.ar & 15) << 4) | (o.dr & 15));
        this.put(w, cmd, 0x80 + a, (o.sl << 4) | o.rr);
        this.put(w, cmd, 0xe0 + a, o.ws & 7);
      });
      this.put(w, cmd, 0xc0 + n, (panBits(pan[k]) << 4) | ((s.fb & 7) << 1) | (s.alg & 1));
      const [fnum, block] = fnumOf(hzOf(v.per), 49716, 20, 1023);
      this.put(w, cmd, 0xa0 + n, fnum & 255);
      const hi = (block << 2) | (fnum >> 8);
      if (play && (v.trig !== this.trig[k] || !this.on[k])) {
        if (this.on[k]) w.push([cmd, 0xb0 + n, hi]);
        this.r.set(cmd * 512 + 0xb0 + n, hi | 0x20);
        w.push([cmd, 0xb0 + n, hi | 0x20, this.on[k] ? TRIG_GAP : 0]);
        this.on[k] = 1;
      } else if (!play) { this.put(w, cmd, 0xb0 + n, hi); this.on[k] = 0; }
      else this.put(w, cmd, 0xb0 + n, hi | 0x20);
      this.trig[k] = v.trig;
    }
  }
}

// OPN2: voices 0-5, stereo; dac: the voice (5) the DAC plays instead, or -1
const OPN_REG = [0, 8, 4, 12];          // S1 S2 S3 S4 → register offsets
export class Opn2Writer extends FmWriter {
  constructor() { super(6); }
  init() { return [[0x52, 0x22, 0x00], [0x52, 0x27, 0x00], [0x52, 0x2b, 0x00], ...[0, 1, 2, 4, 5, 6].map((c) => [0x52, 0x28, c])]; }
  frame(w, vs, data, pan = [], dac = -1) {
    for (let k = 0; k < Math.min(6, vs.length); k++) {
      if (k === dac) continue;
      const v = vs[k], s = unpackSound(soundBytes(data, v.byte)), play = sounding(v);
      const cmd = k < 3 ? 0x52 : 0x53, n = k % 3, car = carriers('opn', s.alg), key = k < 3 ? k : k + 1;
      s.ops.forEach((o, i) => {
        const a = OPN_REG[i] + n;
        this.put(w, cmd, 0x30 + a, ((o.dt & 7) << 4) | (o.mul & 15));
        this.put(w, cmd, 0x40 + a, car.includes(i) ? volTl(o.tl & 127, play ? v.vol : 0, 127) : o.tl & 127);
        this.put(w, cmd, 0x50 + a, ((o.ks & 3) << 6) | (o.ar & 31));
        this.put(w, cmd, 0x60 + a, ((o.am & 1) << 7) | (o.dr & 31));
        this.put(w, cmd, 0x70 + a, o.sr & 31);
        this.put(w, cmd, 0x80 + a, (o.sl << 4) | o.rr);
        this.put(w, cmd, 0x90 + a, 0);
      });
      this.put(w, cmd, 0xb0 + n, ((s.fb & 7) << 3) | (s.alg & 7));
      this.put(w, cmd, 0xb4 + n, panBits(pan[k]) === 3 ? 0xc0 : panBits(pan[k]) === 1 ? 0x80 : 0x40);
      const [fnum, block] = fnumOf(hzOf(v.per), 7670454 / 144, 21, 2047);
      const hi = (block << 3) | (fnum >> 8), lo = fnum & 255;
      if (this.r.get(cmd * 512 + 0xa4 + n) !== hi || this.r.get(cmd * 512 + 0xa0 + n) !== lo) {
        this.put(w, cmd, 0xa4 + n, hi, true); this.put(w, cmd, 0xa0 + n, lo, true);
      }
      if (play && (v.trig !== this.trig[k] || !this.on[k])) {
        if (this.on[k]) w.push([0x52, 0x28, key]);
        w.push([0x52, 0x28, 0xf0 | key, this.on[k] ? TRIG_GAP : 0]);
        this.on[k] = 1;
      } else if (!play && this.on[k]) { w.push([0x52, 0x28, key]); this.on[k] = 0; }
      this.trig[k] = v.trig;
    }
  }
}
