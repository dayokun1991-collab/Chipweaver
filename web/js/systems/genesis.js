// The Sega Mega Drive / Genesis: the YM2612 (OPN2: six four-operator FM
// voices A-F, stereo) and the SN76489 (G-I square waves, J noise). Voice F
// plays sample drums through the YM2612's DAC (an FM instrument with a
// sample). Songs are .MDK files.
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments, SCCINS } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { Opn2Writer, putFmStarters, panBits } from './common/fm.js';
import { fmChip, fmExport, fmHelp } from './common/fmsystem.js';
import { psgStarters } from './common/starters.js';
import { OPN2, OPN2_CLOCK } from './chips/fm.js';
import { SN76489, SnWriter } from './chips/sn76489.js';
import { NINS, SMPBASE, SMPDATA, SMPMAX } from '../mtk.js';
import { levelToAudio, SMP_RATE } from '../samples.js';

const VOICES = 10, BANKS = [...Array(6).fill(SCCINS), 0, 0, 0, 0], DAC = 5;
const NTSC = 3579545, PAL = 3546893, FM_PAL = 7600489;
const RATES = { 60: 59.922743, 50: 49.701459 };
export const MdSong = songClass({ magic: 'MDTRK!', kind: 'Mega Drive song', voices: VOICES, banks: BANKS, keep: { samples: true } });
export const MdEngine = engineClass({ voices: VOICES, banks: BANKS, sampleVoices: [DAC] });

export class MdDriver {
  constructor() {
    this.opn = new Opn2Writer(); this.sn = new SnWriter(0x50); this.hz = 60; this.pan = [];
    this.smp = 0; this.pos = 0; this.len = 0; this.smpTrig = -1; this.smpNote = false;
    this.reset();
  }
  // (a sample that plays goes on: only what the chips hold is forgotten)
  reset() { this.opn.reset(); this.sn.reset(); }
  init() { return [...this.opn.init(), [0x50, 0x9f], [0x50, 0xbf], [0x50, 0xdf], [0x50, 0xff]]; }
  frame(vs, e) {
    const w = [], d = e.data, v = vs[DAC], opn = this.opn;
    opn.clock = this.hz === 50 ? FM_PAL : OPN2_CLOCK;
    // a note on F: with a sample drum, the sample through the DAC (at its own
    // rate, until it ends: the note plays nothing else); without one, FM
    if (v.smpTrig !== this.smpTrig) {
      this.smpTrig = v.smpTrig;
      this.smpNote = !!v.smp;
      this.smp = v.smp; this.pos = 0;
      this.len = v.smp ? d[SMPBASE + v.smp * 2] | (d[SMPBASE + v.smp * 2 + 1] << 8) : 0;
    }
    if (!v.active) this.smpNote = false;
    const playing = !!this.smp && this.pos < this.len && v.active && !v.mute;
    if (playing) {
      const pb = panBits(this.pan[DAC]);
      opn.put(w, 0x53, 0xb6, (pb & 1 ? 0x80 : 0) | (pb & 2 ? 0x40 : 0));
    }
    opn.put(w, 0x52, 0x2b, playing ? 0x80 : 0);
    if (playing) {
      const fps = RATES[this.hz] || RATES[60], n = Math.min(this.len - this.pos, Math.round(SMP_RATE / fps)), g = v.vol > 0 ? 10 ** (-(15 - Math.min(15, v.vol)) * 3 / 20) : 0;   // (3 dB a volume step, as the FM voices)
      const base = SMPDATA + this.smp * (SMPMAX / 2);
      for (let i = 0; i < n; i++, this.pos++) {
        const l = (d[base + (this.pos >> 1)] >> (this.pos & 1 ? 0 : 4)) & 15;
        w.push([0x52, 0x2a, Math.max(0, Math.min(255, 128 + Math.round(levelToAudio(l) * 127 * g))), i / SMP_RATE]);
      }
    }
    opn.frame(w, vs.slice(0, 6), d, this.pan, this.smpNote ? DAC : -1);
    w.push(...this.sn.frame([], vs.slice(6, 9), vs[9], this.hz === 50 ? PAL / NTSC : 1, []));
    return w;
  }
}

