// Writes web/songs/demo.ptk: the PC Engine's demo song (the song a first
// start opens for that system). node tools/make_pce_demo.mjs
import { writeFileSync } from 'node:fs';
import { newPceSong } from '../web/js/systems/pce/song.js';
import { SCCINS } from '../web/js/mtk.js';

const s = newPceSong();
s.name = 'PCE DEMO';
s.speed = 6;
s.patlen = 64;
const NOTE = { C: 1, 'C#': 2, D: 3, 'D#': 4, E: 5, F: 6, 'F#': 7, G: 8, 'G#': 9, A: 10, 'A#': 11, B: 12 };
const n = (name) => { const m = /^([A-G]#?)(\d)$/.exec(name); return (+m[2] - 1) * 12 + NOTE[m[1]]; };
const put = (p, r, v, note, ins, extra = {}) => s.setCell(p, r, v, { note, ins: SCCINS + ins, vol: null, fx: null, param: 0, ...extra });
const I = { SAW: 2, SQUARE: 3, ORGAN: 4, BRASS: 5, BASS: 6, BELL: 8, STRINGS: 9, PLUCK: 10, ARPMAJ: 11, ARPMIN: 12, KICK: 13, SNARE: 14, HIHAT: 15 };

// four bars a pattern (16 rows each): A minor, F, C, G
const CHORDS = [['A2', I.ARPMIN], ['F2', I.ARPMAJ], ['C3', I.ARPMAJ], ['G2', I.ARPMAJ]];
function rhythm(p, { arps = true, pad = false } = {}) {
  CHORDS.forEach(([root, arp], bar) => {
    const r0 = bar * 16, b = n(root);
    // bass: root on the beat, an octave up on the off-beats
    for (let k = 0; k < 16; k += 2) put(p, r0 + k, 3, k % 4 ? b + 12 : b, I.BASS);
    if (arps) put(p, r0, 1, b + 24, arp);
    if (pad) put(p, r0, 2, b + 12, I.STRINGS);
    // drums: kick on 1 and 3, snare on 2 and 4 (noise, voice E), hi-hat (noise, voice F)
    for (let k = 0; k < 16; k += 4) put(p, r0 + k, 4, k % 8 ? n('C4') : n('C3'), k % 8 ? I.SNARE : I.KICK);
    for (let k = 2; k < 16; k += 4) put(p, r0 + k, 5, n('C5'), I.HIHAT);
  });
}
// 0: the beat; 1 and 2: with the tune; 3: the tune an octave up, with bells
rhythm(0, { arps: false });
rhythm(1);
rhythm(2, { pad: true });
rhythm(3, { pad: true });
const TUNE = [
  ['E4', 0], ['A4', 4], ['C5', 8], ['B4', 12], ['A4', 14],
  ['F4', 16], ['A4', 20], ['C5', 24], ['D5', 28],
  ['E5', 32], ['D5', 36], ['C5', 40], ['G4', 44],
  ['B4', 48], ['D5', 52], ['B4', 56], ['G4', 60],
];
const TUNE2 = [
  ['A4', 0], ['C5', 2], ['E5', 4], ['A5', 8], ['G5', 12],
  ['F5', 16], ['E5', 20], ['C5', 24], ['A4', 28],
  ['G4', 32], ['C5', 36], ['E5', 40], ['G5', 44],
  ['F5', 48], ['D5', 52], ['B4', 56], ['D5', 60],
];
for (const [note, r] of TUNE) put(1, r, 0, n(note), I.SAW);
for (const [note, r] of TUNE) put(2, r, 0, n(note), I.BRASS);
for (const [note, r] of TUNE2) put(3, r, 0, n(note), I.SAW);
for (const [note, r] of TUNE2) if (r % 8 === 0) put(3, r + 2, 2, n(note) - 12, I.BELL);
// a little vibrato on the long notes (4xy)
for (const r of [8, 24, 40, 56]) s.setCell(2, r + 2, 0, { note: 0, ins: 0, vol: null, fx: 4, param: 0x34 });
[0, 1, 2, 1, 3, 2].forEach((p, k) => s.setOrder(k, p));
s.length = 6;
s.loop = 1;
writeFileSync(new URL('../web/songs/demo.ptk', import.meta.url), s.toFile());
console.log('web/songs/demo.ptk written');
