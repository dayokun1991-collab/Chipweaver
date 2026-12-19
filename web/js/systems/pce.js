// The PC Engine (TurboGrafx-16): the HuC6280's six wavetable voices, A-F.
// Every voice plays 32-step waveforms; E and F can also play noise. Songs
// are .PTK files (systems/pce/song.js); the player is systems/pce/player.js.
import { SCCINS, NINS } from '../mtk.js';
import { PceSong, newPceSong, PCE_VOICES } from './pce/song.js';
import { makePceVgm } from './pce/vgm.js';

const hex1 = (v) => v.toString(16).toUpperCase();

export const PCE = {
  id: 'pce',
  name: 'PC Engine',
  title: 'PC Engine / TurboGrafx-16 – HuC6280',
  chips: {
    huc: {
      label: 'HuC', name: 'HuC6280', voices: [0, 1, 2, 3, 4, 5], noiseVoice: 4, bank: SCCINS, count: NINS - 1,
      // wavetable instruments; step flags: tone, noise (voices E, F), fine pitch
      wave: true, waveLevels: 32, stepFlags: [1, 2, 8],
      waveTitle: 'Waveform 0-31 for this step (with N on voices E and F: the noise pitch, 0-31)',
      waveNote: 'Draw to change the waveform: every instrument that uses it changes too. The PC Engine plays it with 5-bit samples (32 levels).',
    },
  },
  voiceNames: 'ABCDEF',
  maxVoices: PCE_VOICES,
  voiceCount: () => PCE_VOICES,
  chipOf: () => 'huc',
  insChip: () => 'huc',
  insLabel: (i) => hex1(i > SCCINS ? i - SCCINS : i),
  lastColumn: () => 5,
  rates: [{ hz: 60, fps: 59.826, label: '60 Hz (NTSC)' }],
  ratesTitle: 'The PC Engine runs at 60 Hz',
  voiceTitle: () => 'PC Engine voice',
  fxHint(fx, v) {
    if (fx === 8) return ['Waveform', 'waveform xx for this voice (20 or more = the instrument\'s); with noise on E or F: the noise pitch'];
    if (fx >= 5 && fx <= 7) return ['(nothing)', 'the PC Engine has no hardware envelope'];
    return null;
  },
  helpNotes: { '8xx': '. On the PC Engine: waveform xx (or, on E and F with noise, the noise pitch)', '5xx': ' (not on the PC Engine)', '6xx': ' (not on the PC Engine)', '7xy': ' (not on the PC Engine)' },
  defaultRack: [
    { ins: SCCINS + 13, voice: 4, note: 25 }, { ins: SCCINS + 14, voice: 5, note: 49 }, { ins: SCCINS + 15, voice: 5, note: 49 },
    { ins: SCCINS + 6, voice: 3, note: 25 }, { ins: SCCINS + 2, voice: 0, note: 49 },
  ],

  fileExt: 'ptk',
  fileKind: 'PC Engine song',
  demo: 'demo.ptk',
  Song: PceSong,
  newSong: newPceSong,
  isSongFile: (b) => PceSong.isFile(b),
  songFromFile: (bytes) => PceSong.fromFile(bytes),
  songToFile: (song) => song.toFile(),
  cleanFile: (song) => song.toFile(),
  prepare(song, app) { app.scc = false; },

  exports: ['mp3', 'wav', 'vgm'],
  exportAbout: {
    mp3: 'Played by the same engine with the PC Engine\'s HuC6280 sound chip emulation.',
    wav: 'Played by the same engine with the PC Engine\'s HuC6280 sound chip emulation. Uncompressed.',
    vgm: 'The HuC6280\'s register writes (VGM 1.61) for VGM players such as foobar2000 or VGMPlay. Loops at the song\'s loop point; keeps the mixer\'s volume and panning (the chip has both).',
  },
  makeVgm: (data, opts) => makePceVgm(data, opts),
  rackNote: 'Each channel plays one instrument on one of the HuC6280\'s six voices (A–F; E and F can also play noise). Channels on the same voice share it: one note at a time.',
  savedNote: '',
  mixerNote: 'Volume and panning apply in the browser, to MP3/WAV exports and to VGM files (as each voice\'s balance, in the chip\'s 3 dB steps); the .PTK file is not changed.',
  features: { waves: true },
};
