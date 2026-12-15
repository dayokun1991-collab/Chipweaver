// The systems the Studio makes music for. Each one describes its sound chips
// and voices, its song files, its player (systems/audio.js) and its exports;
// the windows (tracker, channel rack, piano roll, mixer, playlist) ask the
// system rather than assume the MSX.
//
// A system has (see systems/msx.js, the first one):
//   id, name, title                  'msx', 'MSX', a longer name for menus
//   chips                            { id: { label, name, voices: [v…], bank, count, optional? } }
//   voiceNames, maxVoices            a letter per voice; the most voices it has
//   voiceCount(app)                  the voices shown now (an optional chip may be off)
//   chipOf(voice), insChip(ins)      the chip a voice belongs to, the chip an instrument is for
//   insLabel(ins)                    an instrument's short name (1-F, S1-SF…)
//   lastColumn(voice)                the tracker's last column for that voice
//   rates                            [{ hz, fps, label }]: frame rates the player runs at (fps: exact)
//   defaultRack                      the channel rack of an empty song: [{ ins, voice, note }]
//   fileExt, fileKind, demo, blank?  its song files, the song a first start opens, and the one New opens
//                                    (in web/songs; no blank: newSong())
//   Song, newSong(), songFromFile(bytes), songToFile(song, app), prepare(song, app, opts)
//   cleanFile(song)                  the file of a song as opened (for "Don't Save")
//   makeVgm(data, opts)              the VGM export, when exports has 'vgm'
//   chips[].wave, stepFlags, waveTitle, waveNote   a wavetable chip's instrument editor
//   fxHint(fx, voice), helpNotes     effects that mean something else on this system
//   isSongFile(bytes)                its song file? (Open picks the system by it)
//   voiceTitle(chip), ratesTitle     tooltips (channel rack voice lists, the frame rate list)
//   exports, exportAbout             the Export dialog's formats
//   savedNote                        said after a save
//   features                         its own tools (data-feature in index.html hides the others)
// Its songs have the API of mtk.js's Song (patterns of cells, orders,
// instruments); its player is listed in systems/audio.js under the same id.
import { MSX } from './msx.js';
import { PCE } from './pce.js';
import { ZX, CPC, ST } from './ay.js';
import { SMS } from './sms.js';
import { NES } from './nes.js';
import { GB } from './gb.js';
import { MSXMUSIC } from './msxmusic.js';
import { SOUNDBLASTER } from './soundblaster.js';
import { GENESIS } from './genesis.js';

export const SYSTEMS = [MSX, MSXMUSIC, PCE, NES, GB, SMS, GENESIS, SOUNDBLASTER, ZX, CPC, ST];
export const DEFAULT_SYSTEM = MSX;
// the system of a song file (by its contents, else its extension), or null
export const systemOfFile = (bytes, name = '') => SYSTEMS.find((s) => s.isSongFile(bytes))
  || SYSTEMS.find((s) => name.toLowerCase().endsWith(`.${s.fileExt}`)) || null;
export const SONG_EXTS = SYSTEMS.map((s) => s.fileExt);
export const systemById = (id) => (typeof id === 'string' && SYSTEMS.find((s) => s.id === id.toLowerCase())) || null;
