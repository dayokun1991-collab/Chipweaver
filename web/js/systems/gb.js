// The Game Boy (DMG): voices A and B are pulse waves (the step byte picks
// the duty: 0 12.5%, 1 25%, 2 50%, 3 75%), C the wave voice (its own
// instruments, which pick one of the song's 32 waveforms: 4-bit samples,
// volume off/25/50/100%) and D noise (the step byte: 0-15, 0 highest; add 16
// for the short, metallic kind). Songs are .GTK files.
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments, PSG_HZ, SCCINS, exactPer } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { psgStarters } from './common/starters.js';
import { GbApu, GB_CLOCK } from './chips/gbapu.js';
import { SCCWBASE, WAVESZ } from '../mtk.js';
import { sccDefaults } from '../sccdefaults.js';

const VOICES = 4, BANKS = [0, 0, SCCINS, 0];
const FPS = 59.7275;
export const GbSong = songClass({ magic: 'GBTRK!', kind: 'Game Boy song', voices: VOICES, banks: BANKS });
export const GbEngine = engineClass({ voices: VOICES, banks: BANKS });

// NR43 for noise 0-15 (0 highest): from the highest rate down, about
// 0.8 octave a step
const NOISE = (() => {
  const cand = [];
  for (let s = 0; s < 14; s++) for (let d = 0; d < 8; d++) cand.push({ per: (d ? d * 16 : 8) << s, v: (s << 4) | d });
  return Array.from({ length: 16 }, (_, k) => {
    const want = 8 * 2 ** (k * 12 / 15);
    return cand.reduce((a, b) => (Math.abs(Math.log(b.per / want)) < Math.abs(Math.log(a.per / want)) ? b : a)).v;
  });
})();

export class GbDriver {
  constructor() { this.hz = 60; this.pan = []; this.reset(); }
  reset() { this.r = new Int16Array(0x30).fill(-1); this.trig = [-1, -1, -1, -1]; this.wave = ''; }
  init() { return [[0xb3, 0x16, 0x80], [0xb3, 0x14, 0x77], [0xb3, 0x15, 0xff], [0xb3, 0x00, 0x00], [0xb3, 0x0a, 0x00]]; }
  frame(vs, e) {
    const w = [], r = this.r;
    const set = (a, v, force = false) => { if (force || r[a] !== v) { w.push([0xb3, a, v]); r[a] = v; return true; } return false; };
    if (r[0x16] < 0) { set(0x16, 0x80); set(0x14, 0x77); set(0x00, 0x00); }
    const sounds = (v) => !v.mute && v.vol > 0 && (v.tone || v.noise);
    // the period register of a voice (a note too low for it plays octaves up)
    const x = (v, k) => { let n = k * exactPer(v.per) / PSG_HZ; while (n > 2047) n /= 2; return Math.max(0, Math.min(2047, 2048 - Math.round(n))); };
    // pulses A, B and noise D: a new volume needs the voice started again
    for (const [c, b] of [[0, 0x01], [1, 0x06], [3, 0x10]]) {
      const v = vs[c], on = sounds(v) && (c === 3 || v.tone);
      const vol = on ? v.vol : 0;
      if (c < 2) set(b, (v.byte & 3) << 6);
      const vchg = set(b + 1, vol << 4);
      let hi;
      if (c < 2) { const f = x(v, 131072); set(b + 2, f & 255); hi = f >> 8; } else { set(b + 2, NOISE[v.byte & 15] | (v.byte & 16 ? 8 : 0)); hi = 0; }
      const start = on && (v.trig !== this.trig[c] || vchg);
      set(b + 3, hi | (start ? 0x80 : 0), start);
      this.trig[c] = v.trig;
    }
    // the wave voice C: a new waveform is written with its DAC off
    {
      const v = vs[2], on = sounds(v) && v.tone;
      const a = SCCWBASE + v.byte * WAVESZ, smp = Array.from(e.data.subarray(a, a + WAVESZ), (b) => (((b << 24) >> 24) + 128) >> 4), key = smp.join(',');
      // (its DAC off stops it: back on, it starts again)
      let start = on && (v.trig !== this.trig[2] || r[0x0a] !== 0x80);
      if (on && key !== this.wave) {
        set(0x0a, 0x00);
        for (let k = 0; k < 16; k++) set(0x20 + k, (smp[k * 2] << 4) | smp[k * 2 + 1], true);
        this.wave = key; start = true;
      }
      set(0x0a, on ? 0x80 : 0x00);
      set(0x0c, (on ? (v.vol >= 10 ? 1 : v.vol >= 5 ? 2 : 3) : 0) << 5);
      const f = x(v, 65536);
      set(0x0d, f & 255);
      set(0x0e, (f >> 8) | (start ? 0x80 : 0), start);
      this.trig[2] = v.trig;
    }
    // each voice left, right or both (the mixer's panning)
    let st = 0;
    for (let c = 0; c < 4; c++) { const p = this.pan[c] ?? 0; if (p < 0.75) st |= 0x10 << c; if (p > -0.75) st |= 1 << c; }
    set(0x15, st);
    return w;
  }
}

