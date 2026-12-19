// Every system the Studio has (web/js/systems): it describes what the windows
// need, its songs go through a file and back, and its player plays them as the
// audio worklet and the exporter drive it. The MSX player also sounds exactly
// as the engine and sound chips it is made of.
import { readFileSync } from 'node:fs';
import { SYSTEMS, DEFAULT_SYSTEM, systemById, systemOfFile } from '../../web/js/systems/index.js';
import { PLAYERS, createPlayer } from '../../web/js/systems/audio.js';
import { Synth } from '../../web/js/synth.js';
import { balance } from '../../web/js/systems/pce/vgm.js';
import { HuC6280, next } from '../../web/js/systems/pce/huc6280.js';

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
  // (or the code that draws the part of the page it hides asks for it)
  const browser = readFileSync(new URL('../../web/js/views/browser.js', import.meta.url), 'utf8');
  for (const f of Object.keys(sys.features || {})) check(html.includes(`data-feature="${f}"`) || browser.includes(`feature('${f}')`), t(`feature ${f} is in the page`));
  // the chips: their voices cover every voice once, their instruments come back to them
  const seen = [];
  for (const [id, chip] of Object.entries(sys.chips)) {
    check(chip.label && chip.name && chip.voices.length && chip.count > 0 && chip.count <= 15, t(`chip ${id} described (1-15 instruments)`));
    for (const v of chip.voices) { seen.push(v); check(sys.chipOf(v) === id, t(`voice ${v} is on ${id}`)); }
    // (chips that share a bank: an instrument is for one of them)
    const song = sys.newSong();
    for (let i = chip.bank + 1; i <= chip.bank + chip.count; i++) {
      const c = sys.insChip(i, song);
      check(c === id || (sys.chips[c]?.bank === chip.bank), t(`instrument ${i} is for ${id}`));
    }
  }
  check(seen.length === sys.maxVoices && seen.every((v, k) => seen.indexOf(v) === k && v < sys.maxVoices), t('the chips have each voice once'));
  const app = {};
  check(sys.voiceCount({ ...app, scc: true }) <= sys.maxVoices && sys.voiceCount(app) >= 1, t('voices shown'));
  check(sys.defaultRack.every((c) => sys.chipOf(c.voice) === sys.insChip(c.ins, sys.newSong())), t('the starting rack plays each instrument on its chip'));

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

