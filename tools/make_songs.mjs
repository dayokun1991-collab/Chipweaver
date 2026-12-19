// Writes the example songs of every system (web/songs), two a system, each
// made to show what its sound chips do. node tools/make_songs.mjs
import { writeFileSync } from 'node:fs';
import { newSong, n, S, op, KIT } from './songlib.mjs';

const T = 1, N = 2, E = 4, FP = 8;      // step flags: tone, noise, hardware envelope, fine pitch
const out = [];
function save(b, file) {
  writeFileSync(new URL(`../web/songs/${file}`, import.meta.url), b.file());
  out.push(file);
}
// a bass line: a root a bar (16 rows), the rows from a pattern of letters:
// R root, O octave up, F fifth, T third (minor if the bar's name ends in m), - off
function bass(b, p, v, bars, pat, ins, { at = 0, oct = 0 } = {}) {
  bars.forEach((name, k) => {
    const minor = name.endsWith('m'), root = n(name.replace(/m$/, '')) + oct * 12;
    [...pat].forEach((ch, r) => {
      const d = { R: 0, O: 12, F: 7, T: minor ? 3 : 4, L: -5, S: 10 }[ch];
      const row = at + k * pat.length + r;
      if (row >= b.s.patlen) return;
      if (ch === '-') b.s.setCell(p, row, v, { note: 97, ins: 0, vol: null, fx: null, param: 0 });
      else if (d != null) b.s.setCell(p, row, v, { note: root + d, ins: b.ins[ins] ?? ins, vol: null, fx: null, param: 0 });
    });
  });
}
// a chord a bar on several voices (root position, an octave given)
function chords(b, p, voices, bars, ins, { rows = [0], len = 16, vol = null } = {}) {
  bars.forEach((name, k) => {
    const m = /^([A-G]#?\d)(m?)(M7|7?)$/.exec(name);
    if (!m) throw new Error(`bad chord ${name}`);
    const root = n(m[1]), minor = m[2] === 'm';
    const iv = [0, minor ? 3 : 4, 7, m[3] === 'M7' ? 11 : m[3] === '7' ? 10 : 12];
    voices.forEach((v, j) => rows.forEach((r) => b.s.setCell(p, k * len + r, v, { note: root + iv[j], ins: b.ins[ins] ?? ins, vol, fx: null, param: 0 })));
  });
}
const sine = (x) => Math.sin(2 * Math.PI * x);

// =====================================================================
// MSX 1: SCC CAVERN - the Konami SCC's five wavetable voices (drawn
// waveforms, a lead that vibratos by itself, arpeggio chords), a buzz bass
// from the PSG's hardware envelope and sample drums on the PSG
{
  const b = newSong('msx', { base: 'new.mtk', name: 'SCC CAVERN', speed: 5 });
  b.wave(20, (x) => 100 * (2 * x - 1) + 25 * sine(x));                   // brass: a saw, rounded
  b.wave(21, (x) => 110 * Math.tanh(2.5 * sine(x)));                      // soft square
  b.wave(22, (x) => (x < 0.25 ? 110 : -60) + 20 * sine(2 * x));          // thin pulse
  b.wave(23, (x) => 85 * sine(x) + 40 * sine(2 * x) + 20 * sine(3 * x));  // round bass
  b.instrument('lead', S(1), 'BRASS', [[13, 0, 0, 20, T], [13, 0, 0, 20, T], [12, 0, 0, 20, T], [12, 0, 0, 20, T], [11, 0, 0, 20, T],
    [11, 0, 3, 20, T | FP], [11, 0, 0, 20, T | FP], [11, 0, -3, 20, T | FP], [11, 0, 0, 20, T | FP]], { speed: 2, loop: 5 });
  b.instrument('harm', S(2), 'SOFTSQ', [[9, 0, 0, 21, T], [10, 0, 0, 21, T], [9, 0, 0, 21, T], [8, 0, 0, 21, T]], { speed: 3, loop: 3 });
  b.instrument('arpm', S(3), 'ARP MIN', [[8, 0, 0, 22, T], [8, 3, 0, 22, T], [8, 7, 0, 22, T], [7, 12, 0, 22, T]], { loop: 0 });
  b.instrument('arpM', S(4), 'ARP MAJ', [[8, 0, 0, 22, T], [8, 4, 0, 22, T], [8, 7, 0, 22, T], [7, 12, 0, 22, T]], { loop: 0 });
  b.instrument('sbass', S(5), 'SCC BASS', [[11, 0, 0, 23, T], [10, 0, 0, 23, T], [9, 0, 0, 23, T], [8, 0, 0, 23, T]], { speed: 2, loop: 3 });
  b.instrument('buzz', 9, 'BUZZ', [[15, 0, 0, 0, T | E]], { shape: 12, emode: 2 });
  b.instrument('kick', 6, 'SMP KICK', [[12, 0, 0, 0, 0]], { sample: KIT.KICK });
  b.instrument('snare', 7, 'SMP SNAR', [[12, 0, 0, 0, 0]], { sample: KIT.SNARE });
  b.instrument('hat', 8, 'HAT', [[10, 0, 0, 1, N], [6, 0, 0, 1, N], [3, 0, 0, 1, N], [0, 0, 0, 0, 0]]);
  const A = ['D2', 'A#1', 'C2', 'A1'], Am = ['Dm', 'A#', 'C', 'A'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 6, A, 'R.R.O.R.R.O.R.O.', 'sbass', { oct: 1 });
    // the buzz bass doubles on the beats (A: PSG), sample drums on C, hats on B
    bass(b, p, 0, A, 'R.......R.......', 'buzz', { oct: 1 });
    b.beat(p, 2, 'k...s...k.k.s...'.repeat(4), { k: ['kick', 'C4'], s: ['snare', 'C4'] });
    b.beat(p, 1, '..h...h...h...hh'.repeat(4), { h: ['hat', 'C6'] });
    Am.forEach((c, k) => b.s.setCell(p, k * 16, 5, { note: n(c.replace('m', '').replace('#', '#') + '4'), ins: b.ins[c.endsWith('m') ? 'arpm' : 'arpM'], vol: null, fx: null, param: 0 }));
  }
  b.seq(1, 3, `D5 . F5 . A5 . G5 F5 | F5 . D5 . . . E5 F5 | G5 . E5 . C5 . D5 E5 | C#5 . . . E5 . A4 .`, { ins: 'lead', step: 2 });
  b.seq(2, 3, `D5 . F5 . A5 . D6 C6 | A#5 . A5 . G5 . F5 . | G5 . E5 . C6 . G5 . | A5 . . . . . - .`, { ins: 'lead', step: 2 });
  b.seq(2, 4, `A4 . D5 . F5 . A5 G5 | F5 . F5 . D5 . D5 . | E5 . C5 . E5 . E5 . | C#5 . . . . . - .`, { ins: 'harm', step: 2 });
  b.seq(3, 3, `A#5 . . . A5 . . . | G5 . F5 . E5 . F5 . | G5 . . . A5 . . . | E5 . . . C#5 . E5 .`, { ins: 'lead', step: 2 });
  b.seq(3, 4, `F5 . . . F5 . . . | D5 . D5 . C5 . D5 . | E5 . . . E5 . . . | C#5 . . . A4 . C#5 .`, { ins: 'harm', step: 2 });
  b.seq(3, 3, '~107', { at: 62 });              // a slide up into the loop
  b.order([0, 1, 2, 1, 3, 2], 1);
  save(b, 'msx_scc_cavern.mtk');
}