export class GbPlayer extends VPlayer {
  static SIZE = GbSong.SIZE;
  static Engine = GbEngine;
  static Driver = GbDriver;
  static RATES = { 60: FPS };
  createChips(sr) { this.apu = new GbApu(sr); return [[[0xb3], this.apu]]; }
  route(v) { return [this.apu, v]; }
  // (the waveforms are read from the song: a redrawn one is written again)
  setSong(data) { super.setSong(data); this.driver.wave = ''; }
}

export const GB = makeSystem({
  id: 'gb',
  name: 'Game Boy',
  title: 'Game Boy (DMG) – four voices',
  chips: {
    apu: {
      label: 'APU', name: 'Game Boy', voices: [0, 1, 3], noiseVoice: 3, bank: 0, count: 15, stepFlags: [1, 2, 8],
      byteRow: { label: 'DTY', max: 31, title: 'On A and B the duty 0-3 (12.5, 25, 50, 75%); on D the noise 0-15 (0 highest), +16 for the short kind' },
    },
    wave: {
      label: 'WAV', name: 'Game Boy wave', voices: [2], bank: SCCINS, count: 15, wave: true, waveLevels: 16, stepFlags: [1, 8],
      waveTitle: 'Waveform 0-31 for this step',
      waveNote: 'Draw to change the waveform: every wave instrument that uses it changes too. The Game Boy plays it with 4-bit samples (16 levels) at four volumes: off, 25, 50 and 100%.',
    },
  },
  bankPrefix: 'W',
  voiceNames: 'ABCD',
  chipOf: (v) => (v === 2 ? 'wave' : 'apu'),
  rates: [{ hz: 60, fps: FPS, label: '59.7 Hz' }],
  ratesTitle: 'The Game Boy runs at 59.7 Hz',
  defaultRack: [
    { ins: 6, voice: 1, note: 25 }, { ins: 7, voice: 3, note: 49 }, { ins: 8, voice: 3, note: 49 },
    { ins: SCCINS + 6, voice: 2, note: 25 }, { ins: 1, voice: 0, note: 49 },
  ],
  rackNote: 'Each channel plays one instrument on one of the Game Boy\'s voices: A and B pulse, C wave (its own instruments), D noise. Channels on the same voice share it: one note at a time.',
  helpNotes: { '8xx': '. On the Game Boy: the duty (A, B), the waveform (C) or the noise (D)' },
  fxHint: (fx, v) => (fx === 8 ? (v < 2 ? ['Duty', 'duty xx (0-3) for this voice'] : v === 2 ? ['Waveform', 'waveform xx (20 or more = the instrument\'s)'] : ['Noise', 'noise xx (0-15, +16 short) for this voice']) : null),
  fileExt: 'gtk',
  fileKind: 'Game Boy song',
  Song: GbSong,
  newSong() {
    const s = new GbSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    sccDefaults(s);                                  // wave instruments and waveforms
    putInstruments(s, 0, psgStarters({ lead: 2, bass: 1, pluck: 1, noiseHi: 0, noiseMid: 4, noiseLo: 8 }));
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: {
    mp3: 'Played by the same engine with an emulation of the Game Boy\'s sound.',
    wav: 'Played by the same engine with an emulation of the Game Boy\'s sound. Uncompressed.',
    vgm: 'The Game Boy\'s sound register writes (VGM 1.61) for VGM players such as foobar2000 or VGMPlay; the mixer\'s panning puts voices left, right or in the middle. Loops at the song\'s loop point.',
    mid: 'The notes of each voice and instrument as MIDI tracks, for other music programs.',
  },
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: GbEngine, Driver: GbDriver, fps: FPS, hz: 60, mixer: o.mixer, system: 'Game Boy', title: o.title, date: o.date,
    header(v) { v.setUint32(0x80, GB_CLOCK, true); },
  }),
  features: { waves: true },
});
