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
//   chipOf(voice), insChip(ins, song) the chip a voice belongs to, the chip an instrument is for
//   bankLabel                        { bank: label } for a bank several chips share (else the first chip's)
//   sampleInfo                       what the instrument editor says about a sample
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
//   songs                            its example songs: [[file, title, about]] (set below)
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
import { NEOGEO } from './neogeo.js';

export const SYSTEMS = [MSX, MSXMUSIC, PCE, NES, GB, SMS, GENESIS, NEOGEO, SOUNDBLASTER, ZX, CPC, ST];
// each system's example songs (web/songs; made by tools/make_songs.mjs):
// [file, title, what it shows]
const EXAMPLES = {
  msx: [['msx_scc_cavern.mtk', 'SCC Cavern', 'Konami SCC waveforms, a buzz bass from the hardware envelope, sample drums'],
    ['msx_buzz_parade.mtk', 'Buzz Parade', 'The PSG alone: envelope bass changing shape, arpeggio chords, vibrato, portamento']],
  msxmusic: [['mm_velvet_lounge.fmk', 'Velvet Lounge', 'The YM2413\'s built-in piano, wood bass, vibraphone and flute, with a swing groove'],
    ['mm_turbo_circuit.fmk', 'Turbo Circuit', 'One FM sound of your own as the lead, with the built-in synth bass, guitar and trumpet']],
  pce: [['pce_hyper_nebula.ptk', 'Hyper Nebula', 'A lead that changes waveform as it plays, drawn waveforms, noise drums, an echo voice'],
    ['pce_paper_lanterns.ptk', 'Paper Lanterns', 'A koto-like pluck through three waveforms, a vibrato pad, taiko and wind noise']],
  nes: [['nes_fortress_dash.ntk', 'Fortress Dash', 'Pulse leads with a moving duty cycle, triangle bass, metallic noise, DPCM drums'],
    ['nes_meadow_hop.ntk', 'Meadow Hop', 'A 12.5% duty lead, 0xy arpeggios, a walking triangle bass, DPCM cowbell']],
  gb: [['gb_link_cable_funk.gtk', 'Link Cable Funk', 'The wave voice as a slap bass, a bending 25% lead, short-mode noise hats'],
    ['gb_rainy_route.gtk', 'Rainy Route', 'A soft drawn-wave pad, a melody with an echo, noise rain']],
  sms: [['sms_sky_arena.stk', 'Sky Arena', 'A bass from voice D\'s periodic noise following its note, tone-sweep kicks'],
    ['sms_coastline.stk', 'Coastline', 'Three square voices in harmony, white and periodic noise drums, volume slides']],
  genesis: [['md_neon_highway.mdk', 'Neon Highway', 'Four-operator FM slap bass, brass and e-piano, DAC sample drums, PSG arpeggios'],
    ['md_iron_citadel.mdk', 'Iron Citadel', 'A full-feedback FM guitar in power chords, an orchestra hit, DAC kick and crash']],
  neogeo: [['neo_steel_tempest.ngk', 'Steel Tempest', 'Six ADPCM-A drum voices at once, an ADPCM-B orchestra hit pitched to the chords, FM slap bass and brass, SSG arpeggios'],
    ['neo_moonlit_dojo.ngk', 'Moonlit Dojo', 'A choir sample on the ADPCM-B voice playing the melody (vibrato, slides), taiko and a shout, FM koto, an SSG envelope pad']],
  soundblaster: [['sb_dungeon_crawl.sbk', 'Dungeon Crawl', 'The OPL3\'s waveforms: a square lead, log-saw bass, half-sine organ, a harp'],
    ['sb_midnight_office.sbk', 'Midnight Office', 'A swung lounge piece: e-piano, an additive vibraphone, a sax, walking bass']],
  zx: [['zx_speccy_sprint.ztk', 'Speccy Sprint', 'Fast one-voice chord arpeggios, an envelope buzz bass with drums in its gaps'],
    ['zx_lighthouse.ztk', 'Lighthouse', 'The hardware envelope as a triangle pad, a slow-vibrato lead, sea noise']],
  cpc: [['cpc_arcade_sunset.ctk', 'Arcade Sunset', 'The second effect column (vibrato with a slide), envelope shapes per bar, sample drums'],
    ['cpc_gold_rush.ctk', 'Gold Rush', 'Portamento and slides, a chained instrument (attack, then sustain), a swing groove']],
  atarist: [['st_demoscene_rise.atk', 'Demoscene Rise', 'YM digidrums, a buzz bass changing envelope shape on every beat, fast arpeggios'],
    ['st_chrome_scroller.atk', 'Chrome Scroller', 'A sync-buzzer lead from the envelope following the note, sample hats and crash']],
};
for (const s of SYSTEMS) s.songs = EXAMPLES[s.id] || [];
export const DEFAULT_SYSTEM = MSX;
// the system of a song file (by its contents, else its extension), or null
export const systemOfFile = (bytes, name = '') => SYSTEMS.find((s) => s.isSongFile(bytes))
  || SYSTEMS.find((s) => name.toLowerCase().endsWith(`.${s.fileExt}`)) || null;
export const SONG_EXTS = SYSTEMS.map((s) => s.fileExt);
export const systemById = (id) => (typeof id === 'string' && SYSTEMS.find((s) => s.id === id.toLowerCase())) || null;
