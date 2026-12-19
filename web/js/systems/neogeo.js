// The Neo Geo (MVS / AES / CD): the YM2610 (chips/ym2610.js). Voices A-C
// are its SSG (an AY-3-8910: the MSX PSG's instruments, envelope and
// effects), D-G its four FM voices, H-M the six ADPCM-A sample voices
// (drums, hits, voices: a sample at its own speed) and N the ADPCM-B voice
// (a sample played at the note's pitch; C-5 is its own speed). The song's
// samples go into the chip's two sample memories, encoded as the chip
// plays them. The SSG and the sample voices share the first instrument
// bank: an instrument with a sample is a sample instrument. Songs are
// .NGK files.
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments, SCCINS, PSG_HZ, exactPer } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { Opn2Writer, putFmStarters, panBits } from './common/fm.js';
import { fmChip, fmExport } from './common/fmsystem.js';
import { YM2610, YM2610_CLOCK, ADPCMA_RATE, ADPCMB_BASE, encodeAdpcmA, encodeAdpcmB } from './chips/ym2610.js';
import { scaledRegs } from '../psg.js';
import { NINS, NSMP, SMPBASE, SMPDATA, SMPMAX, TOTAL, I_SHAPE } from '../mtk.js';
import { levelToAudio, SMP_RATE, kitSample } from '../samples.js';

const VOICES = 14, FM0 = 3, A0 = 7, B = 13;
const BANKS = [0, 0, 0, SCCINS, SCCINS, SCCINS, SCCINS, 0, 0, 0, 0, 0, 0, 0];
const FM_SLOTS = [1, 2, 4, 5];                 // the OPN channels the YM2610 has
const SSG_CLOCK = YM2610_CLOCK / 4;
const RATES = { 60: 59.1856 };                 // the MVS / AES video rate
const C5 = 440 * 2 ** ((49 - 46) / 12);        // ADPCM-B: C-5 plays a sample at its own speed

export const NgSong = songClass({ magic: 'NEOTRK', kind: 'Neo Geo song', voices: VOICES, banks: BANKS, fx2: true, keep: { samples: true, env: true } });
const Base = engineClass({ voices: VOICES, banks: BANKS, fx2: true, sampleVoices: [7, 8, 9, 10, 11, 12, 13] });
export class NgEngine extends Base {
  // (the frame's envelope restart, for the driver: R13 is written only then)
  frame() { this.envOut = super.frame(); return this.envOut; }
}

