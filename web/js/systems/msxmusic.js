// MSX-MUSIC: the MSX's PSG (voices A-C, as on every MSX) and the YM2413
// OPLL of the FM-PAC / MSX2+ (voices D-L: nine FM voices). Songs are .FMK
// files. The OPLL has 15 built-in sounds and one of your own at a time:
// FM sounds with a built-in number play it; the others share the chip's one
// sound of its own (the last one a voice played).
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments, SCCINS } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { OpllWriter, putFmStarters } from './common/fm.js';
import { psgStarters } from './common/starters.js';
import { fmChip, fmExport, fmHelp, fmHint } from './common/fmsystem.js';
import { OPLL, OPLL_CLOCK } from './chips/fm.js';
import { PSG, PSG_CLOCK } from '../psg.js';
import { NINS } from '../mtk.js';

const VOICES = 12, BANKS = [0, 0, 0, ...Array(9).fill(SCCINS)];
const RATES = { 60: 59.923, 50: 50.159 };
export const MmSong = songClass({ magic: 'FMKTRK', kind: 'MSX-MUSIC song', voices: VOICES, banks: BANKS, fx2: true, keep: { env: true } });
const Base = engineClass({ voices: VOICES, banks: BANKS, fx2: true });
export class MmEngine extends Base {
  // (the frame's envelope restart, for the driver: R13 is written only then)
  frame() { this.envOut = super.frame(); return this.envOut; }
}

export class MmDriver {
  constructor() { this.opll = new OpllWriter(); this.hz = 60; this.pan = []; this.reset(); }
  reset() { this.opll.reset(); this.ay = new Int16Array(16).fill(-1); }
  init() { return [...this.opll.init(), [0xa0, 7, 0xbf]]; }
  frame(vs, e) {
    const w = [];
    for (let r = 0; r < 13; r++) if (e.reg[r] !== this.ay[r]) { w.push([0xa0, r, e.reg[r]]); this.ay[r] = e.reg[r]; }
    if (e.envOut) w.push([0xa0, 13, e.reg[13]]);
    this.opll.frame(w, vs.slice(3), e.data);
    return w;
  }
}

export class MmPlayer extends VPlayer {
  static SIZE = MmSong.SIZE;
  static Engine = MmEngine;
  static Driver = MmDriver;
  static RATES = RATES;
  createChips(sr) {
    const psg = this.psg = new PSG(sr);
    this.opll = new OPLL(sr);
    return [[[0xa0], { write: (_c, a, d) => psg.write(a, d), render: (L, R, i, n) => psg.render(L, R, i, n) }], [[0x51], this.opll]];
  }
  route(v) { return v < 3 ? null : [this.opll, v - 3]; }
  setMix(gain, pan) { super.setMix(gain, pan); this.psg.setMix(gain.slice(0, 3), pan.slice(0, 3)); }
}

export const MSXMUSIC = makeSystem({
  id: 'msxmusic',
  name: 'MSX-MUSIC',
  title: 'MSX-MUSIC – PSG and YM2413 (OPLL) FM',
  about: 'The same PSG (voices A–C), plus the Yamaha YM2413 FM chip of the FM-PAC cartridge or an MSX2+ (voices D–L: nine FM voices, '
    + 'with 15 built-in sounds and one sound of your own at a time). Softer FM sound: organs, pianos, brass. Saved as .FMK; exported as VGM.',
  chips: {
    psg: { label: 'PSG', name: 'MSX PSG (AY-3-8910)', voices: [0, 1, 2], bank: 0, count: NINS - 1, env: true, knobs: true },
    fm: fmChip({ label: 'FM', name: 'YM2413 (OPLL)', voices: [3, 4, 5, 6, 7, 8, 9, 10, 11], bank: SCCINS, count: NINS - 1, fm: 'opll' }),
  },
  bankPrefix: 'F',
  fx2: true,
  voiceNames: 'ABCDEFGHIJKL',
  chipOf: (v) => (v >= 3 ? 'fm' : 'psg'),
  rates: [{ hz: 60, fps: RATES[60], label: '60 Hz (NTSC)' }, { hz: 50, fps: RATES[50], label: '50 Hz (PAL)' }],
  ratesTitle: 'Video frequency: 60Hz (Japan/US MSX) or 50Hz (European MSX)',
  defaultRack: [
    { ins: SCCINS + 13, voice: 3, note: 25 }, { ins: SCCINS + 14, voice: 4, note: 37 }, { ins: SCCINS + 15, voice: 5, note: 61 },
    { ins: SCCINS + 3, voice: 6, note: 25 }, { ins: SCCINS + 1, voice: 7, note: 49 },
  ],
  rackNote: 'Each channel plays one instrument on one voice: A–C the PSG, D–L the FM chip (its own instruments, F1–FF). Channels on the same voice share it: one note at a time.',
  helpNotes: fmHelp,
  fxHint: fmHint((v) => v >= 3),
  fileExt: 'fmk',
  fileKind: 'MSX-MUSIC song',
  Song: MmSong,
  newSong() {
    const s = new MmSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    s.data.fill(0, s.insOffset(1), s.insOffset(NINS));
    putInstruments(s, 0, psgStarters({ lead: 0, noiseHi: 1, noiseMid: 6, noiseLo: 15 }));
    putFmStarters(s, SCCINS, 'opll', putInstruments);
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: fmExport('AY-3-8910 and YM2413', ''),
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: MmEngine, Driver: MmDriver, fps: RATES[o.hz] || RATES[60], hz: o.hz === 50 ? 50 : 60, mixer: o.mixer, system: 'MSX-MUSIC', title: o.title, date: o.date,
    header(v) { v.setUint32(0x10, OPLL_CLOCK, true); v.setUint32(0x74, Math.round(PSG_CLOCK), true); v.setUint8(0x79, 0x01); },   // (AY flags: legacy output, the spec's default)
  }),
  mixerNote: 'Volume and panning apply in the browser and to MP3/WAV exports, not to VGM files. A real MSX is mono; the song file is not changed.',
});