// MSX 2: BUZZ PARADE - the PSG alone (it plays in the MSXTRACK cartridge
// too): hardware-envelope bass that changes its shape (7xy), arpeggio
// chords (0xy), vibrato (4xy), portamento (3xx) and noise drums
{
  const b = newSong('msx', { base: 'new.mtk', name: 'BUZZ PARADE', speed: 6 });
  b.instrument('lead', 1, 'LEAD', [[15, 0, 0, 0, T], [14, 0, 0, 0, T], [13, 0, 0, 0, T], [12, 0, 0, 0, T]], { speed: 3, loop: 3 });
  b.instrument('buzz', 9, 'BUZZBASS', [[15, 0, 0, 0, T | E]], { shape: 12, emode: 2 });
  b.instrument('chord', 2, 'CHORD', [[13, 0, 0, 0, T], [11, 0, 0, 0, T], [9, 0, 0, 0, T], [7, 0, 0, 0, T], [5, 0, 0, 0, T], [0, 0, 0, 0, 0]], { speed: 2 });
  b.instrument('kick', 6, 'KICK', [[15, 0, 40, 0, T], [14, 0, 60, 0, T], [12, 0, 80, 0, T], [9, 0, 100, 0, T], [5, 0, 120, 0, T], [0, 0, 0, 0, 0]]);
  b.instrument('snare', 7, 'SNARE', [[15, 0, 20, 6, T | N], [13, 0, 0, 8, N], [11, 0, 0, 10, N], [8, 0, 0, 12, N], [5, 0, 0, 14, N], [2, 0, 0, 16, N], [0, 0, 0, 0, 0]]);
  b.instrument('hat', 8, 'HIHAT', [[9, 0, 0, 1, N], [5, 0, 0, 1, N], [0, 0, 0, 0, 0]]);
  const G = ['G1', 'C2', 'D2', 'G1'], G2 = ['E1', 'C2', 'D2', 'D2'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 1, p === 3 ? G2 : G, 'R...R.O.R...R.O.', 'buzz', { oct: 1 });
    // voice C: drums with chord stabs in between (arpeggio 0xy on one voice)
    b.beat(p, 2, 'k...s...k.k.s.h.'.repeat(4), { k: ['kick', 'C3'], s: ['snare', 'C4'], h: ['hat', 'C6'] });
    const ch = p === 3 ? [['E4', 0x37], ['C4', 0x47], ['D4', 0x47], ['D4', 0x47]] : [['G4', 0x47], ['C4', 0x47], ['D4', 0x47], ['G4', 0x47]];
    ch.forEach(([note, arp], k) => b.s.setCell(p, k * 16 + 6, 2, { note: n(note), ins: b.ins.chord, vol: null, fx: 0, param: arp }));
  }
  b.seq(0, 1, '~70A', { at: 0 });                 // the intro: the bass envelope as a triangle
  b.seq(1, 1, '~70C', { at: 0 });                 // then back to the saw
  b.seq(1, 0, `G4 . B4 . D5 . . . | E5 . D5 . C5 . . . | A4 . B4 . C5 . A4 . | B4 . . . G4 . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `G4 . B4 . D5 . G5 . | G5 . F#5 . E5 . . . | D5 . C5 . A4 . F#4 . | G4 . . . . . - .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, '~444', { at: 8 }); b.seq(2, 0, '~444', { at: 56 });
  b.seq(3, 0, `B4 . . . E5~303 . . . | E5 . . . C5~303 . . . | D5 . F#5 . A5 . F#5 . | D5 . . . - . . .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 1, 2], 1);
  save(b, 'msx_buzz_parade.mtk');
}

// =====================================================================
// MSX-MUSIC 1: VELVET LOUNGE - the YM2413's built-in instruments (piano,
// wood bass, vibraphone, flute), a swing groove, and soft PSG brushes
{
  const b = newSong('msxmusic', { name: 'VELVET LOUNGE', speed: 6, groove: [7, 5] });
  const rom = (slot, k) => b.fm(slot, { rom: k, ops: [op(1, 20, 15, 4, 1, 6, 6), op(1, 0, 15, 4, 1, 6, 6)] });
  rom(16, 3); rom(17, 14); rom(18, 12); rom(19, 4);
  b.instrument('piano', S(1), 'PIANO', [[13, 0, 0, 16, T]]);
  b.instrument('wbass', S(2), 'WOODBASS', [[15, 0, 0, 17, T]]);
  b.instrument('vibes', S(3), 'VIBES', [[14, 0, 0, 18, T]]);
  b.instrument('flute', S(4), 'FLUTE', [[12, 0, 0, 19, T], [13, 0, 0, 19, T], [13, 0, 2, 19, T | FP], [13, 0, 0, 19, T | FP], [13, 0, -2, 19, T | FP], [13, 0, 0, 19, T | FP]], { speed: 4, loop: 2 });
  b.instrument('brush', 7, 'BRUSH', [[7, 0, 0, 3, N], [5, 0, 0, 4, N], [3, 0, 0, 5, N], [1, 0, 0, 6, N], [0, 0, 0, 0, 0]], { speed: 2 });
  b.instrument('rim', 8, 'RIM', [[11, 0, 0, 0, T | N], [4, 0, 0, 1, N], [0, 0, 0, 0, 0]]);
  b.instrument('kick', 6, 'KICK', [[13, 0, 40, 0, T], [10, 0, 70, 0, T], [6, 0, 100, 0, T], [0, 0, 0, 0, 0]]);
  // ii-V-I-vi in F: Gm7 C7 Fmaj7 Dm7, a bar each (16 rows)
  const BARS = ['Gm7', 'C7', 'FM7', 'Dm7'];
  for (let p = 0; p < 3; p++) {
    chords(b, p, [3, 4, 5, 6], BARS.map((c) => c.replace(/^([A-G]#?)/, '$13')), 'piano', { rows: [0, 10] });
    // the walking bass: four notes a bar
    const walk = [['G2', 'A#2', 'D3', 'F2'], ['C2', 'E2', 'G2', 'A#2'], ['F2', 'A2', 'C3', 'E3'], ['D2', 'F2', 'A2', 'C3']];
    walk.forEach((bar, k) => bar.forEach((note, j) => b.s.setCell(p, k * 16 + j * 4, 7, { note: n(note), ins: b.ins.wbass, vol: null, fx: null, param: 0 })));
    b.beat(p, 0, 'k.......k.....k.'.repeat(4), { k: ['kick', 'C3'] });
    b.beat(p, 1, '..b.r...b.b.r...'.repeat(4), { b: ['brush', 'C5'], r: ['rim', 'C5'] });
  }
  b.seq(1, 8, `D5 . . F5 A5 . G5 . | E5 . . . C5 . . . | A4 . C5 . E5 . G5 . | F5 . . . . . - .`, { ins: 'vibes', step: 2 });
  b.seq(2, 9, `A#4 . . . A4 . G4 . | G4 . . . . . E4 . | F4 . . . A4 . C5 . | D5 . . . C5 . A4 .`, { ins: 'flute', step: 2 });
  b.seq(2, 8, `G5 . F5 . D5 . A#4 . | C5 . . . E5 . G5 . | A5 . . . G5 . F5 . | D5 . . . - . . .`, { ins: 'vibes', step: 2 });
  b.order([0, 1, 2, 1, 2], 1);
  save(b, 'mm_velvet_lounge.fmk');
}

// MSX-MUSIC 2: TURBO CIRCUIT - a fast race: one FM sound of your own (a
// biting lead) with the built-in synth bass, electric guitar and trumpet,
// and PSG drums and arpeggios
{
  const b = newSong('msxmusic', { name: 'TURBO CIRCUIT', speed: 4 });
  b.fm(20, { alg: 0, fb: 7, ops: [op(1, 18, 15, 2, 0, 2, 7, { ws: 1 }), op(2, 0, 15, 1, 0, 1, 6)] });   // the chip's one sound of its own
  b.fm(21, { rom: 13, ops: [op(1, 20, 15, 4, 1, 6, 6), op(1, 0, 15, 4, 1, 6, 6)] });
  b.fm(22, { rom: 15, ops: [op(1, 20, 15, 4, 1, 6, 6), op(1, 0, 15, 4, 1, 6, 6)] });
  b.fm(23, { rom: 7, ops: [op(1, 20, 15, 4, 1, 6, 6), op(1, 0, 15, 4, 1, 6, 6)] });
  b.instrument('lead', S(1), 'FM LEAD', [[15, 0, 0, 20, T], [15, 0, 0, 20, T], [14, 0, 0, 20, T], [14, 0, 4, 20, T | FP], [14, 0, 0, 20, T | FP], [14, 0, -4, 20, T | FP], [14, 0, 0, 20, T | FP]], { speed: 2, loop: 3 });
  b.instrument('sbass', S(2), 'SYN BASS', [[15, 0, 0, 21, T], [13, 0, 0, 21, T]], { speed: 3 });
  b.instrument('gtr', S(3), 'E.GUITAR', [[13, 0, 0, 22, T]]);
  b.instrument('tpt', S(4), 'TRUMPET', [[14, 0, 0, 23, T]]);
  b.instrument('kick', 6, 'KICK', [[15, 0, 30, 0, T], [14, 0, 50, 0, T], [11, 0, 80, 0, T], [6, 0, 110, 0, T], [0, 0, 0, 0, 0]]);
  b.instrument('snare', 7, 'SNARE', [[15, 0, 0, 5, T | N], [12, 0, 0, 7, N], [9, 0, 0, 9, N], [5, 0, 0, 11, N], [0, 0, 0, 0, 0]]);
  b.instrument('hat', 8, 'HIHAT', [[9, 0, 0, 0, N], [4, 0, 0, 0, N], [0, 0, 0, 0, 0]]);
  const R = ['E2', 'C2', 'D2', 'B1'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 4, R, 'R.RO.RR.R.RO.RO.', 'sbass', { oct: 1 });
    b.beat(p, 0, 'k.....k.k.....k.'.repeat(4), { k: ['kick', 'C3'] });
    b.beat(p, 1, '....s.......s..s'.repeat(4), { s: ['snare', 'C4'] });
    b.beat(p, 2, 'h.h.h.h.h.h.h.hh'.repeat(4), { h: ['hat', 'C6'] });
    if (p) chords(b, p, [5, 6], ['Em', 'C', 'D', 'B'].map((c) => c.replace(/^([A-G]#?)/, '$13')), 'gtr', { rows: [0, 3, 6, 10] });
  }
  b.seq(1, 3, `E5 . . G5 . . B5 . | A5 . G5 . E5 . . . | F#5 . . A5 . . D6 . | B5 . . . . . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 3, `B5 . . A5 . . G5 . | E5 . G5 . C6 . B5 . | A5 . . F#5 . . D5 . | D#5 . . . F#5 . B5 .`, { ins: 'lead', step: 2 });
  b.seq(3, 7, `E4 . . . . . . . | G4 . . . . . . . | A4 . . . F#4 . . . | B4 . . . . . . .`, { ins: 'tpt', step: 2 });
  b.seq(3, 3, `G5 . . . B5 . . . | C6 . . . B5 . G5 . | A5 . . . D6 . . . | D#6 . . . . . . .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 1, 2, 3], 1);
  save(b, 'mm_turbo_circuit.fmk');
}

// =====================================================================
// PC ENGINE 1: HYPER NEBULA - a shooter: a lead whose waveform changes
// while it plays (bright to soft), drawn waveforms for every part, noise
// drums on E and F, and an echo voice
{
  const b = newSong('pce', { name: 'HYPER NEBULA', speed: 4 });
  b.wave(20, (x) => 120 * (2 * x - 1));                                      // saw
  b.wave(21, (x) => 70 * (2 * x - 1) + 50 * sine(x));                       // softer saw
  b.wave(22, (x) => 110 * sine(x));                                         // sine
  b.wave(23, (x) => (x < 0.5 ? 100 : -100) * (1 - Math.abs(2 * x - 0.5) * 0.4));   // bass
  b.wave(24, (x) => (x < 0.125 ? 120 : -40));                               // narrow pulse
  b.instrument('lead', S(1), 'MORPH', [[15, 0, 0, 20, T], [15, 0, 0, 20, T], [14, 0, 0, 21, T], [14, 0, 0, 21, T], [13, 0, 0, 22, T], [13, 0, 2, 22, T | FP], [13, 0, 0, 22, T | FP], [13, 0, -2, 22, T | FP], [13, 0, 0, 22, T | FP]], { speed: 2, loop: 5 });
  b.instrument('echo', S(2), 'ECHO', [[8, 0, 0, 21, T], [7, 0, 0, 22, T], [6, 0, 0, 22, T]], { speed: 3, loop: 2 });
  b.instrument('bass', S(3), 'BASS', [[15, 0, 0, 23, T], [14, 0, 0, 23, T], [12, 0, 0, 23, T]], { speed: 2, loop: 2 });
  b.instrument('arp', S(4), 'ARP MIN', [[11, 0, 0, 24, T], [11, 3, 0, 24, T], [11, 7, 0, 24, T]], { loop: 0 });
  b.instrument('arpM', S(5), 'ARP MAJ', [[11, 0, 0, 24, T], [11, 4, 0, 24, T], [11, 7, 0, 24, T]], { loop: 0 });
  b.instrument('kick', S(13), 'KICK', [[15, 0, 0, 22, T], [15, 0, 50, 22, T], [12, 0, 60, 22, T], [8, 0, 70, 22, T], [3, 0, 80, 22, T], [0, 0, 0, 0, 0]]);
  b.instrument('snare', S(14), 'SNARE', [[15, 0, 0, 26, N], [12, 0, 0, 24, N], [9, 0, 0, 24, N], [6, 0, 0, 24, N], [3, 0, 0, 24, N], [0, 0, 0, 0, 0]]);
  b.instrument('hat', S(15), 'HIHAT', [[10, 0, 0, 31, N], [5, 0, 0, 31, N], [0, 0, 0, 0, 0]]);
  const R = ['E2', 'C2', 'G2', 'D2'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 3, R, 'R.RO.RR.RO.R.RO.', 'bass', { oct: 1 });
    b.beat(p, 4, 'k...s...k.k.s...'.repeat(4), { k: ['kick', 'C3'], s: ['snare', 'C4'] });
    b.beat(p, 5, 'h.h.h.hhh.h.h.h.'.repeat(4), { h: ['hat', 'C6'] });
    ['E', 'C', 'G', 'D'].forEach((c, k) => b.s.setCell(p, k * 16, 2, { note: n(`${c}5`), ins: b.ins[k ? 'arpM' : 'arp'], vol: null, fx: null, param: 0 }));
  }
  const mel = [`E5 . G5 . B5 . . A5 | G5 . E5 . . . D5 E5 | G5 . . . D5 . B4 . | D5 . . . F#5 . A5 .`,
    `B5 . A5 . G5 . E5 . | E5 . G5 . C6 . B5 . | B5 . . . G5 . D6 . | A5 . . . - . . .`,
    `E6 . . . D6 . B5 . | C6 . . . G5 . E5 . | D6 . B5 . G5 . D5 . | F#5 . A5 . D6 . F#6 .`];
  mel.forEach((m, k) => { b.seq(k + 1, 0, m, { ins: 'lead', step: 2 }); b.seq(k + 1, 1, m, { ins: 'echo', step: 2, at: 3, tr: -12 }); });
  b.order([0, 1, 2, 1, 3, 2, 3], 1);
  save(b, 'pce_hyper_nebula.ptk');
}

// PC ENGINE 2: PAPER LANTERNS - a slow pentatonic piece: a koto-like pluck
// that moves through three waveforms as it fades, a sine pad with vibrato,
// low taiko drums and the noise of wind
{
  const b = newSong('pce', { name: 'PAPER LANTERNS', speed: 8 });
  b.wave(20, (x) => (x < 0.2 ? 120 : -50) + 30 * sine(3 * x));              // bright pluck
  b.wave(21, (x) => 80 * sine(x) + 40 * sine(2 * x));                        // mellow
  b.wave(22, (x) => 115 * sine(x));                                          // sine
  b.wave(23, (x) => 90 * sine(x) + 30 * sine(3 * x));                        // hollow
  b.instrument('koto', S(1), 'KOTO', [[15, 0, 0, 20, T], [13, 0, 0, 20, T], [12, 0, 0, 21, T], [10, 0, 0, 21, T], [9, 0, 0, 22, T], [8, 0, 0, 22, T], [7, 0, 0, 22, T], [6, 0, 0, 22, T], [5, 0, 0, 22, T], [4, 0, 0, 22, T], [3, 0, 0, 22, T], [2, 0, 0, 22, T], [0, 0, 0, 0, 0]], { speed: 3 });
  b.instrument('pad', S(2), 'PAD', [[4, 0, 0, 23, T], [6, 0, 0, 23, T], [8, 0, 0, 23, T], [9, 0, 0, 23, T], [9, 0, 2, 23, T | FP], [9, 0, 0, 23, T | FP], [9, 0, -2, 23, T | FP], [9, 0, 0, 23, T | FP]], { speed: 4, loop: 4 });
  b.instrument('shaku', S(3), 'SHAKU', [[6, 0, 0, 22, T], [9, 0, 0, 22, T], [12, 0, 0, 22, T], [13, 0, 0, 22, T], [13, 0, 3, 22, T | FP], [13, 0, 0, 22, T | FP], [13, 0, -3, 22, T | FP], [13, 0, 0, 22, T | FP]], { speed: 3, loop: 4 });
  b.instrument('taiko', S(13), 'TAIKO', [[15, 0, 0, 22, T], [15, 0, 30, 22, T], [12, 0, 30, 22, T], [9, 0, 30, 22, T], [6, 0, 30, 22, T], [3, 0, 30, 22, T], [0, 0, 0, 0, 0]], { speed: 2 });
  b.instrument('wind', S(14), 'WIND', [[3, 0, 0, 8, N], [5, 0, 0, 9, N], [6, 0, 0, 10, N], [7, 0, 0, 9, N], [6, 0, 0, 8, N], [4, 0, 0, 9, N]], { speed: 6, loop: 0 });
  b.instrument('bell', S(15), 'TEMPLE', [[12, 0, 0, 22, T], [10, 12, 0, 22, T], [8, 0, 0, 22, T], [6, 12, 0, 22, T], [4, 0, 0, 22, T], [2, 0, 0, 22, T], [0, 0, 0, 0, 0]], { speed: 4 });
  // A minor pentatonic (A C D E G)
  for (let p = 0; p < 4; p++) {
    b.seq(p, 5, 'C3@wind', { at: 0 });
    b.beat(p, 4, 'k.......k...k...k.......k.......'.repeat(2), { k: ['taiko', 'A2'] });
    bass(b, p, 3, ['A1', 'F1', 'G1', 'E1'], 'R.......O.......', 'pad', { oct: 1 });
    bass(b, p, 2, ['A2', 'F2', 'G2', 'E2'], 'F...............', 'pad', { oct: 1 });
  }
  b.seq(0, 0, `A4 . C5 . E5 . D5 . | C5 . A4 . . . . . | G4 . A4 . C5 . D5 . | E5 . . . . . . .`, { ins: 'koto', step: 2 });
  b.seq(1, 0, `E5 . G5 . A5 . G5 . | E5 . D5 . C5 . . . | D5 . E5 . G5 . E5 . | D5 . C5 . A4 . . .`, { ins: 'koto', step: 2 });
  b.seq(2, 1, `A5 . . . . . G5 . | E5 . . . . . . . | D5 . . . E5 . G5 . | E5 . . . . . . .`, { ins: 'shaku', step: 2 });
  b.seq(2, 0, `. . C5 . . . E5 . | . . A4 . . . C5 . | . . G4 . . . D5 . | . . B4 . . . E5 .`, { ins: 'koto', step: 2 });
  b.seq(3, 1, `C6 . . . A5 . . . | G5 . E5 . . . D5 . | E5 . . . D5 . C5 . | A4 . . . . . - .`, { ins: 'shaku', step: 2 });
  b.seq(3, 0, `A5@bell . . . . . . . | . . . . . . . . | E5@bell . . . . . . . | . . . . . . . .`, { step: 2 });
  b.order([0, 1, 2, 3, 1], 0);
  save(b, 'pce_paper_lanterns.ptk');
}

// =====================================================================
// NES 1: FORTRESS DASH - pulse leads whose duty cycle moves as they play,
// a triangle bass that also plays the kick, short (metallic) noise hats and
// DPCM sample drums on voice E
{
  const b = newSong('nes', { name: 'FORTRESS DASH', speed: 5 });
  b.instrument('lead', 1, 'DUTY MOD', [[15, 0, 0, 2, T], [14, 0, 0, 1, T], [13, 0, 0, 0, T], [13, 0, 0, 1, T], [13, 0, 0, 2, T], [13, 0, 0, 1, T]], { speed: 2, loop: 2 });
  b.instrument('harm', 3, 'HARMONY', [[10, 0, 0, 1, T], [9, 0, 0, 1, T], [8, 0, 0, 1, T]], { speed: 3, loop: 2 });
  b.instrument('tri', 2, 'TRI BASS', [[15, 0, 0, 0, T]]);
  b.instrument('hat', 8, 'METAL HAT', [[10, 0, 0, 16 + 1, N], [6, 0, 0, 16 + 1, N], [2, 0, 0, 16 + 1, N], [0, 0, 0, 0, 0]]);
  b.instrument('nsnare', 7, 'SNARE', [[14, 0, 0, 5, N], [11, 0, 0, 6, N], [8, 0, 0, 6, N], [5, 0, 0, 7, N], [2, 0, 0, 7, N], [0, 0, 0, 0, 0]]);
  b.instrument('dkick', 6, 'DPCM KIK', [[15, 0, 0, 0, T]], { sample: KIT.KICK });
  b.instrument('dsnare', 9, 'DPCM SNR', [[15, 0, 0, 0, T]], { sample: KIT.SNARE });
  b.instrument('dclap', 11, 'DPCM CLP', [[15, 0, 0, 0, T]], { sample: KIT.CLAP });
  const R = ['C3', 'G#2', 'A#2', 'G2'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 2, R, 'R.R.O.R.R.R.O.R.', 'tri');
    b.beat(p, 4, 'k...s...k.k.s...'.repeat(4), { k: ['dkick', 'C5'], s: ['dsnare', 'C5'] });
    b.beat(p, 3, 'h.h.h.hhh.h.h.hh'.repeat(4), { h: ['hat', 'C5'] });
  }
  b.beat(3, 4, '........................c.c.c.c.', { c: ['dclap', 'C5'] }, { at: 32 });
  b.seq(1, 0, `C5 . D#5 . G5 . . F5 | D#5 . D5 . C5 . . . | A#4 . D5 . F5 . A#5 . | B4 . . . D5 . G5 .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `C6 . A#5 . G5 . D#5 . | G#5 . G5 . F5 . D#5 . | D5 . F5 . A#5 . D6 . | B5 . . . . . - .`, { ins: 'lead', step: 2 });
  b.seq(2, 1, `G5 . G5 . D#5 . C5 . | D#5 . D#5 . C5 . C5 . | A#4 . D5 . F5 . F5 . | G5 . . . . . - .`, { ins: 'harm', step: 2 });
  b.seq(3, 0, `G4~102 . . . . . . . | C5 . . . D#5 . G5 . | F5 . . . D5 . A#4 . | B4 . . . D5 . F5 .`, { ins: 'lead', step: 2 });
  b.seq(0, 0, '~201', { at: 0 });
  b.order([0, 1, 2, 3, 1, 2], 1);
  save(b, 'nes_fortress_dash.ntk');
}

// NES 2: MEADOW HOP - a swung, bouncy tune: a 12.5% duty lead with vibrato,
// 50% arpeggios (0xy), a walking triangle bass, and DPCM cowbell and a "hey"
{
  const b = newSong('nes', { name: 'MEADOW HOP', speed: 6, groove: [7, 5] });
  b.instrument('lead', 1, 'THIN', [[13, 0, 0, 0, T], [12, 0, 0, 0, T], [11, 0, 0, 0, T]], { speed: 4, loop: 2 });
  b.instrument('chord', 4, 'CHORD', [[9, 0, 0, 2, T], [8, 0, 0, 2, T], [6, 0, 0, 2, T], [4, 0, 0, 2, T], [0, 0, 0, 0, 0]], { speed: 3 });
  b.instrument('tri', 2, 'TRI BASS', [[15, 0, 0, 0, T], [15, 0, 0, 0, T], [0, 0, 0, 0, 0]], { speed: 5 });
  b.instrument('hat', 8, 'HIHAT', [[8, 0, 0, 1, N], [4, 0, 0, 1, N], [0, 0, 0, 0, 0]]);
  b.instrument('snare', 7, 'SNARE', [[12, 0, 0, 6, N], [9, 0, 0, 6, N], [6, 0, 0, 7, N], [3, 0, 0, 7, N], [0, 0, 0, 0, 0]]);
  b.instrument('bell', 6, 'COWBELL', [[15, 0, 0, 0, T]], { sample: KIT.COWBELL });
  b.instrument('hey', 9, 'HEY!', [[15, 0, 0, 0, T]], { sample: KIT.HEY });
  b.instrument('kick', 10, 'DPCM KIK', [[15, 0, 0, 0, T]], { sample: KIT.KICK });
  const walk = [['F2', 'A2', 'C3', 'A2'], ['A#2', 'D3', 'F3', 'D3'], ['C3', 'E3', 'G3', 'E3'], ['F2', 'C3', 'A2', 'G2']];
  for (let p = 0; p < 3; p++) {
    walk.forEach((bar, k) => bar.forEach((note, j) => b.s.setCell(p, k * 16 + j * 4, 2, { note: n(note), ins: b.ins.tri, vol: null, fx: null, param: 0 })));
    b.beat(p, 3, '..h...h.s.h...h.'.repeat(4), { h: ['hat', 'C5'], s: ['snare', 'C5'] });
    b.beat(p, 4, 'k.......k...b...'.repeat(4), { k: ['kick', 'C5'], b: ['bell', 'D5'] });
    [['F4', 0x47], ['A#4', 0x47], ['C5', 0x47], ['F4', 0x47]].forEach(([note, arp], k) => {
      for (const r of [2, 6, 10]) b.s.setCell(p, k * 16 + r, 1, { note: n(note), ins: b.ins.chord, vol: null, fx: 0, param: arp });
    });
  }
  b.seq(1, 0, `C5 . A4 . C5 . F5 . | D5 . . . A#4 . . . | E5 . G5 . C6 . A#5 . | A5 . . . F5 . . .`, { ins: 'lead', step: 2 });
  b.seq(1, 0, '~436', { at: 56 });
  b.seq(2, 0, `F5 . E5 . F5 . A5 . | A#5 . A5 . G5 . F5 . | E5 . D5 . C5 . E5 . | F5 . . . . . - .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, '~436', { at: 24 });
  b.seq(2, 4, 'C5@hey', { at: 60 });
  b.order([0, 1, 2, 1, 2], 1);
  save(b, 'nes_meadow_hop.ntk');
}

// =====================================================================
// GAME BOY 1: LINK CABLE FUNK - the wave voice as a slap bass (a drawn
// 4-bit waveform), a 25% lead that bends into its notes, 12.5% stabs and
// short-mode (metallic) noise hats
{
  const b = newSong('gb', { name: 'LINK CABLE FUNK', speed: 6, groove: [7, 5] });
  b.wave(20, (x) => 120 * (x < 0.5 ? 2 * x - 0.5 : 1.5 - 2 * x) * 2 - 20 + 30 * sine(4 * x));   // slap: a triangle with a bite
  b.instrument('slap', S(1), 'SLAP', [[15, 0, 0, 20, T], [15, 0, 0, 20, T], [10, 0, 0, 20, T], [10, 0, 0, 20, T], [5, 0, 0, 20, T], [0, 0, 0, 0, 0]], { speed: 2 });
  b.instrument('lead', 1, 'BEND', [[13, 0, 24, 1, T | FP], [14, 0, 12, 1, T | FP], [14, 0, 0, 1, T | FP], [13, 0, 0, 1, T], [12, 0, 0, 1, T]], { speed: 1, loop: 4 });
  b.instrument('stab', 4, 'STAB', [[10, 0, 0, 0, T], [7, 0, 0, 0, T], [0, 0, 0, 0, 0]], { speed: 2 });
  b.instrument('hat', 8, 'METALHAT', [[9, 0, 0, 16 + 2, N], [4, 0, 0, 16 + 2, N], [0, 0, 0, 0, 0]]);
  b.instrument('snare', 7, 'SNARE', [[14, 0, 0, 3, N], [11, 0, 0, 4, N], [8, 0, 0, 4, N], [4, 0, 0, 5, N], [0, 0, 0, 0, 0]]);
  b.instrument('kick', 6, 'KICK', [[15, 0, 0, 8, N], [10, 0, 0, 10, N], [4, 0, 0, 12, N], [0, 0, 0, 0, 0]]);
  // E dorian: Em7 A7
  for (let p = 0; p < 3; p++) {
    for (let k = 0; k < 4; k++) {
      const r0 = k * 16, root = k % 2 ? 'A2' : 'E2';
      b.seq(p, 2, `${root} . . ${root.replace('2', '3')} . . ${root} . . ${root} . ${root.replace('2', '3')} . . ${k % 2 ? 'G2' : 'D3'} .`, { ins: 'slap', at: r0 });
      b.beat(p, 3, 'k...s..hk.k.s.hh', { k: ['kick', 'C4'], s: ['snare', 'C4'], h: ['hat', 'C4'] }, { at: r0 });
      b.s.setCell(p, r0 + 3, 1, { note: n(k % 2 ? 'C#5' : 'G4'), ins: b.ins.stab, vol: null, fx: 0, param: k % 2 ? 0x36 : 0x37 });
      b.s.setCell(p, r0 + 11, 1, { note: n(k % 2 ? 'C#5' : 'G4'), ins: b.ins.stab, vol: null, fx: 0, param: k % 2 ? 0x36 : 0x37 });
    }
  }
  b.seq(1, 0, `B4 . . D5 . E5 . . | . . G5 . F#5 . E5 . | D5 . . E5 . . B4 . | A4 . . . . . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `E5 . . . G5 . A5 . | B5 . . A5 . G5 . . | F#5 . E5 . D5 . . E5 | . . . . - . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, '~826', { at: 0 }); b.seq(2, 0, '~801', { at: 32 });    // 8xx: a duty change mid-tune
  b.order([0, 1, 2, 1, 2], 1);
  save(b, 'gb_link_cable_funk.gtk');
}

// GAME BOY 2: RAINY ROUTE - a slow, quiet piece: a soft drawn waveform pad
// on the wave voice, a 50% melody with an echo on 12.5%, and noise rain
{
  const b = newSong('gb', { name: 'RAINY ROUTE', speed: 8 });
  b.wave(20, (x) => 100 * sine(x) + 25 * sine(2 * x));
  b.instrument('pad', S(1), 'SOFT PAD', [[8, 0, 0, 20, T], [15, 0, 0, 20, T], [15, 0, 0, 20, T], [8, 0, 0, 20, T]], { speed: 6, loop: 1 });
  b.instrument('mel', 1, 'MELODY', [[8, 0, 0, 2, T], [11, 0, 0, 2, T], [12, 0, 0, 2, T], [12, 0, 1, 2, T | FP], [12, 0, 0, 2, T | FP], [12, 0, -1, 2, T | FP], [12, 0, 0, 2, T | FP]], { speed: 3, loop: 3 });
  b.instrument('echo', 3, 'ECHO', [[6, 0, 0, 0, T], [5, 0, 0, 0, T], [4, 0, 0, 0, T], [3, 0, 0, 0, T], [2, 0, 0, 0, T], [0, 0, 0, 0, 0]], { speed: 3 });
  // rain: soft noise that rises and falls, with a short-mode "drop" now and then
  b.instrument('rain', 9, 'RAIN', [[2, 0, 0, 1, N], [3, 0, 0, 2, N], [2, 0, 0, 1, N], [5, 0, 0, 16, N], [1, 0, 0, 2, N], [3, 0, 0, 1, N], [2, 0, 0, 2, N],
    [3, 0, 0, 1, N], [1, 0, 0, 2, N], [2, 0, 0, 1, N], [4, 0, 0, 16, N], [2, 0, 0, 2, N], [3, 0, 0, 1, N]], { speed: 3, loop: 0 });
  const PAD = ['D3', 'B2', 'G2', 'A2'];
  for (let p = 0; p < 4; p++) {
    PAD.forEach((note, k) => b.s.setCell(p, k * 16, 2, { note: n(note), ins: b.ins.pad, vol: null, fx: null, param: 0 }));
    b.seq(p, 3, 'C4@rain', { at: 0 });
  }
  const mel = [`F#4 . A4 . D5 . . . | C#5 . B4 . A4 . . . | B4 . G4 . D4 . G4 . | A4 . . . . . . .`,
    `D5 . . . E5 . F#5 . | D5 . . . B4 . . . | G4 . B4 . D5 . G5 . | F#5 . E5 . C#5 . . .`,
    `A5 . . . F#5 . . . | G5 . . . D5 . . . | E5 . D5 . B4 . G4 . | A4 . . . . . - .`];
  mel.forEach((m, k) => { b.seq(k + 1, 0, m, { ins: 'mel', step: 2 }); b.seq(k + 1, 1, m, { ins: 'echo', step: 2, at: 3 }); });
  b.order([0, 1, 2, 3, 2], 1);
  save(b, 'gb_rainy_route.gtk');
}

// =====================================================================
// MASTER SYSTEM 1: SKY ARENA - the SN76489's trick bass: voice D's periodic
// noise follows its own note (noise kind 3), a deep buzz under two square
// voices; the kicks and toms are tone sweeps
{
  const b = newSong('sms', { name: 'SKY ARENA', speed: 5 });
  b.instrument('nbass', 2, 'NOIZBASS', [[15, 0, 0, 3, N], [14, 0, 0, 3, N], [13, 0, 0, 3, N]], { speed: 3, loop: 2 });
  b.instrument('lead', 1, 'LEAD', [[15, 0, 0, 0, T], [14, 0, 0, 0, T], [13, 0, 0, 0, T], [13, 0, 2, 0, T | FP], [13, 0, 0, 0, T | FP], [13, 0, -2, 0, T | FP], [13, 0, 0, 0, T | FP]], { speed: 2, loop: 3 });
  b.instrument('kick', 6, 'KICK', [[15, 0, 0, 0, T], [14, 0, 50, 0, T], [11, 0, 70, 0, T], [7, 0, 90, 0, T], [0, 0, 0, 0, 0]]);
  b.instrument('arp', 4, 'ARP MIN', [[10, 0, 0, 0, T], [10, 3, 0, 0, T], [10, 7, 0, 0, T]], { loop: 0 });
  b.instrument('arpM', 5, 'ARP MAJ', [[10, 0, 0, 0, T], [10, 4, 0, 0, T], [10, 7, 0, 0, T]], { loop: 0 });
  const R = ['A1', 'F1', 'G1', 'E1'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 3, R, 'R..R..O.R..R.OR.', 'nbass', { oct: 1 });
    // voice B: a kick on the beat, arpeggio chords between
    for (let k = 0; k < 4; k++) {
      b.beat(p, 1, 'k.......k.......', { k: ['kick', 'C3'] }, { at: k * 16 });
      b.s.setCell(p, k * 16 + 2, 1, { note: n(['A4', 'F4', 'G4', 'E4'][k]), ins: b.ins[k % 3 ? 'arpM' : 'arp'], vol: null, fx: null, param: 0 });
      b.s.setCell(p, k * 16 + 10, 1, { note: n(['A4', 'F4', 'G4', 'E4'][k]), ins: b.ins[k % 3 ? 'arpM' : 'arp'], vol: null, fx: null, param: 0 });
    }
  }
  b.seq(1, 0, `A4 . C5 . E5 . A5 . | G5 . F5 . . . C5 . | D5 . G5 . B5 . G5 . | G#5 . . . E5 . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `A5 . . G5 . . E5 . | F5 . . E5 . . C5 . | D5 . B4 . G4 . B4 . | E5 . . . - . . .`, { ins: 'lead', step: 2 });
  b.seq(3, 0, `C6 . . . B5 . . . | A5 . . . F5 . . . | G5 . . . D5 . B4 . | B4 . . . G#4 . E4 .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 2], 1);
  save(b, 'sms_sky_arena.stk');
}

// MASTER SYSTEM 2: COASTLINE - three square voices in harmony, white noise
// (kinds 4-6) for snare and hats and the periodic noise (kind 2) as a low
// thump, with volume slides (Axy) on the chords
{
  const b = newSong('sms', { name: 'COASTLINE', speed: 6 });
  b.instrument('lead', 1, 'LEAD', [[14, 0, 0, 0, T], [13, 0, 0, 0, T], [12, 0, 0, 0, T]], { speed: 3, loop: 2 });
  b.instrument('harm', 3, 'HARMONY', [[11, 0, 0, 0, T], [10, 0, 0, 0, T], [9, 0, 0, 0, T]], { speed: 3, loop: 2 });
  b.instrument('bass', 2, 'BASS', [[15, 0, 0, 0, T], [13, 0, 0, 0, T], [12, 0, 0, 0, T]], { speed: 2, loop: 2 });
  b.instrument('thump', 6, 'THUMP', [[15, 0, 0, 2, N], [11, 0, 0, 2, N], [6, 0, 0, 2, N], [0, 0, 0, 0, 0]]);
  b.instrument('snare', 7, 'SNARE', [[14, 0, 0, 5, N], [11, 0, 0, 5, N], [8, 0, 0, 6, N], [5, 0, 0, 6, N], [2, 0, 0, 6, N], [0, 0, 0, 0, 0]]);
  b.instrument('hat', 8, 'HIHAT', [[9, 0, 0, 4, N], [4, 0, 0, 4, N], [0, 0, 0, 0, 0]]);
  const R = ['C2', 'A1', 'F1', 'G1'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 2, R, 'R..O..R.R..O.R..', 'bass', { oct: 1 });
    b.beat(p, 3, 't.h.s.h.t.h.s.hh'.repeat(4), { t: ['thump', 'C3'], h: ['hat', 'C5'], s: ['snare', 'C5'] });
  }
  for (let p = 0; p < 2; p++) {
    chords(b, p, [0, 1], ['C', 'Am', 'F', 'G'].map((c) => c.replace(/^([A-G]#?)/, '$14')), 'harm', { rows: [0] });
    for (let k = 0; k < 4; k++) for (const v of [0, 1]) b.seq(p, v, '~A01', { at: k * 16 + 4 });
  }
  b.seq(2, 0, `E5 . G5 . C6 . B5 . | A5 . . . E5 . . . | F5 . A5 . C6 . A5 . | G5 . . . . . D5 .`, { ins: 'lead', step: 2 });
  b.seq(2, 1, `C5 . E5 . G5 . G5 . | E5 . . . C5 . . . | C5 . F5 . A5 . F5 . | D5 . . . . . B4 .`, { ins: 'harm', step: 2 });
  b.seq(3, 0, `E5 . D5 . C5 . G5 . | A5 . G5 . E5 . C5 . | F5 . E5 . D5 . F5 . | E5 . . . D5 . - .`, { ins: 'lead', step: 2 });
  b.seq(3, 1, `C5 . B4 . A4 . E5 . | E5 . E5 . C5 . A4 . | A4 . A4 . A4 . C5 . | C5 . . . B4 . - .`, { ins: 'harm', step: 2 });
  b.seq(3, 0, '~444', { at: 48 });
  b.order([0, 1, 2, 3, 2, 3], 2);
  save(b, 'sms_coastline.stk');
}

// =====================================================================
// MEGA DRIVE 1: NEON HIGHWAY - four-operator FM of its own: a slap bass, a
// detuned brass lead and an e-piano, sample drums through the YM2612's DAC
// on voice F, and the SN76489 for arpeggios and hats
{
  const b = newSong('genesis', { name: 'NEON HIGHWAY', speed: 4 });
  // slap bass: algorithm 0 (a chain), a fast-decaying top operator
  b.fm(20, { alg: 0, fb: 5, ops: [op(0, 30, 31, 14, 6, 4, 8, { dt: 3 }), op(2, 40, 31, 12, 4, 3, 8), op(1, 30, 31, 10, 2, 2, 8), op(1, 0, 31, 8, 4, 3, 9)] });
  // brass: algorithm 4 (two pairs), detuned up and down, a soft attack
  b.fm(21, { alg: 4, fb: 6, ops: [op(1, 26, 22, 4, 2, 2, 7, { dt: 1 }), op(1, 4, 20, 3, 2, 2, 7, { dt: 1 }), op(1, 28, 22, 4, 2, 2, 7, { dt: 5 }), op(1, 6, 20, 3, 2, 2, 7, { dt: 5 })] });
  // e-piano: algorithm 4 with a bell-like high modulator
  b.fm(22, { alg: 4, fb: 2, ops: [op(14, 40, 31, 10, 4, 6, 6), op(1, 8, 31, 6, 3, 5, 6), op(1, 36, 31, 8, 4, 6, 6, { dt: 2 }), op(1, 10, 31, 6, 3, 5, 6, { dt: 6 })] });
  b.instrument('bass', S(1), 'SLAPBASS', [[15, 0, 0, 20, T]]);
  b.instrument('brass', S(2), 'BRASS', [[15, 0, 0, 21, T], [15, 0, 0, 21, T], [15, 0, 0, 21, T], [15, 0, 3, 21, T | FP], [15, 0, 0, 21, T | FP], [15, 0, -3, 21, T | FP], [15, 0, 0, 21, T | FP]], { speed: 3, loop: 3 });
  b.instrument('ep', S(3), 'E.PIANO', [[12, 0, 0, 22, T]]);
  b.instrument('kick', S(13), 'DAC KICK', [[15, 0, 0, 12, T]], { sample: KIT.KICK });
  b.instrument('snare', S(14), 'DAC SNAR', [[15, 0, 0, 13, T]], { sample: KIT.SNARE });
  b.instrument('clap', S(15), 'DAC CLAP', [[15, 0, 0, 14, T]], { sample: KIT.CLAP });
  b.instrument('arp', 4, 'ARP', [[9, 0, 0, 0, T], [9, 3, 0, 0, T], [9, 7, 0, 0, T], [8, 12, 0, 0, T]], { loop: 0 });
  b.instrument('arpM', 5, 'ARP MAJ', [[9, 0, 0, 0, T], [9, 4, 0, 0, T], [9, 7, 0, 0, T], [8, 12, 0, 0, T]], { loop: 0 });
  b.instrument('hat', 8, 'HIHAT', [[9, 0, 0, 4, N], [4, 0, 0, 4, N], [0, 0, 0, 0, 0]]);
  const R = ['F#2', 'D2', 'E2', 'C#2'], CH = ['F#m', 'D', 'E', 'C#m'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 1, R, 'R..R..OR..R.O.RO', 'bass', { oct: 0 });
    b.beat(p, 5, 'k...s...k.k.s...'.repeat(3) + 'k...s...k.k.c.c.', { k: ['kick', 'C5'], s: ['snare', 'C5'], c: ['clap', 'C5'] });
    b.beat(p, 9, 'h.hhh.hhh.hhh.hh'.repeat(4), { h: ['hat', 'C5'] });
    CH.forEach((c, k) => b.s.setCell(p, k * 16, 6, { note: n(`${c.replace('m', '')}5`), ins: b.ins[c.endsWith('m') ? 'arp' : 'arpM'], vol: null, fx: null, param: 0 }));
    if (p) chords(b, p, [2, 3, 4], CH.map((c) => c.replace(/^([A-G]#?)/, '$14')), 'ep', { rows: [0, 6, 12] });
  }
  b.seq(1, 0, `F#5 . . A5 . . C#6 . | B5 . A5 . F#5 . . . | G#5 . . B5 . . E6 . | C#6 . . . . . . .`, { ins: 'brass', step: 2 });
  b.seq(2, 0, `C#6 . B5 . A5 . F#5 . | A5 . . . D6 . . . | E6 . D6 . B5 . G#5 . | G#5 . . . F5 . . .`, { ins: 'brass', step: 2 });
  b.seq(3, 0, `F#6 . . . E6 . . . | D6 . C#6 . B5 . A5 . | B5 . . . G#5 . E5 . | F5 . . . G#5 . C#6 .`, { ins: 'brass', step: 2 });
  b.order([0, 1, 2, 3, 1, 2, 3], 1);
  save(b, 'md_neon_highway.mdk');
}

// MEGA DRIVE 2: IRON CITADEL - heavy FM: a distorted guitar (a four-operator
// chain with full feedback) playing power chords, an orchestra-hit stab,
// DAC kick, snare and crash, and the PSG doubling the lead
{
  const b = newSong('genesis', { name: 'IRON CITADEL', speed: 5 });
  b.fm(20, { alg: 0, fb: 7, ops: [op(3, 20, 31, 4, 2, 2, 7), op(1, 22, 31, 4, 2, 2, 7, { dt: 3 }), op(2, 26, 31, 6, 3, 3, 7), op(1, 2, 31, 3, 2, 2, 7)] });   // guitar
  b.fm(21, { alg: 5, fb: 6, ops: [op(1, 20, 31, 6, 4, 4, 6), op(2, 6, 31, 10, 6, 6, 6), op(1, 8, 31, 10, 6, 6, 6, { dt: 3 }), op(4, 12, 31, 12, 8, 7, 6)] });   // hit
  b.fm(22, { alg: 2, fb: 4, ops: [op(1, 28, 24, 2, 1, 2, 6), op(2, 38, 20, 2, 1, 2, 6), op(1, 30, 20, 2, 1, 2, 6), op(1, 4, 18, 2, 1, 1, 6)] });     // lead
  b.instrument('gtr', S(1), 'DIST GTR', [[15, 0, 0, 20, T]]);
  b.instrument('hit', S(2), 'ORCH HIT', [[15, 0, 0, 21, T], [12, 0, 0, 21, T], [0, 0, 0, 0, 0]], { speed: 4 });
  b.instrument('lead', S(3), 'FM LEAD', [[15, 0, 0, 22, T], [15, 0, 0, 22, T], [15, 0, 0, 22, T], [15, 0, 4, 22, T | FP], [15, 0, 0, 22, T | FP], [15, 0, -4, 22, T | FP], [15, 0, 0, 22, T | FP]], { speed: 3, loop: 3 });
  b.instrument('kick', S(13), 'DAC KICK', [[15, 0, 0, 12, T]], { sample: KIT.KICK });
  b.instrument('snare', S(14), 'DAC SNAR', [[15, 0, 0, 13, T]], { sample: KIT.SNARE });
  b.instrument('crash', S(15), 'DAC CRSH', [[15, 0, 0, 14, T]], { sample: KIT.CRASH });
  b.instrument('psg', 1, 'PSG LEAD', [[10, 0, 0, 0, T], [9, 0, 0, 0, T], [8, 0, 0, 0, T]], { speed: 3, loop: 2 });
  b.instrument('hat', 8, 'HIHAT', [[8, 0, 0, 4, N], [3, 0, 0, 4, N], [0, 0, 0, 0, 0]]);
  const R = ['D2', 'A#1', 'C2', 'A1'];
  for (let p = 0; p < 4; p++) {
    // power chords: root and fifth on B and C, chugging
    bass(b, p, 1, R, 'R.RR.RR.R.RR.R.R', 'gtr', { oct: 1 });
    bass(b, p, 2, R, 'F.FF.FF.F.FF.F.F', 'gtr', { oct: 1 });
    b.beat(p, 5, (p % 2 ? 'x' : 'k') + '.k.s.k.k.kks..s.' + 'k.k.s.k.k.kks.ss'.repeat(3), { k: ['kick', 'C5'], s: ['snare', 'C5'], x: ['crash', 'C5'] });
    b.beat(p, 9, '..h...h...h...h.'.repeat(4), { h: ['hat', 'C5'] });
  }
  b.ins.strings = S(6);
  for (let p = 1; p < 4; p++) chords(b, p, [3, 4], ['D4m', 'A#3', 'C4', 'A3'], 'strings', { rows: [0] });
  for (const r of [0, 6, 32, 38]) b.s.setCell(0, r, 3, { note: n('D4'), ins: b.ins.hit, vol: null, fx: null, param: 0 });
  for (const r of [0, 6, 32, 38]) b.s.setCell(0, r, 4, { note: n('A4'), ins: b.ins.hit, vol: null, fx: null, param: 0 });
  const mel = [`D5 . . . F5 . . . | A5 . . G5 . F5 . . | E5 . . . G5 . C6 . | A5 . . . . . . .`,
    `A5 . . . A#5 . A5 . | G5 . F5 . D5 . . . | E5 . F5 . G5 . E5 . | C#5 . . . E5 . A5 .`,
    `D6 . . . C6 . A#5 . | A5 . . . F5 . D5 . | G5 . . . E5 . C5 . | C#5 . . . . . - .`];
  mel.forEach((m, k) => { b.seq(k + 1, 0, m, { ins: 'lead', step: 2 }); b.seq(k + 1, 6, m, { ins: 'psg', step: 2, at: 2 }); });
  b.order([0, 1, 2, 3, 1, 2], 1);
  save(b, 'md_iron_citadel.mdk');
}

// =====================================================================
// NEO GEO 1: STEEL TEMPEST - the YM2610 at full tilt: a full ADPCM-A drum
// kit on six voices at once (kick, snare, clap, hats, open hat, crash), an
// ADPCM-B orchestra hit pitched to the chords, four-operator FM bass and
// brass, and the SSG for arpeggios and a buzz bass
{
  const b = newSong('neogeo', { name: 'STEEL TEMPEST', speed: 4 });
  b.fm(20, { alg: 0, fb: 5, ops: [op(0, 30, 31, 14, 6, 4, 8, { dt: 3 }), op(2, 40, 31, 12, 4, 3, 8), op(1, 30, 31, 10, 2, 2, 8), op(1, 0, 31, 8, 4, 3, 9)] });   // slap bass
  b.fm(21, { alg: 4, fb: 6, ops: [op(1, 24, 24, 4, 2, 2, 7, { dt: 1 }), op(1, 4, 22, 3, 2, 2, 7, { dt: 1 }), op(1, 26, 24, 4, 2, 2, 7, { dt: 5 }), op(1, 6, 22, 3, 2, 2, 7, { dt: 5 })] });   // brass
  b.fm(22, { alg: 5, fb: 4, ops: [op(1, 22, 31, 6, 3, 3, 7), op(2, 12, 31, 6, 3, 3, 7), op(3, 18, 31, 7, 4, 4, 7, { dt: 2 }), op(1, 10, 31, 6, 3, 3, 7, { dt: 6 })] });   // stab
  b.instrument('bass', S(1), 'SLAPBASS', [[15, 0, 0, 20, T]]);
  b.instrument('brass', S(2), 'BRASS', [[15, 0, 0, 21, T], [15, 0, 0, 21, T], [15, 0, 0, 21, T], [15, 0, 3, 21, T | FP], [15, 0, 0, 21, T | FP], [15, 0, -3, 21, T | FP], [15, 0, 0, 21, T | FP]], { speed: 3, loop: 3 });
  b.instrument('stab', S(3), 'FM STAB', [[15, 0, 0, 22, T], [15, 0, 0, 22, T], [13, 0, 0, 22, T], [10, 0, 0, 22, T], [0, 0, 0, 0, 0]], { speed: 2 });
  b.instrument('arp', 2, 'ARP MIN', [[10, 0, 0, 0, T], [10, 3, 0, 0, T], [10, 7, 0, 0, T], [9, 12, 0, 0, T]], { loop: 0 });
  b.instrument('arpM', 3, 'ARP MAJ', [[10, 0, 0, 0, T], [10, 4, 0, 0, T], [10, 7, 0, 0, T], [9, 12, 0, 0, T]], { loop: 0 });
  b.instrument('buzz', 4, 'BUZZ', [[14, 0, 0, 0, T | E]], { shape: 10, emode: 2 });
  b.instrument('kick', 8, 'KICK', [[15, 0, 0, 0, T]], { sample: KIT.KICK });
  b.instrument('snare', 9, 'SNARE', [[15, 0, 0, 0, T]], { sample: KIT.SNARE });
  b.instrument('clap', 10, 'CLAP', [[14, 0, 0, 0, T]], { sample: KIT.CLAP });
  b.instrument('hat', 11, 'HIHAT', [[12, 0, 0, 0, T]], { sample: KIT.HIHAT });
  b.instrument('ohat', 12, 'OPEN HAT', [[12, 0, 0, 0, T]], { sample: KIT.OPENHAT });
  b.instrument('crash', 13, 'CRASH', [[14, 0, 0, 0, T]], { sample: KIT.CRASH });
  b.instrument('tom', 14, 'TOM', [[15, 0, 0, 0, T]], { sample: KIT.TOM });
  b.instrument('hit', 15, 'ORCH HIT', [[15, 0, 0, 0, T]], { sample: KIT.ORCHHIT });
  const R = ['E2', 'C2', 'D2', 'B1'], CH = ['Em', 'C', 'D', 'Bm'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 3, R, 'R.RO.RR.R.OR.RFO', 'bass');
    // the drums: one sample voice each, so they all ring out together
    b.beat(p, 7, 'k.....k...k.....'.repeat(3) + 'k.....k...k.k.k.', { k: ['kick', 'C5'] });
    b.beat(p, 8, '....s.......s...'.repeat(3) + '....s.......s.ss', { s: ['snare', 'C5'] });
    if (p > 1) b.beat(p, 9, '....c.......c...'.repeat(4), { c: ['clap', 'C5'] });
    b.beat(p, 10, 'h.hhh.hhh.hhh.h.'.repeat(4), { h: ['hat', 'C5'] });
    b.beat(p, 11, '..............o.'.repeat(4), { o: ['ohat', 'C5'] });
    b.beat(p, 12, (p ? 'x' : '.') + '...............'.repeat(3) + '...............' + (p === 3 ? 't' : '.'), { x: ['crash', 'C5'], t: ['tom', 'C5'] });
    if (p === 0) b.beat(p, 12, '................'.repeat(3) + '........t.t.t.t.', { t: ['tom', 'C5'] });
    // the orchestra hit at the chords' pitch on N (ADPCM-B), and the SSG arpeggios
    CH.forEach((c, k) => {
      b.s.setCell(p, k * 16, 13, { note: n(`${c.replace('m', '')}5`) - 12, ins: b.ins.hit, vol: null, fx: null, param: 0 });
      if (p > 1) b.s.setCell(p, k * 16 + 10, 13, { note: n(`${c.replace('m', '')}5`) - 12, ins: b.ins.hit, vol: 10, fx: null, param: 0 });
      b.s.setCell(p, k * 16, 0, { note: n(`${c.replace('m', '')}5`), ins: b.ins[c.endsWith('m') ? 'arp' : 'arpM'], vol: null, fx: null, param: 0 });
    });
    if (p) chords(b, p, [5, 6], CH.map((c) => c.replace(/^([A-G]#?)/, '$14')), 'stab', { rows: [0, 3, 8, 11] });
    if (p === 3) bass(b, p, 2, R, 'R.......R...R...', 'buzz', { oct: 1 });
  }
  b.seq(1, 4, `E5 . . G5 . . B5 . | C6 . B5 . G5 . . . | A5 . . F#5 . . D5 . | F#5 . . . . . . .`, { ins: 'brass', step: 2 });
  b.seq(2, 4, `B5 . A5 . G5 . E5 . | G5 . . . C6 . . . | D6 . C6 . A5 . F#5 . | F#5 . . . D#5 . . .`, { ins: 'brass', step: 2 });
  b.seq(3, 4, `E6 . . . D6 . . . | C6 . B5 . A5 . G5 . | A5 . . . F#5 . D5 . | D#5 . . . F#5 . B5 .`, { ins: 'brass', step: 2 });
  b.seq(2, 1, `B4 . A4 . G4 . E4 . | G4 . . . C5 . . . | D5 . C5 . A4 . F#4 . | F#4 . . . D#4 . . .`, { ins: 'arpM', step: 2, at: 1 });
  b.order([0, 1, 2, 3, 1, 2, 3], 1);
  save(b, 'neo_steel_tempest.ngk');
}

// NEO GEO 2: MOONLIT DOJO - a slow piece in swing: a choir sample on the
// ADPCM-B voice playing the melody at its notes' pitch (with vibrato and
// slides), taiko, rim and a shout on the ADPCM-A voices, an FM koto and
// bass, and the SSG's envelope as a soft pad with noise wind
{
  const b = newSong('neogeo', { name: 'MOONLIT DOJO', speed: 6, groove: [7, 5] });
  b.fm(20, { alg: 4, fb: 5, ops: [op(7, 34, 31, 12, 6, 6, 6), op(1, 6, 31, 9, 5, 7, 6), op(3, 40, 31, 14, 7, 7, 6, { dt: 2 }), op(1, 14, 31, 8, 5, 7, 6, { dt: 6 })] });   // koto
  b.fm(21, { alg: 0, fb: 3, ops: [op(1, 34, 31, 8, 3, 3, 7), op(1, 40, 31, 8, 3, 3, 7), op(2, 36, 31, 6, 3, 3, 7), op(1, 2, 31, 5, 3, 2, 8)] });     // wood bass
  b.instrument('koto', S(1), 'KOTO', [[15, 0, 0, 20, T]]);
  b.instrument('wbass', S(2), 'WOODBASS', [[15, 0, 0, 21, T]]);
  b.instrument('pad', 1, 'ENV PAD', [[13, 0, 0, 0, T | E]], { shape: 14, emode: 3 });
  b.instrument('wind', 2, 'WIND', [[6, 0, 0, 12, N], [8, 0, 0, 14, N], [9, 0, 0, 16, N], [8, 0, 0, 14, N], [7, 0, 0, 12, N], [6, 0, 0, 10, N]], { speed: 8, loop: 0 });
  b.instrument('choir', 15, 'CHOIR', [[13, 0, 0, 0, T], [14, 0, 0, 0, T], [15, 0, 0, 0, T]], { speed: 2, loop: 2, sample: KIT.CHOIR });
  b.instrument('taiko', 8, 'TAIKO', [[15, 0, 0, 0, T]], { sample: KIT.TOM });
  b.instrument('kick', 9, 'KICK', [[14, 0, 0, 0, T]], { sample: KIT.KICK });
  b.instrument('rim', 10, 'RIM', [[12, 0, 0, 0, T]], { sample: KIT.RIM });
  b.instrument('hat', 11, 'HIHAT', [[9, 0, 0, 0, T]], { sample: KIT.HIHAT });
  b.instrument('hey', 12, 'SHOUT', [[13, 0, 0, 0, T]], { sample: KIT.HEY });
  b.instrument('crash', 13, 'CYMBAL', [[11, 0, 0, 0, T]], { sample: KIT.CRASH });
  const R = ['A1', 'F1', 'G1', 'E1'], CH = ['A3m', 'F3', 'G3', 'E3m'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 4, R, 'R...O.R...F.R.O.', 'wbass', { oct: 1 });
    b.beat(p, 7, 't.......t.t.....'.repeat(4), { t: ['taiko', 'C5'] });
    b.beat(p, 8, 'k.....k.........'.repeat(4), { k: ['kick', 'C5'] });
    b.beat(p, 9, '....r.......r.r.'.repeat(4), { r: ['rim', 'C5'] });
    b.beat(p, 10, '..h...h...h...h.'.repeat(4), { h: ['hat', 'C5'] });
    if (p === 3) b.beat(p, 11, '................'.repeat(3) + '............h...', { h: ['hey', 'C5'] });
    if (p) b.beat(p, 12, 'x...............', { x: ['crash', 'C5'] });
    CH.forEach((c, k) => b.s.setCell(p, k * 16, 0, { note: n(c.replace('m', '')), ins: b.ins.pad, vol: null, fx: null, param: 0 }));
    b.s.setCell(p, 0, 2, { note: n('C5'), ins: b.ins.wind, vol: null, fx: null, param: 0 });
    // the koto: broken chords on D
    CH.forEach((c, k) => {
      const root = n(c.replace('m', '')) + 12, third = c.endsWith('m') ? 3 : 4;
      [0, 7, 12, third + 12, 7, 12].forEach((d, j) => b.s.setCell(p, k * 16 + j * 2 + (j > 2 ? 2 : 0), 3, { note: root + d, ins: b.ins.koto, vol: j ? 13 : null, fx: null, param: 0 }));
    });
  }
  // the choir on N: at its notes' pitch, with vibrato (4xy) and a slide into a note (3xx)
  b.seq(1, 13, `A4 ~443 . . C5 . . . | F5 ~443 . . . E5 . D5 . | D5 . . . B4 ~443 . G4 . | B4 ~443 . . . . . - .`, { ins: 'choir', step: 2 });
  b.seq(2, 13, `E5 ~443 . . . C5 . A4 . | C5 . . . F5 ~304 . . . | G5 ~443 . . . F5 . D5 . | E5 ~443 . . . . . . .`, { ins: 'choir', step: 2 });
  b.seq(3, 13, `A5 ~443 . . . G5 . E5 . | F5 . . . A5 ~304 . . . | G5 . . . D5 . B4 . | E5 ~443 . . . . . - .`, { ins: 'choir', step: 2 });
  b.seq(3, 5, `A4 . . . . . . . | C5 . . . . . . . | D5 . . . . . . . | G#4 . . . . . . .`, { ins: 'koto', step: 2 });
  b.seq(3, 6, `E4 . . . . . . . | A4 . . . . . . . | B4 . . . . . . . | E4 . . . . . . .`, { ins: 'koto', step: 2 });
  // the SSG on B: an echo of the choir, an octave down, three rows later
  b.ins.echo = 5;
  b.seq(2, 1, `E4 . . . . C4 . A3 . | C4 . . . F4 . . . | G4 . . . . F4 . D4 . | E4 . . . . . . .`, { ins: 'echo', step: 2, at: 3 });
  b.order([0, 1, 2, 3, 2, 3], 1);
  save(b, 'neo_moonlit_dojo.ngk');
}

// =====================================================================
// SOUND BLASTER 1: DUNGEON CRAWL - the OPL3's eight waveforms: a square
// lead, a log-saw bass, a half-sine organ (additive), a harp, and FM drums
// on nine voices
{
  const b = newSong('soundblaster', { name: 'DUNGEON CRAWL', speed: 6 });
  b.fm(20, { alg: 0, fb: 3, ops: [op(1, 30, 15, 2, 0, 3, 6, { ws: 6 }), op(1, 0, 15, 2, 0, 2, 6, { ws: 6 })] });   // square lead
  b.fm(21, { alg: 0, fb: 5, ops: [op(1, 22, 15, 4, 0, 4, 7, { ws: 7 }), op(1, 0, 15, 3, 0, 3, 7, { ws: 7 })] });   // log-saw bass
  b.fm(22, { alg: 1, fb: 0, ops: [op(2, 6, 15, 0, 0, 0, 7, { ws: 1 }), op(1, 0, 15, 0, 0, 0, 7, { ws: 1 })] });    // organ
  b.fm(23, { alg: 0, fb: 4, ops: [op(3, 30, 15, 6, 1, 8, 5, { ws: 2 }), op(1, 0, 15, 5, 1, 9, 5)] });              // harp
  b.instrument('lead', 1, 'SQ LEAD', [[15, 0, 0, 20, T], [15, 0, 0, 20, T], [14, 0, 0, 20, T], [14, 0, 2, 20, T | FP], [14, 0, 0, 20, T | FP], [14, 0, -2, 20, T | FP], [14, 0, 0, 20, T | FP]], { speed: 3, loop: 3 });
  b.instrument('bass', 2, 'SAW BASS', [[15, 0, 0, 21, T]]);
  b.instrument('organ', 3, 'ORGAN', [[13, 0, 0, 22, T]]);
  b.instrument('harp', 4, 'HARP', [[13, 0, 0, 23, T]]);
  const R = ['E2', 'C2', 'D2', 'B1'], CH = ['Em', 'C', 'D', 'B'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 5, R, 'R...R.R.O...R.F.', 'bass', { oct: 1 });
    chords(b, p, [2, 3, 4], CH.map((c) => c.replace(/^([A-G]#?)/, '$14')), 'organ', { rows: [0] });
  }
  b.ins.KICK = 13; b.ins.SNARE = 14; b.ins.HIHAT = 15;   // (the starting drums)
  for (let p = 0; p < 4; p++) {
    b.beat(p, 6, 'k.......k.k.....'.repeat(4), { k: ['KICK', 'C3'] });
    b.beat(p, 7, '....s.......s...'.repeat(4), { s: ['SNARE', 'C4'] });
    b.beat(p, 8, 'h.h.h.h.h.h.h.h.'.repeat(4), { h: ['HIHAT', 'C6'] });
  }
  b.seq(0, 1, `E4 G4 B4 E5 G5 E5 B4 G4 | C4 E4 G4 C5 E5 C5 G4 E4 | D4 F#4 A4 D5 F#5 D5 A4 F#4 | B3 D#4 F#4 B4 D#5 B4 F#4 D#4`, { ins: 'harp', step: 2 });
  b.seq(1, 0, `B4 . . . E5 . . . | G5 . F#5 . E5 . C5 . | D5 . . . F#5 . A5 . | F#5 . . . D#5 . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `E5 . G5 . B5 . A5 . | G5 . E5 . C5 . E5 . | F#5 . A5 . D6 . C6 . | B5 . . . . . - .`, { ins: 'lead', step: 2 });
  b.seq(2, 1, `E4 G4 B4 E5 G5 E5 B4 G4 | C4 E4 G4 C5 E5 C5 G4 E4 | D4 F#4 A4 D5 F#5 D5 A4 F#4 | B3 D#4 F#4 B4 D#5 B4 F#4 D#4`, { ins: 'harp', step: 2 });
  b.seq(3, 0, `G5 . . . F#5 . E5 . | E5 . . . G5 . . . | A5 . . . G5 . F#5 . | D#5 . . . F#5 . B5 .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 2], 1);
  save(b, 'sb_dungeon_crawl.sbk');
}

// SOUND BLASTER 2: MIDNIGHT OFFICE - a swung lounge piece: the e-piano, a
// vibraphone made of a sine and its fourth harmonic, a sax-like lead on the
// absolute-sine waveform, a walking bass and soft FM brushes
{
  const b = newSong('soundblaster', { name: 'MIDNIGHT OFFICE', speed: 6, groove: [8, 5] });
  b.fm(20, { alg: 1, fb: 0, ops: [op(4, 18, 15, 5, 1, 8, 5), op(1, 0, 15, 3, 1, 7, 5)] });                          // vibraphone
  b.fm(21, { alg: 0, fb: 5, ops: [op(1, 26, 10, 2, 0, 2, 6, { ws: 2, vib: 1 }), op(1, 0, 12, 2, 0, 2, 6, { vib: 1 })] });   // sax
  b.fm(22, { alg: 0, fb: 7, ops: [op(15, 0, 15, 10, 1, 15, 10), op(9, 18, 15, 9, 1, 15, 9)] });                     // brush
  b.instrument('vibes', 10, 'VIBES', [[13, 0, 0, 20, T]]);
  b.instrument('sax', 9, 'SAX', [[11, 0, 0, 21, T], [13, 0, 0, 21, T], [14, 0, 0, 21, T], [14, 0, 3, 21, T | FP], [14, 0, 0, 21, T | FP], [14, 0, -3, 21, T | FP], [14, 0, 0, 21, T | FP]], { speed: 3, loop: 3 });
  b.instrument('brush', 11, 'BRUSH', [[11, 0, 0, 22, T], [7, 0, 0, 22, T], [0, 0, 0, 0, 0]], { speed: 2 });
  b.ins.ep = 2; b.ins.bass = 3; b.ins.kick = 13;
  // Bbmaj7 Gm7 Cm7 F7
  const walk = [['A#1', 'D2', 'F2', 'A2'], ['G1', 'A#1', 'D2', 'F2'], ['C2', 'D#2', 'G2', 'A#2'], ['F1', 'A1', 'C2', 'D#2']];
  for (let p = 0; p < 3; p++) {
    walk.forEach((bar, k) => bar.forEach((note, j) => b.s.setCell(p, k * 16 + j * 4, 5, { note: n(note), ins: b.ins.bass, vol: null, fx: null, param: 0 })));
    chords(b, p, [2, 3, 4, 6], ['A#M7', 'Gm7', 'Cm7', 'F7'].map((c) => c.replace(/^([A-G]#?)/, '$13')), 'ep', { rows: [0, 10] });
    b.beat(p, 7, 'k.......k.......'.repeat(4), { k: ['kick', 'C3'] });
    b.beat(p, 8, 'b...b.bbb...b.bb'.repeat(4), { b: ['brush', 'C6'] });
  }
  b.seq(1, 0, `D5 . . F5 A5 . G5 . | F5 . D5 . A#4 . . . | D#5 . G5 . A#5 . G5 . | A5 . . . . . - .`, { ins: 'sax', step: 2 });
  b.seq(2, 0, `F5 . . . D5 . A#4 . | A#4 . . . G4 . D5 . | C5 . D#5 . G5 . F5 . | D#5 . . . C5 . A4 .`, { ins: 'sax', step: 2 });
  b.seq(2, 1, `A#5 . . . . . . . | G5 . . . . . . . | G5 . . . . . . . | A5 . . . . . . .`, { ins: 'vibes', step: 2 });
  b.order([0, 1, 2, 1, 2], 1);
  save(b, 'sb_midnight_office.sbk');
}

// =====================================================================
// The AY machines: the same chip as the MSX at their own clocks; their
// songs use the AY's tricks the way each machine's music did
function ayBase(id, name, speed, groove) { return newSong(id, { base: 'new.mtk', name, speed, groove }); }
function ayDrums(b) {
  b.instrument('kick', 6, 'KICK', [[15, 0, 30, 0, T], [14, 0, 50, 0, T], [12, 0, 70, 0, T], [9, 0, 90, 0, T], [5, 0, 110, 0, T], [0, 0, 0, 0, 0]]);
  b.instrument('snare', 7, 'SNARE', [[15, 0, 10, 5, T | N], [13, 0, 0, 7, N], [10, 0, 0, 9, N], [7, 0, 0, 11, N], [4, 0, 0, 13, N], [0, 0, 0, 0, 0]]);
  b.instrument('hat', 8, 'HIHAT', [[9, 0, 0, 0, N], [5, 0, 0, 0, N], [0, 0, 0, 0, 0]]);
}

// ZX SPECTRUM 1: SPECCY SPRINT - the fast "ornament" arpeggios of Spectrum
// music (chords played by one voice, a step a frame), an envelope buzz bass
// and drums mixed into the bass voice
{
  const b = ayBase('zx', 'SPECCY SPRINT', 3);
  ayDrums(b);
  b.instrument('buzz', 9, 'BUZZ', [[15, 0, 0, 0, T | E]], { shape: 8, emode: 2 });
  b.instrument('orn', 4, 'ORN MAJ', [[13, 0, 0, 0, T], [13, 4, 0, 0, T], [13, 7, 0, 0, T]], { loop: 0 });
  b.instrument('ornm', 5, 'ORN MIN', [[13, 0, 0, 0, T], [13, 3, 0, 0, T], [13, 7, 0, 0, T]], { loop: 0 });
  b.instrument('lead', 1, 'LEAD', [[15, 0, 0, 0, T], [14, 12, 0, 0, T], [14, 0, 0, 0, T], [13, 0, 0, 0, T]], { loop: 3 });
  const R = ['A1', 'A1', 'F1', 'G1'], C = [['A4', 'ornm'], ['A4', 'ornm'], ['F4', 'orn'], ['G4', 'orn']];
  for (let p = 0; p < 4; p++) {
    // voice C: the buzz bass with the kick and snare in its gaps
    bass(b, p, 2, R, 'R.O.R.O.R.O.R.OR', 'buzz', { oct: 1 });
    b.beat(p, 2, '....s.......s...'.repeat(4), { s: ['snare', 'C4'] });
    C.forEach(([note, ins], k) => b.s.setCell(p, k * 16, 1, { note: n(note), ins: b.ins[ins], vol: null, fx: null, param: 0 }));
  }
  b.seq(1, 0, `A4 . C5 . E5 . A5 . | G5 . E5 . C5 . E5 . | F5 . A5 . C6 . A5 . | G5 . . . B4 . D5 .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `E5 . . . A5 . . . | C6 . B5 . A5 . E5 . | F5 . . . C6 . A5 . | B5 . . . G5 . D5 .`, { ins: 'lead', step: 2 });
  b.seq(3, 0, `A5 . G5 . E5 . C5 . | D5 . E5 . C5 . A4 . | C5 . F5 . A5 . F5 . | D5 . . . B4 . G4 .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 1, 2], 1);
  save(b, 'zx_speccy_sprint.ztk');
}

// ZX SPECTRUM 2: LIGHTHOUSE KEEPER - a slow piece where the hardware
// envelope plays a triangle pad (shape E), the lead has a delayed vibrato
// and the second effect column fades the chords (A0x next to 4xy)
{
  const b = ayBase('zx', 'LIGHTHOUSE', 8);
  b.instrument('pad', 9, 'ENV PAD', [[15, 0, 0, 0, T | E]], { shape: 14, emode: 3 });
  b.instrument('lead', 1, 'SLOW VIB', [[11, 0, 0, 0, T], [13, 0, 0, 0, T], [14, 0, 0, 0, T], [14, 0, 0, 0, T], [14, 0, 2, 0, T | FP], [14, 0, 0, 0, T | FP], [14, 0, -2, 0, T | FP], [14, 0, 0, 0, T | FP]], { speed: 3, loop: 4 });
  b.instrument('bell', 3, 'BELL', [[13, 0, 0, 0, T], [11, 12, 0, 0, T], [9, 0, 0, 0, T], [7, 12, 0, 0, T], [5, 0, 0, 0, T], [3, 0, 0, 0, T], [0, 0, 0, 0, 0]], { speed: 3 });
  b.instrument('wave', 8, 'WAVES', [[1, 0, 0, 20, N], [3, 0, 0, 18, N], [5, 0, 0, 16, N], [3, 0, 0, 18, N], [1, 0, 0, 20, N], [0, 0, 0, 0, 0]], { speed: 8 });
  const R = ['D2', 'B1', 'G1', 'A1'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 2, R, 'R...............', 'pad', { oct: 1 });
    b.beat(p, 1, 'w...............'.repeat(4), { w: ['wave', 'C5'] });
  }
  b.seq(0, 1, `D5@bell . . . A4@bell . . . | B4@bell . . . F#4@bell . . . | G4@bell . . . D5@bell . . . | E5@bell . . . C#5@bell . . .`, { step: 2 });
  b.seq(1, 0, `F#4 . . . A4 . D5 . | D5 . . . C#5 . B4 . | B4 . . . A4 . G4 . | A4 . . . . . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `F#5 . . . E5 . D5 . | D5 . . . B4 . . . | G4 . B4 . D5 . G5 . | F#5 . E5 . . . . .`, { ins: 'lead', step: 2 });
  b.seq(3, 0, `A5 . . . F#5 . . . | G5 . . . D5 . . . | E5 . . . D5 . B4 . | C#5 . . . A4 . - .`, { ins: 'lead', step: 2 });
  b.seq(3, 0, '^A01', { at: 56 });
  b.order([0, 1, 2, 3, 0], 1);
  save(b, 'zx_lighthouse.ztk');
}

// AMSTRAD CPC 1: ARCADE SUNSET - the second effect column on every voice:
// a lead with vibrato and a slide at the same time, a buzz bass whose
// envelope shape changes per bar (7xy), PSG sample drums
{
  const b = ayBase('cpc', 'ARCADE SUNSET', 5);
  b.instrument('buzz', 9, 'BUZZBASS', [[15, 0, 0, 0, T | E]], { shape: 12, emode: 2 });
  b.instrument('lead', 1, 'LEAD', [[15, 0, 0, 0, T], [14, 0, 0, 0, T], [13, 0, 0, 0, T]], { speed: 3, loop: 2 });
  b.instrument('kick', 6, 'SMP KICK', [[15, 0, 0, 0, 0]], { sample: KIT.KICK });
  b.instrument('snare', 7, 'SMP SNAR', [[15, 0, 0, 0, 0]], { sample: KIT.SNARE });
  b.instrument('hat', 8, 'SMP HAT', [[15, 0, 0, 0, 0]], { sample: KIT.HIHAT });
  const R = ['F1', 'G1', 'E1', 'A1'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 1, R, 'R..R..O.R..R.O..', 'buzz', { oct: 1 });
    ['~70C', '~708', '~70C', '~70A'].forEach((fx, k) => b.seq(p, 1, fx, { at: k * 16 }));
    b.beat(p, 2, 'k.h.s.h.k.k.s.hh'.repeat(4), { k: ['kick', 'C4'], s: ['snare', 'C4'], h: ['hat', 'C4'] });
  }
  b.seq(1, 0, `C5 . . . E5^437 . G5 . | F5 . . . D5^437 . . . | E5 . G5 . B5 . G5 . | A5^437 . . . . . . .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `A5 . . . G5 . E5 . | F5 . . . D5 . B4 . | G5~108 . . . E5 . C5 . | C#5 . . . E5 . A5^437 .`, { ins: 'lead', step: 2 });
  b.seq(3, 0, `A4 . C5 . F5 . A5 . | B5 . G5 . D5 . B4 . | G#4 . B4 . E5 . G#5 . | A5^437 . . . - . . .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 2], 1);
  save(b, 'cpc_arcade_sunset.ctk');
}

// AMSTRAD CPC 2: GOLD RUSH - a bouncy tune with portamento (3xx) and pitch
// slides (1xx, 2xx), noise-and-tone drums and a chained instrument (an
// attack that hands over to a sustain)
{
  const b = ayBase('cpc', 'GOLD RUSH', 6, [7, 5]);
  ayDrums(b);
  b.instrument('sus', 2, 'SUSTAIN', [[12, 0, 0, 0, T], [11, 0, 0, 0, T]], { speed: 4, loop: 1 });
  b.instrument('lead', 1, 'ATTACK', [[15, 12, 0, 0, T], [15, 0, 0, 0, T], [14, 0, 0, 0, T]], { next: 2 });
  b.instrument('bass', 3, 'BASS', [[15, 0, 0, 0, T], [13, 0, 0, 0, T], [11, 0, 0, 0, T]], { speed: 2, loop: 2 });
  const walk = [['G2', 'B2', 'D3', 'B2'], ['C3', 'E3', 'G3', 'E3'], ['D3', 'F#3', 'A3', 'F#3'], ['G2', 'D3', 'G2', 'F#2']];
  for (let p = 0; p < 3; p++) {
    walk.forEach((bar, k) => bar.forEach((note, j) => b.s.setCell(p, k * 16 + j * 4, 1, { note: n(note), ins: b.ins.bass, vol: null, fx: null, param: 0 })));
    b.beat(p, 2, 'k...s.h.k.h.s.hh'.repeat(4), { k: ['kick', 'C3'], s: ['snare', 'C4'], h: ['hat', 'C6'] });
  }
  b.seq(1, 0, `G4 . B4 . D5 . G5 . | E5 . C5~306 . G4~306 . . . | F#4 . A4 . D5 . F#5 . | G5 . . . D5~304 . G5~304 .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `B5 . A5 . G5 . E5 . | G5 . . . C6 . . . | A5 . F#5 . D5 . A5 . | G5~201 . . . . . - .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, '~102', { at: 30 });
  b.order([0, 1, 2, 1, 2], 1);
  save(b, 'cpc_gold_rush.ctk');
}

// ATARI ST 1: DEMOSCENE RISING - YM2149 "digidrums" (sample drums), a buzz
// bass that changes envelope shape every beat for that SID-like growl, fast
// arpeggios and a swing groove
{
  const b = ayBase('atarist', 'DEMOSCENE RISE', 4, [5, 3]);
  b.instrument('buzz', 9, 'SID BUZZ', [[15, 0, 0, 0, T | E]], { shape: 10, emode: 2 });
  b.instrument('arp', 4, 'ARP MIN', [[12, 0, 0, 0, T], [12, 3, 0, 0, T], [12, 7, 0, 0, T], [12, 12, 0, 0, T]], { loop: 0 });
  b.instrument('arpM', 5, 'ARP MAJ', [[12, 0, 0, 0, T], [12, 4, 0, 0, T], [12, 7, 0, 0, T], [12, 12, 0, 0, T]], { loop: 0 });
  b.instrument('lead', 1, 'LEAD', [[15, 0, 0, 0, T], [15, 0, 0, 0, T], [14, 0, 0, 0, T], [14, 0, 2, 0, T | FP], [14, 0, 0, 0, T | FP], [14, 0, -2, 0, T | FP], [14, 0, 0, 0, T | FP]], { loop: 3, speed: 2 });
  b.instrument('kick', 6, 'DIGIKICK', [[15, 0, 0, 0, 0]], { sample: KIT.KICK });
  b.instrument('snare', 7, 'DIGISNAR', [[15, 0, 0, 0, 0]], { sample: KIT.SNARE });
  b.instrument('clap', 8, 'DIGICLAP', [[15, 0, 0, 0, 0]], { sample: KIT.CLAP });
  const R = ['C2', 'G#1', 'A#1', 'G1'], C = [['C5', 'arp'], ['G#4', 'arpM'], ['A#4', 'arpM'], ['G4', 'arpM']];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 1, R, 'R.R.O.R.R.R.O.R.', 'buzz', { oct: 1 });
    for (let k = 0; k < 16; k++) b.seq(p, 1, ['~70A', '~70E', '~708', '~70C'][k % 4], { at: k * 4 });
    b.beat(p, 2, 'k...s...k.k.s...k...s...k.k.s.cc'.repeat(2), { k: ['kick', 'C4'], s: ['snare', 'C4'], c: ['clap', 'C4'] });
    if (!p) C.forEach(([note, ins], k) => b.s.setCell(p, k * 16, 0, { note: n(note), ins: b.ins[ins], vol: null, fx: null, param: 0 }));
  }
  b.seq(1, 0, `C5 . D#5 . G5 . C6 . | C6 . A#5 . G#5 . G5 . | F5 . G5 . A#5 . D6 . | B5 . . . D6 . G5 .`, { ins: 'lead', step: 2 });
  b.seq(2, 0, `G5 . . . D#5 . C5 . | G#5 . . . F5 . C5 . | A#5 . . . F5 . D5 . | D5 . . . B4 . G4 .`, { ins: 'lead', step: 2 });
  b.seq(3, 0, `C6 . G5 . D#5 . G5 . | C6 . G#5 . D#5 . C5 . | D6 . A#5 . F5 . D5 . | B5 . G5 . D5 . B4 .`, { ins: 'lead', step: 2 });
  b.order([0, 1, 2, 3, 1, 2], 1);
  save(b, 'st_demoscene_rise.atk');
}

// ATARI ST 2: CHROME SCROLLER - a "sync-buzzer" lead (the hardware envelope
// following the lead's own note, a sawtooth an octave on), a tone bass,
// open-hat and crash samples, and an echo voice
{
  const b = ayBase('atarist', 'CHROME SCROLLER', 5);
  b.instrument('sync', 1, 'SYNCLEAD', [[15, 0, 0, 0, T | E]], { shape: 8, emode: 1 });
  b.instrument('bass', 2, 'BASS', [[15, 0, 0, 0, T], [14, 0, 0, 0, T], [12, 0, 0, 0, T]], { speed: 2, loop: 2 });
  b.instrument('echo', 3, 'ECHO', [[8, 0, 0, 0, T], [7, 0, 0, 0, T], [6, 0, 0, 0, T], [0, 0, 0, 0, 0]], { speed: 3 });
  b.instrument('kick', 6, 'DIGIKICK', [[15, 0, 0, 0, 0]], { sample: KIT.KICK });
  b.instrument('snare', 7, 'DIGISNAR', [[15, 0, 0, 0, 0]], { sample: KIT.SNARE });
  b.instrument('ohat', 8, 'OPEN HAT', [[15, 0, 0, 0, 0]], { sample: KIT.OPENHAT });
  b.instrument('crash', 10, 'CRASH', [[15, 0, 0, 0, 0]], { sample: KIT.CRASH });
  const R = ['A1', 'F1', 'C2', 'G1'];
  for (let p = 0; p < 4; p++) {
    bass(b, p, 1, R, 'R.RR.RO.R.RR.RO.', 'bass', { oct: 1 });
    b.beat(p, 2, (p ? 'x' : 'k') + '.o.s.o.k.o.s.oo' + 'k.o.s.o.k.o.s.oo'.repeat(3), { k: ['kick', 'C4'], s: ['snare', 'C4'], o: ['ohat', 'C4'], x: ['crash', 'C4'] });
  }
  const mel = [`A4 . C5 . E5 . A5 . | A5 . G5 . F5 . . . | E5 . G5 . C6 . E6 . | D6 . . . B5 . G5 .`,
    `C6 . . . B5 . A5 . | A5 . . . C6 . F5 . | G5 . . . E5 . C5 . | D5 . . . G5 . B5 .`,
    `E6 . . . D6 . C6 . | C6 . . . A5 . F5 . | E5 . . . G5 . C6 . | B5 . . . . . - .`];
  mel.forEach((m, k) => { b.seq(k + 1, 0, m, { ins: 'sync', step: 2 }); });
  b.seq(0, 0, `A4@echo . . . . . . . | F4@echo . . . . . . . | C5@echo . . . . . . . | G4@echo . . . . . . .`, { step: 2 });
  b.order([0, 1, 2, 3, 2], 1);
  save(b, 'st_chrome_scroller.atk');
}

console.log(`${out.length} songs written: ${out.join(', ')}`);
