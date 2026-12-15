// The PC's Sound Blaster (Pro 2, 16): the YMF262 OPL3 FM chip, played as
// nine two-operator voices A-I with its eight waveforms and stereo. Songs
// are .SBK files.
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { Opl3Writer, putFmStarters } from './common/fm.js';
import { fmChip, fmExport, fmHelp, fmHint } from './common/fmsystem.js';
import { OPL3, OPL3_CLOCK } from './chips/fm.js';
import { NINS } from '../mtk.js';

const VOICES = 9, BANKS = Array(9).fill(0);
const RATES = { 60: 60, 50: 50 };
export const SbSong = songClass({ magic: 'SBLTRK', kind: 'Sound Blaster song', voices: VOICES, banks: BANKS, keep: { sounds: true } });
export const SbEngine = engineClass({ voices: VOICES, banks: BANKS });

export class SbDriver {
  constructor() { this.opl = new Opl3Writer(9); this.hz = 60; this.pan = []; }
  reset() { this.opl.reset(); }
  init() { return this.opl.init(); }
  frame(vs, e) { const w = []; this.opl.frame(w, vs, e.data, this.pan); return w; }
}

export class SbPlayer extends VPlayer {
  static SIZE = SbSong.SIZE;
  static Engine = SbEngine;
  static Driver = SbDriver;
  static RATES = RATES;
  createChips(sr) { this.opl = new OPL3(sr); return [[[0x5e, 0x5f], this.opl]]; }
  route(v) { return [this.opl, v]; }
}

export const SOUNDBLASTER = makeSystem({
  id: 'soundblaster',
  name: 'Sound Blaster',
  title: 'PC Sound Blaster – YMF262 (OPL3) FM',
  chips: {
    fm: fmChip({ label: 'FM', name: 'YMF262 (OPL3)', voices: [0, 1, 2, 3, 4, 5, 6, 7, 8], bank: 0, count: NINS - 1, fm: 'opl' }),
  },
  voiceNames: 'ABCDEFGHI',
  chipOf: () => 'fm',
  rates: [{ hz: 60, fps: 60, label: '60 Hz' }, { hz: 50, fps: 50, label: '50 Hz' }],
  ratesTitle: 'How often a second the player runs (a PC game\'s timer)',
  defaultRack: [
    { ins: 13, voice: 0, note: 25 }, { ins: 14, voice: 1, note: 37 }, { ins: 15, voice: 2, note: 61 },
    { ins: 3, voice: 3, note: 25 }, { ins: 1, voice: 4, note: 49 },
  ],
  rackNote: 'Each channel plays one instrument on one of the OPL3\'s nine voices A–I. Channels on the same voice share it: one note at a time.',
  helpNotes: fmHelp,
  fxHint: fmHint(() => true),
  fileExt: 'sbk',
  fileKind: 'Sound Blaster song',
  Song: SbSong,
  newSong() {
    const s = new SbSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    s.data.fill(0, s.insOffset(1), s.insOffset(NINS));
    putFmStarters(s, 0, 'opl', putInstruments);
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: fmExport('YMF262', '; the mixer\'s panning puts voices left, right or in the middle'),
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: SbEngine, Driver: SbDriver, fps: RATES[o.hz] || 60, hz: o.hz === 50 ? 50 : 60, mixer: o.mixer, system: 'IBM PC (Sound Blaster)', title: o.title, date: o.date,
    header(v) { v.setUint32(0x5c, OPL3_CLOCK, true); },
  }),
});
