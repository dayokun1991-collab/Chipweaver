// The MSX: the AY-3-8910 PSG (voices A-C) and, as an option, the Konami SCC
// (voices D-H). Songs are .MTK files, the same as the MSX tracker cartridge
// and the Z80 replayer use.
import { Song, SCCINS, NINS, NVOICES } from '../mtk.js';
import { sccDefaults, sccIsDefault } from '../sccdefaults.js';
import { makeVgm } from '../vgm.js';

const hex1 = (v) => v.toString(16).toUpperCase();

export const MSX = {
  id: 'msx',
  name: 'MSX',
  title: 'MSX – AY-3-8910 PSG and Konami SCC',
  // (shown on hover in the system picker: how it differs from MSX-MUSIC)
  about: 'The MSX\'s own PSG (voices A–C: square waves, noise and a hardware envelope), plus a Konami SCC cartridge (voices D–H: waveforms you draw). '
    + 'The Konami game sound (Nemesis 2, Space Manbow). Saved as .MTK: plays on a real MSX with the MSXTRACK cartridge and replayer.',
  // the sound chips: their voices, and the instruments they play
  // (instrument ids: a chip's bank starts after `bank`, `count` of them)
  chips: {
    psg: { label: 'PSG', name: 'MSX PSG (AY-3-8910)', voices: [0, 1, 2], bank: 0, count: NINS - 1, env: true, knobs: true, samples: true },
    scc: {
      label: 'SCC', name: 'Konami SCC', voices: [3, 4, 5, 6, 7], bank: SCCINS, count: NINS - 1, optional: true,
      // wavetable instruments (a waveform per step); step flags: tone, fine pitch
      wave: true, stepFlags: [1, 8], waveTitle: 'SCC waveform 0-31 for this step',
      waveNote: 'Draw to change the waveform: every SCC instrument that uses it changes too. Voice H plays voice G\'s waveform (one chip limit).',
    },
  },
  voiceNames: 'ABCDEFGH',
  maxVoices: NVOICES,
  // the optional chip shown (the SCC): app.scc
  voiceCount: (app) => (app.scc ? NVOICES : 3),
  chipOf: (v) => (v >= 3 ? 'scc' : 'psg'),
  insChip: (i) => (i > SCCINS ? 'scc' : 'psg'),
  insLabel: (i) => (i > SCCINS ? `S${hex1(i - SCCINS)}` : hex1(i)),
  // the tracker's columns of a voice: note, instrument, volume, effect (3),
  // and on the PSG a second effect (3)
  lastColumn: (v) => (v >= 3 ? 5 : 8),
  // the tooltip of a voice list in the channel rack, by chip
  voiceTitle: (chip) => (chip === 'scc' ? 'SCC voice' : 'MSX voice'),
  // an effect that means something else on a voice: [name, description]
  fxHint(fx, v) {
    if (fx >= 5 && fx <= 7 && v >= 3) return ['(nothing)', 'does nothing on this voice: the SCC has no hardware envelope'];
    if (fx !== 8 || v < 3) return null;      // on the SCC voices the noise number is the waveform number
    return v === 7 ? ['Waveform', 'does nothing on voice H: the SCC chip gives H the same waveform as G (set it on G)']
      : ['Waveform', 'waveform xx (20 or more = the instrument\'s)'];
  },
  rackNote: 'Each channel plays one instrument on one of the MSX voices (A–C, and the SCC voices D–H when the SCC is on). Channels on the same voice share it: one note at a time.',
  // more about an effect in the help (by its code)
  helpNotes: { '8xx': '. On the SCC voices D–G: waveform xx (H always uses G\'s waveform)', '5xx': ' (on the PSG voices A–C)', '6xx': ' (on the PSG voices A–C)', '7xy': ' (on the PSG voices A–C)' },
  // the rack of an empty song: instruments to start with, on a voice and note
  defaultRack: [
    { ins: 6, voice: 2, note: 25 }, { ins: 7, voice: 2, note: 37 }, { ins: 8, voice: 2, note: 61 },
    { ins: 3, voice: 1, note: 25 }, { ins: 2, voice: 0, note: 49 },
  ],
  // frame rates: the MSX's video, NTSC or PAL
  rates: [{ hz: 60, fps: 59.923, label: '60 Hz (NTSC)' }, { hz: 50, fps: 50.159, label: '50 Hz (PAL)' }],
  ratesTitle: 'Video frequency: 60Hz (Japan/US MSX) or 50Hz (European MSX)',

  // songs
  fileExt: 'mtk',
  fileKind: 'MSXTRACK song',
  demo: 'demo.mtk',
  blank: 'new.mtk',                          // New: an empty song with the starting sounds
  Song,
  newSong: () => new Song(),
  // a song file of this system? (its first bytes: "MSXTRK")
  isSongFile: (b) => b.length >= 6 && String.fromCharCode(...b.subarray(0, 6)) === 'MSXTRK',
  // the song from a file, or an error
  songFromFile: (bytes) => Song.fromMTK(bytes),
  // the file of a song: the SCC's starting sounds are left out while it is off
  songToFile: (song, app) => song.toMTK({ sounds: app.scc || !sccIsDefault(song) }),
  // the file as a song opened from it is (for "Don't Save")
  cleanFile: (song) => song.toMTK({ sounds: true }),
  // a song shown: the optional chip on when the song uses it
  prepare(song, app, opts = {}) {
    app.scc = song.usesScc() || ('scc' in opts ? !!opts.scc : song.hasSccSounds());
    if (app.scc) sccDefaults(song);            // (does nothing when it has SCC sounds)
  },

  // the export formats (the Export dialog's choices), and what each one is
  exports: ['mp3', 'wav', 'rom', 'vgm', 'mid'],
  exportAbout: {
    mp3: 'Played by the same engine and sound chip emulation as on a real MSX.',
    wav: 'Played by the same engine and sound chip emulation as on a real MSX. Uncompressed.',
    rom: 'A cartridge image (up to 32KB) that plays the song on any MSX, or in an emulator such as openMSX or WebMSX. SPACE stops and starts it.',
    mid: 'The notes of each voice and instrument as MIDI tracks, for other music programs (the MSX sounds themselves stay behind).',
    vgm: 'The sound chip\'s register writes (VGM 1.61: the AY-3-8910, and the K051649 SCC when the song uses voices D–H) for VGM players such as foobar2000 or VGMPlay. Loops at the song\'s loop point; uses the 50/60 Hz setting.',
  },
  makeVgm: (data, opts) => makeVgm(data, opts),
  savedNote: 'it also loads on a real MSX',
  mixerNote: 'Volume and panning apply in the browser and to MP3/WAV exports, not to VGM files. A real MSX is mono; the .MTK file is not changed.',
  // the MSX's own windows and tools
  // (each is shown only for a system that has it: data-feature in index.html)
  features: { sfx: true, library: true, samples: true, waves: true, scc: true, msxsongs: true },
};