// the PC Engine: its song, noise voices and VGM
{
  const PCE = systemById('pce');
  check(PCE, 'pce: a system');
  const song = PCE.newSong();
  song.setCell(0, 0, 1, { note: 25, ins: 18, vol: 9, fx: 4, param: 0x34, fx2: 0xc, param2: 3 });
  const c = song.getCell(0, 0, 1);
  check(c.ins === 18 && c.vol === 9 && c.fx === 4 && !('fx2' in c) && song.getFx2(0, 0, 1).fx === null, 'pce: a cell, no second effect column');
  check(systemOfFile(song.toFile()) === PCE && systemOfFile(DEFAULT_SYSTEM.songToFile(DEFAULT_SYSTEM.newSong(), {})) === DEFAULT_SYSTEM, 'pce: files told apart from the MSX\'s');
  let bad = false;
  try { PCE.songFromFile(DEFAULT_SYSTEM.newSong().toMTK()); } catch { bad = true; }
  check(bad, 'pce: an MSX song is not a PC Engine song');
  // noise: only on E and F
  const hat = 31;                              // the HIHAT starting sound (a noise instrument)
  check(song.insName(hat) === 'HIHAT', 'pce: a noise drum to start with');
  const p = createPlayer('pce', SR, song.data.slice(), 60);
  for (const v of [0, 3, 4, 5]) {
    p.command({ type: 'jam', ch: v, note: 49, ins: hat, cut: 255 });
  }
  p.process(new Float32Array(2048), 2048);
  const vs = p.engine.voices();
  check(!vs[0].vol && !vs[3].vol && vs[4].noise && vs[5].noise && vs[4].vol, 'pce: noise plays on E and F only');
  // VGM: HuC6280 writes only, its clock, a loop
  const demo = PCE.songFromFile(new Uint8Array(readFileSync(new URL('../../web/songs/demo.ptk', import.meta.url))));
  const { vgm, seconds, loopSeconds } = PCE.makeVgm(demo.data, { title: 'T' });
  const dv = new DataView(vgm.buffer);
  check(String.fromCharCode(...vgm.subarray(0, 4)) === 'Vgm ' && dv.getUint32(0xa4, true) === 3579545 && dv.getUint32(0x74, true) === 0, 'pce vgm: HuC6280 header');
  let o = 0x34 + dv.getUint32(0x34, true), samples = 0, writes = 0, ok = true;
  const regs = Array.from({ length: 6 }, () => new Uint8Array(10));
  let sel = 0;
  for (;;) {
    const op = vgm[o];
    if (op === 0x66) break;
    if (op === 0xb9) { const r = vgm[o + 1], v = vgm[o + 2]; if (r > 9) ok = false; if (r === 0) sel = v; else regs[sel][r] = v; writes++; o += 3; } else if (op === 0x61) { samples += vgm[o + 1] | (vgm[o + 2] << 8); o += 3; } else if (op === 0x62) { samples += 735; o++; } else { ok = false; break; }
  }
  check(ok && writes > 100 && sel < 6, 'pce vgm: only HuC6280 writes and waits');
  check(samples === dv.getUint32(0x18, true) && Math.abs(samples / 44100 - seconds) < 0.01, 'pce vgm: its length');
  check(loopSeconds > 0 && dv.getUint32(0x1c, true) > 0, 'pce vgm: loops');

  // the mixer's panning goes into the balance registers
  check(balance(1, 0) === 0xff && balance(1, -1) === 0xf0 && balance(1, 1) === 0x0f && balance(0, 0) === 0, 'pce vgm: balance from the mixer');
  const panned = PCE.makeVgm(demo.data, { mixer: { gain: [1, 1, 1, 1, 1, 1], pan: [-1, 0, 0, 0, 0, 1] } }).vgm;
  check(findBal(panned, 0) === 0xf0 && findBal(panned, 5) === 0x0f && findBal(vgm, 0) === 0xff, 'pce vgm: panned voices');

  // noise: the 18-bit generator does not repeat soon (a hiss, not a buzz)
  const chip = new HuC6280(SR);
  chip.vol[4] = 31; chip.noise[4] = 1; chip.nf[4] = 31;
  const nb = new Float32Array(SR);
  chip.render(nb, null, 0, SR);
  let r = 1, period = 0;
  do { r = next(r); period++; } while (r !== 1 && period < 300000);
  const rep = period < 100000;              // (it was 273: a buzz)
  check(!rep && nb.some((x) => x > 0.01) && nb.some((x) => x < -0.01), 'pce: noise is noise');

  // a .PTK with what it cannot hold (a second effect column, voices G/H,
  // sample drums, the envelope flag) loads without them
  const msx = DEFAULT_SYSTEM.newSong();
  msx.setCell(0, 0, 0, { note: 30, ins: 1, vol: 15, fx: 0, param: 0, fx2: 1, param2: 5 });
  msx.setCell(0, 0, 6, { note: 30, ins: 17, vol: 15, fx: 0, param: 0 });
  msx.setSample(1, new Array(100).fill(8));
  msx.setStepByte(17, 0, 4, msx.stepByte(17, 0, 4) | 4);
  const f = msx.toMTK({ sounds: true });
  f.set([...'PCETRK'].map((ch) => ch.charCodeAt(0)), 0);
  const ps = PCE.songFromFile(f);
  check(ps.getCell(0, 0, 0).note === 30 && DEFAULT_SYSTEM.Song.prototype.getCell.call(ps, 0, 0, 6).note === 0, 'pce: voices G and H are cleared');
  check(DEFAULT_SYSTEM.Song.prototype.getFx2.call(ps, 0, 0, 0).fx === null && !ps.sampleLength(1) && !(ps.stepByte(17, 0, 4) & 4), 'pce: no second column, sample drums or envelope flag');
}

function findBal(v, ch) {
  const d = new DataView(v.buffer);
  let o = 0x34 + d.getUint32(0x34, true), sel = 0;
  for (;;) {
    const op = v[o];
    if (op !== 0xb9) return -1;
    if (v[o + 1] === 0) sel = v[o + 2]; else if (v[o + 1] === 5 && sel === ch) return v[o + 2];
    o += 3;
  }
}

console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: systems OK');
process.exit(fails ? 1 : 0);
