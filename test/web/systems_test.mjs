// Every system the Studio has (web/js/systems): it describes what the windows
// need, its songs go through a file and back, and its player plays them as the
// audio worklet and the exporter drive it. The MSX player also sounds exactly
// as the engine and sound chips it is made of.
import { readFileSync } from 'node:fs';
import { SYSTEMS, DEFAULT_SYSTEM, systemById, systemOfFile } from '../../web/js/systems/index.js';
import { PLAYERS, createPlayer } from '../../web/js/systems/audio.js';
import { Synth } from '../../web/js/synth.js';

let fails = 0;
const check = (ok, what) => { if (!ok) { fails++; console.log(`FAIL ${what}`); } };
const SR = 44100;

check(SYSTEMS.includes(DEFAULT_SYSTEM) && DEFAULT_SYSTEM.id === 'msx', 'the MSX is the default system');
check(new Set(SYSTEMS.map((s) => s.id)).size === SYSTEMS.length, 'system ids differ');

for (const sys of SYSTEMS) {
  const t = (what) => `${sys.id}: ${what}`;
  check(systemById(sys.id) === sys, t('found by its id'));
  for (const k of ['id', 'name', 'title', 'voiceNames', 'fileExt', 'fileKind', 'demo']) check(typeof sys[k] === 'string' && sys[k], t(`has ${k}`));
  for (const k of ['voiceCount', 'chipOf', 'insChip', 'insLabel', 'lastColumn', 'newSong', 'isSongFile', 'songFromFile', 'songToFile', 'prepare']) check(typeof sys[k] === 'function', t(`has ${k}()`));
  check(sys.voiceNames.length >= sys.maxVoices, t('a name for every voice'));
  check(Array.isArray(sys.rates) && sys.rates.length && sys.rates.every((r) => r.hz > 0 && r.label), t('frame rates'));
  check(Array.isArray(sys.exports) && sys.exports.every((f) => sys.exportAbout[f]), t('every export is described'));
  check(sys.exports.includes('wav'), t('exports WAV (every player renders sound)'));
  // the tracker: one hex digit per instrument, and a cell with one or two effect columns
  for (let v = 0; v < sys.maxVoices; v++) check([5, 8].includes(sys.lastColumn(v)), t(`voice ${v}: 1 or 2 effect columns`));
  // its tools: each one the page can hide
  const html = readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
  for (const f of Object.keys(sys.features || {})) check(html.includes(`data-feature="${f}"`), t(`feature ${f} is in the page`));
  // the chips: their voices cover every voice once, their instruments come back to them
  const seen = [];
  for (const [id, chip] of Object.entries(sys.chips)) {
    check(chip.label && chip.name && chip.voices.length && chip.count > 0 && chip.count <= 15, t(`chip ${id} described (1-15 instruments)`));
    for (const v of chip.voices) { seen.push(v); check(sys.chipOf(v) === id, t(`voice ${v} is on ${id}`)); }
    for (let i = chip.bank + 1; i <= chip.bank + chip.count; i++) check(sys.insChip(i) === id, t(`instrument ${i} is for ${id}`));
  }
  check(seen.length === sys.maxVoices && seen.every((v, k) => seen.indexOf(v) === k && v < sys.maxVoices), t('the chips have each voice once'));
  const app = {};
  check(sys.voiceCount({ ...app, scc: true }) <= sys.maxVoices && sys.voiceCount(app) >= 1, t('voices shown'));
  check(sys.defaultRack.every((c) => sys.chipOf(c.voice) === sys.insChip(c.ins)), t('the starting rack plays each instrument on its chip'));

  // a song: to a file and back
  const song = sys.newSong();
  song.setCell(0, 0, 0, { note: 25, ins: 1, vol: null, fx: null, param: 0 });
  sys.prepare(song, app, {});
  const back = sys.songFromFile(sys.songToFile(song, app));
  check(back.getCell(0, 0, 0).note === 25, t('a note survives the file'));
  check(sys.isSongFile(sys.songToFile(song, app)) && systemOfFile(sys.songToFile(song, app)) === sys, t('its files are known as its own'));
  let bad = false;
  try { sys.songFromFile(new Uint8Array(16)); } catch { bad = true; }
  check(bad, t('a file that is not a song is refused'));

  // its player, driven as the worklet drives it
  check(PLAYERS[sys.id], t('has a player'));
  const demo = sys.songFromFile(new Uint8Array(readFileSync(new URL(`../../web/songs/${sys.demo}`, import.meta.url))));
  sys.prepare(demo, app, {});
  const p = createPlayer(sys.id, SR, demo.data.slice(), sys.rates[0].hz);
  let rows = 0;
  p.onFrame = () => { if (p.rowStarted()) rows++; };
  p.playSong(0, 0);
  check(p.where().playing === 1, t('plays the song'));
  const L = new Float32Array(SR * 2), R = new Float32Array(SR * 2);
  for (let o = 0; o < L.length; o += 128) p.process(L.subarray(o, o + 128), 128, R.subarray(o, o + 128));
  check(L.some((x) => Math.abs(x) > 0.01) && R.some((x) => Math.abs(x) > 0.01), t('the demo song sounds'));
  check(rows > 4, t(`rows go by (${rows})`));
  const lv = p.levels();
  check(lv.ch.length === sys.maxVoices && lv.ch.every((c) => 'vol' in c && 'active' in c), t('levels for every voice'));
  p.setMute(new Array(sys.maxVoices).fill(true));
  p.process(L.subarray(0, 4096), 4096);
  p.stop();
  check(p.where().playing === 0 && 'row' in p.stoppedAt(), t('stops'));
  p.playPattern(demo.order(0), 0);
  check(p.where().playing === 2 && p.where().pat === demo.order(0), t('loops a pattern'));
}

// the MSX player is the engine and sound chips as they were: the same samples
{
  const bytes = new Uint8Array(readFileSync(new URL('../../web/songs/demo.mtk', import.meta.url)));
  const song = DEFAULT_SYSTEM.songFromFile(bytes);
  const a = createPlayer('msx', SR, song.data.slice(), 60), b = new Synth(SR, song.data.slice(), 60);
  a.playSong(0, 0); b.engine.playStart(1, 0, 0);
  const x = new Float32Array(SR * 3), y = new Float32Array(SR * 3);
  a.process(x, x.length); b.process(y, y.length);
  check(x.every((v, i) => v === y[i]), 'msx: the player sounds as the engine and chips do');
}

console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: systems OK');
process.exit(fails ? 1 : 0);
