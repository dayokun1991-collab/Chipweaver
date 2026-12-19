// The NES (Famicom): the 2A03's APU. Voices A and B are pulse waves (the
// step byte picks the duty: 0 12.5%, 1 25%, 2 50%, 3 75%), C the triangle
// (no volume: on or off), D noise (the step byte: 0-15 the noise period, 0
// highest; add 16 for the short, metallic kind) and E the DPCM sample voice,
// which plays an instrument's sample drum (its note picks one of 16 speeds).
// Songs are .NTK files.
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments, exactPer } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { psgStarters, psgRack } from './common/starters.js';
import { NesApu, NES_CLOCK, NES_PAL_CLOCK, dmcRates } from './chips/nesapu.js';
import { SMPBASE, NSMP } from '../mtk.js';
import { sampleAudioOf, SMP_RATE } from '../samples.js';

const VOICES = 5, BANKS = [0, 0, 0, 0, 0];
const RATES = { 60: 60.0988, 50: 50.007 };
export const NesSong = songClass({ magic: 'NESTRK', kind: 'NES song', voices: VOICES, banks: BANKS, keep: { samples: true } });
export const NesEngine = engineClass({ voices: VOICES, banks: BANKS, sampleVoices: [4] });

// the song's sample drums as DPCM (1-bit steps) at one speed, from C000h,
// each at a 64-byte boundary: { data, at: [k] -> { addr, len } }
const DPCM_RATE = 9;                              // 11186 Hz (NTSC)
// the DPCM speed nearest to a note's pitch (C-5 plays a sample at DPCM_RATE;
// the chip's 16 speeds are not a semitone apart)
function dpcmRate(note, ratio) {
  const rates = dmcRates(ratio === 1 ? NES_CLOCK : NES_PAL_CLOCK), want = Math.log2(rates[DPCM_RATE]) - (note - 49) / 12;
  let best = 0;
  for (let k = 1; k < 16; k++) if (Math.abs(Math.log2(rates[k]) - want) < Math.abs(Math.log2(rates[best]) - want)) best = k;
  return best;
}
export function dpcmSamples(d, clock = NES_CLOCK) {
  const rate = clock / dmcRates(clock)[DPCM_RATE], out = [], at = [];
  let addr = 0;
  for (let k = 1; k < NSMP; k++) {
    const L = d[SMPBASE + k * 2] | (d[SMPBASE + k * 2 + 1] << 8);
    if (!L) continue;
    // (centred: the sample starts and ends at the level each note starts it at)
    const src = sampleAudioOf(d, k), lv = (i) => src[i];
    // (the chip plays 16n + 1 bytes: the length rounded up, the end padded
    // with bits that keep the level)
    const n = Math.floor(L * rate / SMP_RATE), bytes = Math.min(4081, Math.ceil((Math.ceil(n / 8) - 1) / 16) * 16 + 1);
    if (addr + bytes > 0x3ff0) break;            // (16 KB: the rest do not fit)
    const buf = new Uint8Array(bytes).fill(0x55);
    let level = 64;
    for (let i = 0; i < Math.min(bytes * 8, n); i++) {
      buf[i >> 3] &= ~(1 << (i & 7));
      const t = (i * SMP_RATE) / rate, j = Math.floor(t), f = t - j;
      const x = j + 1 < L ? lv(j) * (1 - f) + lv(j + 1) * f : j < L ? lv(j) : 0;
      const want = 64 + x * 60;
      if (want > level && level <= 125) { buf[i >> 3] |= 1 << (i & 7); level += 2; } else if (level >= 2) level -= 2;
    }
    at[k] = { a: addr >> 6, l: (bytes - 1) >> 4 };
    out.push([addr, buf]);
    addr = (addr + bytes + 63) & ~63;
  }
  const data = new Uint8Array(addr || 1);
  for (const [a, b] of out) data.set(b, a);
  return { data, at };
}