// a sample (4-bit levels at SMP_RATE) as audio at a rate
function sampleAudio(d, k, rate) {
  const L = d[SMPBASE + k * 2] | (d[SMPBASE + k * 2 + 1] << 8), base = SMPDATA + k * (SMPMAX / 2);
  const src = new Float32Array(L);
  for (let i = 0; i < L; i++) src[i] = levelToAudio((d[base + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15);
  // (the levels sit around the middle of the PSG's range: centred again)
  let mean = 0; for (const x of src) mean += x / Math.max(1, L);
  for (let i = 0; i < L; i++) src[i] -= mean;
  // (a sample's last levels fade to the PSG's 0, its lowest level, not its
  // middle: they go to the middle here, or every sample ends with a thump)
  const F = Math.min(24, L >> 2), from = L > F ? src[L - F - 1] : 0;
  for (let i = L - F, k = F; i < L; i++, k--) src[i] = from * k / (F + 1);
  if (rate === SMP_RATE) return src;
  const n = Math.floor(L * rate / SMP_RATE), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const t = i * SMP_RATE / rate, j = Math.floor(t), f = t - j; out[i] = (src[j] || 0) * (1 - f) + (src[j + 1] || 0) * f; }
  return out;
}
// a sample's own key: its length and levels
function oneKey(d, k) {
  const L = d[SMPBASE + k * 2] | (d[SMPBASE + k * 2 + 1] << 8), base = SMPDATA + k * (SMPMAX / 2);
  let h = Math.imul(2166136261 ^ L, 16777619);
  for (let i = base; i < base + (L + 1 >> 1); i++) h = Math.imul(h ^ d[i], 16777619);
  return `${L}:${h >>> 0}`;
}
// (encoded samples, kept: a change to one sample encodes only that one again)
const encoded = new Map();
function encodeOnce(d, k, rate, enc) {
  const key = `${rate}:${oneKey(d, k)}`;
  let bytes = encoded.get(key);
  if (!bytes) {
    bytes = enc(sampleAudio(d, k, rate));
    if (encoded.size >= 96) encoded.delete(encoded.keys().next().value);
    encoded.set(key, bytes);
  }
  return bytes;
}
// the chip's two sample memories from the song's samples: { a, b: { rom, at: [[start, end] | null per sample] } }
export function sampleRoms(d) {
  const build = (rate, enc) => {
    const parts = [], at = [];
    let pos = 0;
    for (let k = 0; k < NSMP; k++) {
      const L = d[SMPBASE + k * 2] | (d[SMPBASE + k * 2 + 1] << 8);
      if (!L) { at.push(null); continue; }
      const bytes = encodeOnce(d, k, rate, enc);
      at.push([pos >> 8, ((pos + bytes.length) >> 8) - 1]);      // (in 256-byte units; the end is the last one)
      parts.push(bytes); pos += bytes.length;
    }
    const rom = new Uint8Array(pos);
    let o = 0; for (const p of parts) { rom.set(p, o); o += p.length; }
    return { rom, at };
  };
  return { a: build(ADPCMA_RATE, encodeAdpcmA), b: build(SMP_RATE, encodeAdpcmB) };
}
// (what the sample memories are made from: a change there makes them again)
const sampleKey = (d) => { let h = 2166136261; for (let i = SMPBASE; i < TOTAL; i++) h = Math.imul(h ^ d[i], 16777619); return h >>> 0; };

// a volume 0-15: ADPCM-A level 0-31 (1.5 dB a step), ADPCM-B level 0-255
const aLevel = (vol) => (vol > 0 ? 31 - (15 - Math.min(15, vol)) * 2 : 0);
const bLevel = (vol) => (vol > 0 ? Math.round(255 * 10 ** (-(15 - Math.min(15, vol)) * 1.5 / 20)) : 0);

export class NgDriver {
  constructor() {
    this.opn = new Opn2Writer({ cmds: [0x58, 0x59], slots: FM_SLOTS, clock: YM2610_CLOCK });
    this.hz = 60; this.pan = []; this.key = -1; this.roms = null;
    this.trig = new Int32Array(7).fill(-1); this.on = new Uint8Array(7);
    this.reset();
  }
  // (a sample that plays goes on: only what the chip's registers hold is forgotten)
  reset() { this.opn.reset(); this.ay = new Int16Array(16).fill(-1); this.r = new Map(); }
  put(w, cmd, a, d) { const k = cmd * 256 + a; if (this.r.get(k) === d) return; this.r.set(k, d); w.push([cmd, a, d]); }
  blocks(d) {
    this.key = sampleKey(d); this.roms = sampleRoms(d);
    const out = [];
    if (this.roms.a.rom.length) out.push({ block: 0x82, romSize: this.roms.a.rom.length, start: 0, data: this.roms.a.rom });
    if (this.roms.b.rom.length) out.push({ block: 0x83, romSize: this.roms.b.rom.length, start: 0, data: this.roms.b.rom });
    return out;
  }
  init(d) {
    return [...this.blocks(d), ...this.opn.init(), [0x58, 7, 0xbf], [0x59, 0x01, 0x3f], [0x59, 0x00, 0xbf], [0x58, 0x10, 0x01], [0x58, 0x10, 0x00]];
  }
  // (new sample memories: the samples playing stop, their places have moved)
  songChanged(d) {
    if (sampleKey(d) === this.key) return [];
    const w = [];
    for (let j = 0; j < 7; j++) if (this.on[j]) this.stop(w, j, A0 + j === B);
    return [...w, ...this.blocks(d)];
  }
  frame(vs, e) {
    const w = [], d = e.data;
    // the SSG: the engine's PSG registers at the chip's clock
    const regs = scaledRegs(e.reg, SSG_CLOCK);
    // (a step with no tone, noise or envelope is silent, as a sample instrument on A-C:
    // the chip would hold its output at the level)
    for (let ch = 0; ch < 3; ch++) if (!vs[ch].tone && !vs[ch].noise && !vs[ch].env) regs[8 + ch] = 0;
    for (let r = 0; r < 13; r++) if (regs[r] !== this.ay[r]) { w.push([0x58, r, regs[r]]); this.ay[r] = regs[r]; }
    if (e.envOut) w.push([0x58, 13, regs[13]]);
    // FM
    const fv = [], fp = [];
    FM_SLOTS.forEach((k, j) => { fv[k] = vs[FM0 + j]; fp[k] = this.pan[FM0 + j] ?? 0; });
    this.opn.frame(w, fv, d, fp);
    // the sample voices: a note with a sample starts it; it plays to its end
    // (or until the note is let go)
    for (let j = 0; j < 7; j++) {
      const v = vs[A0 + j], isB = A0 + j === B, mem = isB ? this.roms.b : this.roms.a, at = mem.at[v.smp];
      const pb = panBits(this.pan[A0 + j]), lr = (pb & 1 ? 0x80 : 0) | (pb & 2 ? 0x40 : 0);
      const held = v.active && !v.mute, audible = held && v.vol > 0;
      if (v.smpTrig !== this.trig[j]) {
        // a new note: its sample starts at the first frame it is heard (an
        // instrument may start at volume 0); one without a sample stops the last
        const waits = v.smp && at && held && !audible;
        if (!waits) this.trig[j] = v.smpTrig;
        if (v.smp && at && audible) {
          if (isB) {
            w.push([0x58, 0x10, 0x01]);
            this.put(w, 0x58, 0x12, at[0] & 255); this.put(w, 0x58, 0x13, at[0] >> 8);
            this.put(w, 0x58, 0x14, at[1] & 255); this.put(w, 0x58, 0x15, at[1] >> 8);
          } else {
            this.put(w, 0x59, 0x10 + j, at[0] & 255); this.put(w, 0x59, 0x18 + j, at[0] >> 8);
            this.put(w, 0x59, 0x20 + j, at[1] & 255); this.put(w, 0x59, 0x28 + j, at[1] >> 8);
          }
          this.on[j] = 2;                     // (started below, after its level)
        } else if (this.on[j]) this.stop(w, j, isB);
      } else if (this.on[j] && !audible) this.stop(w, j, isB);       // (volume 0 is silence: the chip's lowest level is not)
      if (!this.on[j]) continue;
      if (isB) {
        const hz = v.per > 0 ? PSG_HZ / exactPer(v.per) : C5;
        const dn = Math.max(1, Math.min(65535, Math.round(SMP_RATE * hz / C5 * 65536 / ADPCMB_BASE)));
        this.put(w, 0x58, 0x11, lr);
        this.put(w, 0x58, 0x19, dn & 255); this.put(w, 0x58, 0x1a, dn >> 8);
        this.put(w, 0x58, 0x1b, bLevel(v.vol));
        if (this.on[j] === 2) { w.push([0x58, 0x10, 0x80]); this.on[j] = 1; }
      } else {
        this.put(w, 0x59, 0x08 + j, lr | aLevel(v.vol));
        if (this.on[j] === 2) { w.push([0x59, 0x00, 1 << j]); this.on[j] = 1; }
      }
    }
    return w;
  }
  stop(w, j, isB) { w.push(isB ? [0x58, 0x10, 0x01] : [0x59, 0x00, 0x80 | (1 << j)]); this.on[j] = 0; }
}

export class NgPlayer extends VPlayer {
  static SIZE = NgSong.SIZE;
  static Engine = NgEngine;
  static Driver = NgDriver;
  static RATES = RATES;
  createChips(sr) { this.ym = new YM2610(sr); return [[[0x58, 0x59, 'block'], this.ym]]; }
  route(v) { return v < FM0 ? null : v < A0 ? [this.ym.fm, FM_SLOTS[v - FM0]] : v < B ? [this.ym.a, v - A0] : [this.ym.b, 0]; }
  setMix(gain, pan) { super.setMix(gain, pan); this.ym.ssg.setMix(gain.slice(0, 3), pan.slice(0, 3)); }
}

// the starting instruments of the first bank: SSG sounds, then sample ones
const T = 1, N = 2, E = 4;
const SSG_STARTERS = [
  ['LEAD', 2, 3, [[15, 0, 0, 0, T], [14, 0, 0, 0, T], [13, 0, 0, 0, T], [12, 0, 0, 0, T]]],
  ['ARP MAJ', 1, 0, [[12, 0, 0, 0, T], [12, 4, 0, 0, T], [12, 7, 0, 0, T]]],
  ['ARP MIN', 1, 0, [[12, 0, 0, 0, T], [12, 3, 0, 0, T], [12, 7, 0, 0, T]]],
  ['BUZZ BASS', 1, 0, [[15, 0, 0, 0, T | E]]],
  ['ECHO', 3, 255, [[11, 0, 0, 0, T], [0, 0, 0, 0, T], [6, 0, 0, 0, T], [0, 0, 0, 0, T], [3, 0, 0, 0, T], [0, 0, 0, 0, T]]],
  ['NOISE HAT', 1, 255, [[11, 0, 0, 1, N], [6, 0, 0, 1, N], [2, 0, 0, 1, N]]],
  ['NOISE SNR', 1, 255, [[14, 0, 0, 6, N], [11, 0, 0, 6, N], [8, 0, 0, 6, N], [5, 0, 0, 6, N], [2, 0, 0, 6, N]]],
];
// [name, kit sample, length of the instrument]: the sample plays to its end
const SAMPLE_STARTERS = [['KICK', 0], ['SNARE', 1], ['CLAP', 2], ['HIHAT', 3], ['OPEN HAT', 4], ['TOM', 5], ['CRASH', 7], ['ORCH HIT', 10]];
export function putNeoStarters(s) {
  s.data.fill(0, s.insOffset(1), s.insOffset(NINS));
  putInstruments(s, 0, [...SSG_STARTERS, ...SAMPLE_STARTERS.map(([name]) => [name, 1, 0, [[15, 0, 0, 0, 0]]])]);
  SAMPLE_STARTERS.forEach(([, kit], k) => {
    const slot = k + 1, i = SSG_STARTERS.length + 1 + k;
    s.setSample(slot, kitSample(kit));
    s.setInsByte(i, I_SHAPE, (s.insByte(i, I_SHAPE) & 15) | (slot << 4));
  });
  putFmStarters(s, SCCINS, 'opn', putInstruments);
}

const S1 = SSG_STARTERS.length + 1;              // the first sample instrument
export const NEOGEO = makeSystem({
  id: 'neogeo',
  name: 'Neo Geo',
  title: 'SNK Neo Geo – YM2610: FM, SSG and ADPCM samples',
  about: 'The Yamaha YM2610 of the Neo Geo MVS, AES and CD: an AY-style SSG (voices A–C), four 4-operator FM voices (D–G, '
    + 'the Mega Drive\'s kind of FM), six ADPCM-A sample voices for drums and hits (H–M) and one ADPCM-B voice that plays a sample '
    + 'at the note\'s pitch (N). Saved as .NGK; exported as VGM with the samples in it.',
  chips: {
    ssg: { label: 'SSG', name: 'YM2610 SSG (AY-3-8910)', voices: [0, 1, 2], bank: 0, count: NINS - 1, env: true, knobs: true, samples: true },
    fm: fmChip({ label: 'FM', name: 'YM2610 FM (OPNB)', voices: [3, 4, 5, 6], bank: SCCINS, count: NINS - 1, fm: 'opn' }),
    adpcm: {
      label: 'ADPCM', name: 'YM2610 ADPCM', voices: [7, 8, 9, 10, 11, 12, 13], bank: 0, count: NINS - 1, samples: true, stepFlags: [1, 8],
      byteRow: { label: '---', max: 31, title: 'Not used by the sample voices' },
    },
  },
  bankPrefix: 'F',
  bankLabel: { 0: 'SSG + ADPCM' },
  fx2: true,
  voiceNames: 'ABCDEFGHIJKLMN',
  chipOf: (v) => (v < FM0 ? 'ssg' : v < A0 ? 'fm' : 'adpcm'),
  // the first bank: an instrument with a sample plays on the sample voices
  insChip(i, song) {
    if (i > SCCINS) return 'fm';
    return song && song.insByte(i, I_SHAPE) >> 4 && song.sampleLength(song.insByte(i, I_SHAPE) >> 4) ? 'adpcm' : 'ssg';
  },
  rates: [{ hz: 60, fps: RATES[60], label: '59.19 Hz (MVS / AES)' }],
  ratesTitle: 'The Neo Geo\'s video frequency (59.19 Hz)',
  defaultRack: [
    { ins: S1, voice: 7, note: 49 }, { ins: S1 + 1, voice: 8, note: 49 }, { ins: S1 + 3, voice: 9, note: 49 },
    { ins: SCCINS + 4, voice: 3, note: 25 }, { ins: SCCINS + 9, voice: 4, note: 49 },
  ],
  rackNote: 'Each channel plays one instrument on one voice: A–C the SSG, D–G the FM voices (F1–FF), H–M the ADPCM-A sample voices, N the ADPCM-B voice (instruments with a sample play on H–N). Channels on the same voice share it: one note at a time.',
  helpNotes: { '8xx': '. On an FM voice: FM sound xx (0-31; 20 or more = the instrument\'s); on the SSG: the noise period; on the sample voices: nothing' },
  fxHint: (fx, v) => (fx !== 8 ? null : v >= FM0 && v < A0 ? ['FM sound', 'FM sound xx (0-31) for this voice'] : v >= A0 ? ['Nothing', 'does nothing on a sample voice'] : null),
  sampleInfo: 'Plays on the sample voices H–N: at its own speed on H–M (ADPCM-A, 18.5 kHz), at the note\'s pitch on N (ADPCM-B: C-5 is its own speed).',
  fileExt: 'ngk',
  fileKind: 'Neo Geo song',
  Song: NgSong,
  newSong() {
    const s = new NgSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    putNeoStarters(s);
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: fmExport('YM2610', ', with its ADPCM sample memories; the mixer\'s panning puts FM and sample voices left, right or in the middle'),
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: NgEngine, Driver: NgDriver, fps: RATES[60], hz: 60, mixer: o.mixer, system: 'SNK Neo Geo', title: o.title, date: o.date,
    header(v) { v.setUint32(0x4c, YM2610_CLOCK, true); },
  }),
  features: { samples: true },
  sampleVoice: A0,                                // (instrument previews with a sample play on H)
});
