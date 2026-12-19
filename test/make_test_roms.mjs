// Builds song cartridges the way Chipweaver's .ROM export does, for
// test/rom.tcl: out/small.rom (the demo) and out/big.rom (30 patterns, so
// the song runs past 8000h), plus the matching compacted .MTK files.
// usage: node test/make_test_roms.mjs <out dir>
import { readFileSync, writeFileSync } from 'node:fs';
import { Song } from '../web/js/mtk.js';
import { makeRom } from '../web/js/rom.js';
import { sccSong } from './replayer/scc_song.mjs';

const out = process.argv[2];
const template = new Uint8Array(readFileSync('web/rom/songrom.bin'));
const demo = Song.fromMTK(readFileSync('web/songs/demo.mtk'));
const sun = Song.fromMTK(readFileSync('songs/pixel_sunrise.mtk'));
// 30 different patterns from Pixel Sunrise's, each transposed a little
const big = sun.clone();
const n0 = sun.usedPatterns();
big.length = 30;
for (let i = 0; i < 30; i++) {
  big.copyFrom(sun, i % n0, i);
  for (let r = 0; r < 64; r++) for (let v = 0; v < 3; v++) {
    const c = big.getCell(i, r, v);
    if (c.note && c.note < 97) { c.note = Math.min(96, c.note + (i % 5)); big.setCell(i, r, v, c); }
  }
  big.setOrder(i, i);
}
big.loop = 0;
big.name = 'BIG TEST SONG';
const scc = sccSong();
scc.name = 'SCC TEST SONG';
for (const [name, s] of [['small', demo], ['big', big], ['scc', scc]]) {
  const { rom, size, patterns } = makeRom(template, s);
  writeFileSync(`${out}/${name}.rom`, rom);
  writeFileSync(`${out}/${name}.mtk`, s.compacted().toMTK());
  console.log(`${name}: ${size} bytes, ${patterns} patterns, song ends at ${(0x4000 + template.length + s.compacted().toMTK().length).toString(16)}h`);
}
// too big must be refused
const huge = sun.clone();
huge.length = 40;
for (let i = 0; i < 40; i++) { huge.copyFrom(sun, i % n0, i); huge.setOrder(i, i); }
try { makeRom(template, huge); console.log('FAIL a 40-pattern song was accepted'); process.exit(1); } catch (e) { console.log('refused 40 patterns:', e.message); }
