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
//   rates                            [{ hz, label }]: frame rates the player runs at
//   defaultRack                      the channel rack of an empty song: [{ ins, voice, note }]
//   fileExt, fileKind, demo, blank?  its song files, the song a first start opens, and the one New opens
//                                    (in web/songs; no blank: newSong())
//   Song, newSong(), songFromFile(bytes), songToFile(song, app), prepare(song, app, opts)
//   exports, exportAbout             the Export dialog's formats
//   savedNote                        said after a save
//   features                         its own tools: { sfx, library, samples, waves }
// Its songs have the API of mtk.js's Song (patterns of cells, orders,
// instruments); its player is listed in systems/audio.js under the same id.
import { MSX } from './msx.js';

export const SYSTEMS = [MSX];
export const DEFAULT_SYSTEM = MSX;
export const systemById = (id) => SYSTEMS.find((s) => s.id === id) || null;
