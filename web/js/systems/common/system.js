// A system descriptor (see systems/index.js) for the systems built on
// systems/common: the parts every one of them has the same way.
import { SCCINS } from '../../mtk.js';

const hex1 = (v) => v.toString(16).toUpperCase();

// o: id, name, title, chips, voiceNames, chipOf(v), Song, rates, ratesTitle,
// fileExt, fileKind, newSong, exports, exportAbout, makeVgm, rackNote, …
export function makeSystem(o) {
  const n = o.voiceNames.length;
  const twoBanks = Object.values(o.chips).some((c) => c.bank === SCCINS) && Object.values(o.chips).some((c) => c.bank === 0);
  const sys = {
    maxVoices: n,
    voiceCount: () => n,
    // an instrument's chip: the chip of its bank (a bank's chips share its instruments)
    insChip: (i) => Object.keys(o.chips).find((k) => o.chips[k].bank === (i > SCCINS ? SCCINS : 0)),
    insLabel: (i) => (twoBanks && i > SCCINS ? `${o.bankPrefix || 'S'}${hex1(i - SCCINS)}` : hex1(i > SCCINS ? i - SCCINS : i)),
    lastColumn: (v) => (o.fx2 && v < 3 ? 8 : 5),
    voiceTitle: (chip) => `${o.chips[chip].name} voice`,
    fxHint: () => null,
    helpNotes: {},
    demo: `demo.${o.fileExt}`,
    songToFile: (song) => song.toFile(),
    cleanFile: (song) => song.toFile(),
    songFromFile: (bytes) => o.Song.fromFile(bytes),
    isSongFile: (b) => o.Song.isFile(b),
    prepare(song, app) { app.scc = false; },
    savedNote: '',
    mixerNote: 'Volume and panning apply in the browser and to MP3/WAV exports. VGM files keep the chip\'s own volume and only the panning the chip can do. The song file is not changed.',
    features: {},
    ...o,
  };
  // 5xx-7xy set the AY's hardware envelope: on a chip without one they do nothing
  const env = Object.values(o.chips).filter((c) => c.env), own = sys.fxHint;
  sys.fxHint = (fx, v) => own(fx, v) ?? (fx >= 5 && fx <= 7 && !o.chips[o.chipOf(v)]?.env
    ? ['(nothing)', `does nothing on this voice: the ${o.chips[o.chipOf(v)].label} has no hardware envelope`] : null);
  const note = !env.length ? ` (not on the ${o.name}: no hardware envelope)`
    : env.length < Object.keys(o.chips).length ? ` (only on the ${env.map((c) => c.label).join(' and ')} voices)` : '';
  if (note) sys.helpNotes = { '5xx': note, '6xx': note, '7xy': note, ...sys.helpNotes };
  return sys;
}
