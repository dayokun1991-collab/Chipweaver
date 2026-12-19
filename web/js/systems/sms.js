// The Sega Master System and Game Gear: the SN76489, three square-wave
// voices (A-C) and a noise voice (D). Songs are .STK files.
import { makeSystem } from './common/system.js';
import { songClass, engineClass, putInstruments } from './common/voices.js';
import { VPlayer, makeDriverVgm } from './common/driver.js';
import { psgStarters, psgRack } from './common/starters.js';
import { SN76489, SnWriter } from './chips/sn76489.js';

const VOICES = 4, BANKS = [0, 0, 0, 0];
const NTSC = 3579545, PAL = 3546893;
const RATES = { 60: 59.922743, 50: 49.701459 };
export const SmsSong = songClass({ magic: 'SMSTRK', kind: 'Master System song', voices: VOICES, banks: BANKS });
export const SmsEngine = engineClass({ voices: VOICES, banks: BANKS });

export class SmsDriver {
  constructor() { this.sn = new SnWriter(0x50); this.hz = 60; this.pan = []; }
  reset() { this.sn.reset(); }
  init() { return [[0x50, 0x9f], [0x50, 0xbf], [0x50, 0xdf], [0x50, 0xff]]; }   // all silent
  frame(v) { return this.sn.frame([], v.slice(0, 3), v[3], this.hz === 50 ? PAL / NTSC : 1, this.pan); }
}

export class SmsPlayer extends VPlayer {
  static SIZE = SmsSong.SIZE;
  static Engine = SmsEngine;
  static Driver = SmsDriver;
  static RATES = RATES;
  createChips(sr) { this.sn = new SN76489(sr, this.hz === 50 ? PAL : NTSC); return [[[0x50, 0x4f], this.sn]]; }
  setHz(hz) { super.setHz(hz); if (this.sn) this.sn.ticks = (this.hz === 50 ? PAL : NTSC) / 16 / this.sampleRate; }
  route(v) { return [this.sn, v]; }
}

export const SMS = makeSystem({
  id: 'sms',
  name: 'Master System',
  title: 'Sega Master System / Game Gear – SN76489',
  chips: {
    psg: {
      label: 'PSG', name: 'SN76489', voices: [0, 1, 2, 3], noiseVoice: 3, bank: 0, count: 15, stepFlags: [1, 2, 8],
      byteRow: { label: 'NOI', max: 7, title: 'Voice D\'s noise 0-7: 0-2 high, middle, low; 3 at voice C\'s pitch; add 4 for white noise (else periodic)' },
    },
  },
  voiceNames: 'ABCD',
  chipOf: () => 'psg',
  rates: [{ hz: 60, fps: RATES[60], label: '60 Hz (NTSC)' }, { hz: 50, fps: RATES[50], label: '50 Hz (PAL)' }],
  ratesTitle: 'Video frequency: 60 Hz (Japan/US) or 50 Hz (Europe)',
  defaultRack: psgRack(2, 3, 1, 0),
  rackNote: 'Each channel plays one instrument on one of the SN76489\'s voices: A–C square waves, D noise. Channels on the same voice share it: one note at a time.',
  helpNotes: { '8xx': '. On voice D: the noise kind xx (0-7)' },
  fxHint: (fx, v) => (fx === 8 ? ['Noise', v === 3 ? 'noise kind xx (0-7) for this voice' : 'does nothing: only voice D plays noise'] : null),
  fileExt: 'stk',
  fileKind: 'Master System song',
  Song: SmsSong,
  newSong() {
    const s = new SmsSong();
    s.data[0] = 6; s.data[1] = 64; s.data[2] = 1;
    putInstruments(s, 0, psgStarters({ lead: 0, noiseHi: 4, noiseMid: 5, noiseLo: 6 }));
    return s;
  },
  exports: ['mp3', 'wav', 'vgm', 'mid'],
  exportAbout: {
    mp3: 'Played by the same engine with an SN76489 emulation.',
    wav: 'Played by the same engine with an SN76489 emulation. Uncompressed.',
    vgm: 'The SN76489\'s writes (VGM 1.61) for VGM players such as foobar2000 or VGMPlay; voices the mixer pans hard to one side use the Game Gear\'s stereo. Loops at the song\'s loop point.',
    mid: 'The notes of each voice and instrument as MIDI tracks, for other music programs.',
  },
  makeVgm: (data, o) => makeDriverVgm(data, {
    Engine: SmsEngine, Driver: SmsDriver, fps: RATES[o.hz] || RATES[60], hz: o.hz === 50 ? 50 : 60, mixer: o.mixer, system: 'Sega Master System', title: o.title, date: o.date,
    header(v) { v.setUint32(0x0c, o.hz === 50 ? PAL : NTSC, true); v.setUint16(0x28, 0x0009, true); v.setUint8(0x2a, 16); },
  }),
});
