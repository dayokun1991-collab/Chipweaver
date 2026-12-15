// The AY machines: the ZX Spectrum 128, the Amstrad CPC and the Atari ST.
// The same sound chip as the MSX (the AY-3-8910; the ST's YM2149 is its
// Yamaha version) at another clock, with the same instruments, envelopes,
// sample drums and second effect column. Songs are .MTK files with the
// machine's own magic; MSX songs open in them too.
import { makeSystem } from './common/system.js';
import { songClass } from './common/voices.js';
import { makeVgm } from '../vgm.js';
import { MSX } from './msx.js';

function ayMachine({ id, name, title, magic, ext, clock, ayType, rates, ratesTitle, chipName, mixerNote }) {
  const Song = songClass({ magic, kind: `${name} song`, voices: 3, banks: [0, 0, 0], fx2: true, accept: ['MSXTRK'], keep: { samples: true, env: true } });
  const fps = Object.fromEntries(rates.map((r) => [r.hz, r.fps]));
  return makeSystem({
    id, name, title,
    chips: { psg: { label: 'PSG', name: chipName, voices: [0, 1, 2], bank: 0, count: 15, env: true, knobs: true, samples: true } },
    voiceNames: 'ABC',
    chipOf: () => 'psg',
    fx2: true,
    rates, ratesTitle,
    defaultRack: MSX.defaultRack,
    rackNote: `Each channel plays one instrument on one of the ${chipName}'s three voices (A–C). Channels on the same voice share it: one note at a time.`,
    helpNotes: {},
    fileExt: ext,
    fileKind: `${name} song`,
    demo: 'demo.mtk',                              // (the MSX's: it plays the same on these)
    blank: 'new.mtk',                              // New: the MSX's starting sounds (the same chip)
    Song,
    newSong() { const s = new Song(); s.data[0] = 6; s.data[1] = 64; s.data[2] = 1; return s; },   // (the header's defaults: speed, rows, length)
    clock, ayType,
    exports: ['mp3', 'wav', 'vgm', 'mid'],
    exportAbout: {
      mp3: `Played by the same engine with the ${chipName} at the ${name}'s clock.`,
      wav: `Played by the same engine with the ${chipName} at the ${name}'s clock. Uncompressed.`,
      vgm: `The ${chipName}'s register writes (VGM 1.61) at the ${name}'s clock, for VGM players such as foobar2000 or VGMPlay. Loops at the song's loop point.`,
      mid: 'The notes of each voice and instrument as MIDI tracks, for other music programs.',
    },
    makeVgm: (data, opts) => makeVgm(data, { ...opts, clock, ayType, fps: fps[opts.hz] || rates[0].fps, hz: opts.hz in fps ? opts.hz : rates[0].hz, system: name }),
    mixerNote,
    features: { library: true, samples: true, msxsongs: true },
  });
}

export const ZX = ayMachine({
  id: 'zx', name: 'ZX Spectrum 128', title: 'ZX Spectrum 128 / +2 / +3 – AY-3-8912',
  magic: 'ZXSTRK', ext: 'ztk', clock: 1773400, ayType: 0x01, chipName: 'AY-3-8912',
  rates: [{ hz: 50, fps: 50.021, label: '50 Hz' }], ratesTitle: 'The Spectrum 128 runs at 50 Hz',
  mixerNote: 'Volume and panning apply in the browser and to MP3/WAV exports, not to VGM files (a Spectrum is mono; ABC stereo needs an add-on). The song file is not changed.',
});
export const CPC = ayMachine({
  id: 'cpc', name: 'Amstrad CPC', title: 'Amstrad CPC 464 / 664 / 6128 – AY-3-8912',
  magic: 'CPCTRK', ext: 'ctk', clock: 1000000, ayType: 0x01, chipName: 'AY-3-8912',
  rates: [{ hz: 50, fps: 50.08, label: '50 Hz' }], ratesTitle: 'The CPC runs at 50 Hz',
  mixerNote: 'Volume and panning apply in the browser and to MP3/WAV exports, not to VGM files (the CPC\'s stereo socket puts A left, B in the middle and C right). The song file is not changed.',
});
export const ST = ayMachine({
  id: 'atarist', name: 'Atari ST', title: 'Atari ST / STE – YM2149',
  magic: 'ATSTRK', ext: 'atk', clock: 2000000, ayType: 0x10, chipName: 'YM2149',
  rates: [{ hz: 50, fps: 50.053, label: '50 Hz (PAL)' }, { hz: 60, fps: 60.0, label: '60 Hz (NTSC)' }],
  ratesTitle: 'Video frequency: 50 Hz (European ST) or 60 Hz (US ST)',
  mixerNote: 'Volume and panning apply in the browser and to MP3/WAV exports, not to VGM files (an ST is mono). The song file is not changed.',
});