export class MdPlayer extends VPlayer {
  static SIZE = MdSong.SIZE;
  static Engine = MdEngine;
  static Driver = MdDriver;
  static RATES = RATES;
  createChips(sr) {
    this.opn = new OPN2(sr, this.hz === 50 ? FM_PAL : OPN2_CLOCK);
    this.sn = new SN76489(sr, this.hz === 50 ? PAL : NTSC);
    return [[[0x52, 0x53], this.opn], [[0x50], this.sn]];
  }
  setHz(hz) {
    super.setHz(hz);
    if (this.sn) this.sn.ticks = (this.hz === 50 ? PAL : NTSC) / 16 / this.sampleRate;
    if (this.opn) { this.opn.base = (this.hz === 50 ? FM_PAL : OPN2_CLOCK) / 144; this.fresh = true; }
  }
  route(v) { return v < 6 ? [this.opn, v] : [this.sn, v - 6]; }
}

export const GENESIS = makeSystem({
  id: 'genesis',
  name: 'Mega Drive',
  title: 'Sega Mega Drive / Genesis – YM2612 FM and SN76489',
  chips: {
    fm: fmChip({ label: 'FM', name: 'YM2612 (OPN2)', voices: [0, 1, 2, 3, 4, 5], bank: SCCINS, count: NINS - 1, fm: 'opn', samples: true }),
    psg: {
      label: 'PSG', name: 'SN76489', voices: [6, 7, 8, 9], noiseVoice: 9, bank: 0, count: NINS - 1, stepFlags: [1, 2, 8],
      byteRow: { label: 'NOI', max: 7, title: 'Voice J\'s noise 0-7: 0-2 high, middle, low; 3 at voice I\'s pitch; add 4 for white noise (else periodic)' },
    },
  },
  bankPrefix: 'F',
  voiceNames: 'ABCDEFGHIJ',
  chipOf: (v) => (v < 6 ? 'fm' : 'psg'),
  rates: [{ hz: 60, fps: RATES[60], label: '60 Hz (NTSC)' }, { hz: 50, fps: RATES[50], label: '50 Hz (PAL)' }],
  ratesTitle: 'Video frequency: 60 Hz (Japan/US) or 50 Hz (Europe)',
  defaultRack: [
    { ins: SCCINS + 13, voice: 0, note: 25 }, { ins: 7, voice: 9, note: 49 }, { ins: 8, voice: 9, note: 49 },
    { ins: SCCINS + 3, voice: 1, note: 25 }, { ins: SCCINS + 1, voice: 2, note: 49 },
  ],
  rackNote: 'Each channel plays one instrument on one voice: A–F the YM2612 (FM instruments F1–FF; F also plays sample drums), G–I the SN76489\'s square waves, J its noise. Channels on the same voice share it: one note at a time.',
  helpNotes: { '8xx': '. On an FM voice: FM sound xx (0-31); on voice J: the noise kind (0-7)' },
  fxHint: (fx, v) => (fx !== 8 ? null : v < 6 ? ['FM sound', 'FM sound xx (0-31) for this voice'] : v === 9 ? ['Noise', 'noise kind xx (0-7) for this voice'] : ['Noise', 'does nothing: only voice J plays noise']),
  fileExt: 'mdk',
  fileKind: 'Mega Drive song',
  Song: MdSong,
  newSong() {
    const s = new MdSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    putInstruments(s, 0, psgStarters({ lead: 0, noiseHi: 4, noiseMid: 5, noiseLo: 6 }));
    putFmStarters(s, SCCINS, 'opn', putInstruments);
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: fmExport('YM2612 and SN76489', '; the mixer\'s panning puts FM voices left, right or in the middle'),
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: MdEngine, Driver: MdDriver, fps: RATES[o.hz] || RATES[60], hz: o.hz === 50 ? 50 : 60, mixer: o.mixer, system: 'Sega Mega Drive / Genesis', title: o.title, date: o.date,
    header(v) {
      v.setUint32(0x0c, o.hz === 50 ? PAL : NTSC, true); v.setUint16(0x28, 0x0009, true); v.setUint8(0x2a, 16);
      v.setUint32(0x2c, o.hz === 50 ? FM_PAL : OPN2_CLOCK, true);
    },
  }),
  features: { samples: true },
  sampleVoice: DAC,                               // (instrument previews with a sample drum play on F)
});