export class NesDriver {
  constructor() { this.hz = 60; this.pan = []; this.reset(); }
  // (forgets the registers; a sample drum that plays goes on, none starts)
  reset() { this.r = new Int16Array(0x18).fill(-1); this.trig = [-1, -1, -1, -1, this.trig?.[4] ?? -1]; this.dmc = !!this.dmc; }
  init(d) {
    this.dpcm = dpcmSamples(d, this.hz === 50 ? NES_PAL_CLOCK : NES_CLOCK);
    this.dpcmKey = this.dpcm.data.join();
    return [
      { block: 0xc2, addr: 0xc000, data: this.dpcm.data },
      [0xb4, 0x17, 0x40], [0xb4, 0x15, 0x0f], [0xb4, 0x01, 0x08], [0xb4, 0x05, 0x08], [0xb4, 0x08, 0x80], [0xb4, 0x11, 0x00],
    ];
  }
  // the song changed: its samples again when they did
  songChanged(d) {
    const p = dpcmSamples(d, this.hz === 50 ? NES_PAL_CLOCK : NES_CLOCK), key = p.data.join();
    if (key === this.dpcmKey) { this.dpcm = p; return []; }
    this.dpcm = p; this.dpcmKey = key;
    return [{ block: 0xc2, addr: 0xc000, data: p.data }];
  }
  frame(vs) {
    const w = [], r = this.r, ratio = this.hz === 50 ? NES_PAL_CLOCK / NES_CLOCK : 1;
    const set = (a, v, force = false) => { if (force || r[a] !== v) { w.push([0xb4, a, v]); r[a] = v; } };
    // (after a reset; a sample drum that plays is not stopped: $4015 keeps it)
    if (r[0x01] < 0) { if (!this.dmc) set(0x15, 0x0f); set(0x01, 0x08); set(0x05, 0x08); set(0x17, 0x40); }
    const sounds = (v) => !v.mute && v.vol > 0 && (v.tone || v.noise);
    // pulses A, B
    for (let c = 0; c < 2; c++) {
      // (11 bits: a note too low for them plays octaves up)
      let p = exactPer(vs[c].per) * ratio;
      while (p > 2048) p /= 2;
      const v = vs[c], b = c * 4, t = Math.max(8, Math.min(2047, Math.round(p) - 1));
      set(b, ((v.byte & 3) << 6) | 0x30 | (sounds(v) && v.tone ? v.vol : 0));
      set(b + 2, t & 255);
      // the high byte restarts the pulse: only when it changes or a note starts
      set(b + 3, 0xf8 | (t >> 8), v.trig !== this.trig[c] && sounds(v));
      this.trig[c] = v.trig;
    }
    // triangle C: on or off, an octave below a pulse at the same period
    {
      const v = vs[2], t = Math.max(2, Math.min(2047, Math.round(exactPer(v.per) * ratio / 2) - 1)), on = sounds(v) && v.tone;
      const was = r[0x08] === 0xff;
      set(0x08, on ? 0xff : 0x80);
      set(0x0a, t & 255);
      set(0x0b, 0xf8 | (t >> 8), on && !was);
    }
    // noise D
    {
      const v = vs[3];
      set(0x0c, 0x30 | (sounds(v) ? v.vol : 0));
      set(0x0e, (v.byte & 16 ? 0x80 : 0) | (v.byte & 15));
      set(0x0f, 0xf8, v.trig !== this.trig[3] && sounds(v));
      this.trig[3] = v.trig;
    }
    // DPCM E: a note with a sample drum starts it; its note picks the speed
    {
      const v = vs[4], s = this.dpcm?.at[v.smp];
      if (v.smpTrig !== this.trig[4]) {
        this.trig[4] = v.smpTrig;
        if (s && !v.mute) {
          w.push([0xb4, 0x15, 0x0f]);
          set(0x10, dpcmRate(v.note, ratio), true);
          set(0x12, s.a, true); set(0x13, s.l, true);
          set(0x11, 0x40, true);                       // (the level the samples were made from)
          w.push([0xb4, 0x15, 0x1f]);
          this.dmc = true;
        }
      } else if (this.dmc && (!v.active || v.mute)) { w.push([0xb4, 0x15, 0x0f]); this.dmc = false; }
    }
    return w;
  }
}

export class NesPlayer extends VPlayer {
  static SIZE = NesSong.SIZE;
  static Engine = NesEngine;
  static Driver = NesDriver;
  static RATES = RATES;
  createChips(sr) { this.apu = new NesApu(sr, this.hz === 50 ? NES_PAL_CLOCK : NES_CLOCK); return [[[0xb4, 'block'], this.apu]]; }
  setHz(hz) { super.setHz(hz); if (this.apu) { this.apu.setClock(this.hz === 50 ? NES_PAL_CLOCK : NES_CLOCK, this.sampleRate); this.fresh = true; } }
  route(v) { return [this.apu, v]; }
}

export const NES = makeSystem({
  id: 'nes',
  name: 'NES',
  title: 'NES / Famicom – 2A03 APU',
  chips: {
    apu: {
      label: 'APU', name: '2A03', voices: [0, 1, 2, 3, 4], noiseVoice: 3, bank: 0, count: 15, stepFlags: [1, 2, 8], samples: true,
      byteRow: { label: 'DTY', max: 31, title: 'On A and B the duty 0-3 (12.5, 25, 50, 75%); on D the noise 0-15 (0 highest), +16 for the short kind' },
    },
  },
  voiceNames: 'ABCDE',
  chipOf: () => 'apu',
  rates: [{ hz: 60, fps: RATES[60], label: '60 Hz (NTSC)' }, { hz: 50, fps: RATES[50], label: '50 Hz (PAL)' }],
  ratesTitle: 'Video frequency: 60 Hz (Japan/US NES) or 50 Hz (European NES)',
  defaultRack: psgRack(2, 3, 2, 0),
  rackNote: 'Each channel plays one instrument on one of the NES voices: A and B pulse, C triangle, D noise, E samples (an instrument\'s sample drum). Channels on the same voice share it: one note at a time.',
  helpNotes: { '8xx': '. On the NES: the duty (A, B) or the noise (D)' },
  fxHint: (fx, v) => (fx === 8 ? (v < 2 ? ['Duty', 'duty xx (0-3) for this voice'] : v === 3 ? ['Noise', 'noise xx (0-15, +16 short) for this voice'] : ['(nothing)', 'does nothing on this voice']) : null),
  fileExt: 'ntk',
  fileKind: 'NES song',
  Song: NesSong,
  newSong() {
    const s = new NesSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    putInstruments(s, 0, psgStarters({ lead: 1, bass: 2, pluck: 0, noiseHi: 1, noiseMid: 5, noiseLo: 9 }));
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: {
    mp3: 'Played by the same engine with an emulation of the NES\'s APU.',
    wav: 'Played by the same engine with an emulation of the NES\'s APU. Uncompressed.',
    vgm: 'The APU\'s register writes and DPCM samples (VGM 1.61) for VGM players such as foobar2000 or VGMPlay. Loops at the song\'s loop point.',
    mid: 'The notes of each voice and instrument as MIDI tracks, for other music programs.',
  },
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: NesEngine, Driver: NesDriver, fps: RATES[o.hz] || RATES[60], hz: o.hz === 50 ? 50 : 60, system: 'NES', title: o.title, date: o.date,
    header(v) { v.setUint32(0x84, o.hz === 50 ? NES_PAL_CLOCK : NES_CLOCK, true); },
  }),
  features: { samples: true },
  sampleVoice: 4,                                 // (instrument previews with a sample drum play on E)
});
