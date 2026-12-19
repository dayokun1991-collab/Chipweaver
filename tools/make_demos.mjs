// Writes the demo songs of the systems built on systems/common (the song a
// first start opens for each): the same little tune, arranged for each
// system's voices and starting instruments. node tools/make_demos.mjs
import { writeFileSync } from 'node:fs';
import { systemById } from '../web/js/systems/index.js';
import { SCCINS } from '../web/js/mtk.js';

const NOTE = { C: 1, 'C#': 2, D: 3, 'D#': 4, E: 5, F: 6, 'F#': 7, G: 8, 'G#': 9, A: 10, 'A#': 11, B: 12 };
const n = (name) => { const m = /^([A-G]#?)(\d)$/.exec(name); return (+m[2] - 1) * 12 + NOTE[m[1]]; };
const F = (i) => SCCINS + i;          // an instrument of the second bank (FM)
// the PSG-like starting sounds (systems/common/starters.js) and the FM ones (systems/common/fm.js)
const P = { LEAD: 1, BASS: 2, PLUCK: 3, ARPMAJ: 4, ARPMIN: 5, KICK: 6, SNARE: 7, HIHAT: 8, TOM: 10, VIBRATO: 12 };
const M = { PIANO: 1, EPIANO: 2, BASS: 3, SYNBASS: 4, BRASS: 5, STRINGS: 6, ORGAN: 7, FLUTE: 8, LEAD: 9, BELL: 10, KICK: 13, SNARE: 14, HIHAT: 15 };

// what plays where: [voice, instrument]; chords: voices for the notes of a chord (or an arpeggio voice)
const ARRANGE = {
  nes: { lead: [0, P.LEAD], lead2: [0, P.VIBRATO], arp: [1, 'arp'], bass: [2, P.BASS], kick: [3, P.TOM], snare: [3, P.SNARE], hat: [3, P.HIHAT] },
  gb: { lead: [0, P.LEAD], lead2: [0, P.VIBRATO], arp: [1, 'arp'], bass: [2, F(6)], kick: [3, P.TOM], snare: [3, P.SNARE], hat: [3, P.HIHAT] },
  sms: { lead: [0, P.LEAD], lead2: [0, P.VIBRATO], arp: [1, 'arp'], bass: [2, P.BASS], kick: [3, P.TOM], snare: [3, P.SNARE], hat: [3, P.HIHAT] },
  msxmusic: {
    lead: [3, F(M.LEAD)], lead2: [3, F(M.BRASS)], echo: [0, P.LEAD], arp: [1, 'arp'], bass: [4, F(M.BASS)], pad: [5, F(M.STRINGS)],
    chord: [[6, 7, 8], F(M.PIANO)], kick: [9, F(M.KICK)], snare: [10, F(M.SNARE)], hat: [11, F(M.HIHAT)],
  },
  genesis: {
    lead: [0, F(M.LEAD)], lead2: [0, F(M.BRASS)], bass: [1, F(M.SYNBASS)], pad: [2, F(M.STRINGS)], chord: [[3, 4], F(M.EPIANO)],
    kick: [5, F(M.KICK)], arp: [6, 'arp'], snare: [9, P.SNARE], hat: [9, P.HIHAT],
  },
  // (its own SSG arpeggios: instruments 2 and 3; sample drums 8-15)
  neogeo: {
    lead: [3, F(M.LEAD)], lead2: [3, F(M.BRASS)], echo: [0, P.LEAD], arp: [1, 'arp'], arpMaj: 2, arpMin: 3, bass: [4, F(M.SYNBASS)], pad: [5, F(M.STRINGS)],
    chord: [[6], F(M.EPIANO)], bell: [13, 15], kick: [7, 8], snare: [8, 9], hat: [9, 11],
  },
  soundblaster: {
    lead: [0, M.LEAD], lead2: [0, M.BRASS], bass: [1, M.BASS], pad: [2, M.STRINGS], chord: [[3, 4, 5], M.PIANO], bell: [6, M.BELL],
    kick: [7, M.KICK], snare: [8, M.SNARE], hat: [8, M.HIHAT],
  },
};
const CHORDS = [['A2', [0, 3, 7]], ['F2', [0, 4, 7]], ['C3', [0, 4, 7]], ['G2', [0, 4, 7]]];
const TUNE = [['E4', 0], ['A4', 4], ['C5', 8], ['B4', 12], ['A4', 14], ['F4', 16], ['A4', 20], ['C5', 24], ['D5', 28],
  ['E5', 32], ['D5', 36], ['C5', 40], ['G4', 44], ['B4', 48], ['D5', 52], ['B4', 56], ['G4', 60]];
const TUNE2 = [['A4', 0], ['C5', 2], ['E5', 4], ['A5', 8], ['G5', 12], ['F5', 16], ['E5', 20], ['C5', 24], ['A4', 28],
  ['G4', 32], ['C5', 36], ['E5', 40], ['G5', 44], ['F5', 48], ['D5', 52], ['B4', 56], ['D5', 60]];

for (const [id, a] of Object.entries(ARRANGE)) {
  const sys = systemById(id), s = sys.newSong();
  // (16 letters at most)
  s.name = { nes: 'NES DEMO', gb: 'GAME BOY DEMO', sms: 'SMS DEMO', msxmusic: 'MSX-MUSIC DEMO', genesis: 'MEGA DRIVE DEMO', neogeo: 'NEO GEO DEMO', soundblaster: 'SB DEMO' }[id] || `${id.toUpperCase()} DEMO`.slice(0, 16);
  s.speed = 6;
  s.patlen = 64;
  const put = (p, r, [v, ins], note) => s.setCell(p, r, v, { note, ins, vol: null, fx: null, param: 0 });
  function rhythm(p, { arps = true, pad = false } = {}) {
    CHORDS.forEach(([root, iv], bar) => {
      const r0 = bar * 16, b = n(root);
      for (let k = 0; k < 16; k += 2) put(p, r0 + k, a.bass, k % 4 ? b + 12 : b);
      if (arps && a.arp) put(p, r0, [a.arp[0], iv[1] === 3 ? a.arpMin ?? P.ARPMIN : a.arpMaj ?? P.ARPMAJ], b + 24);
      if (arps && a.chord) a.chord[0].forEach((v, k) => { for (const r of [0, 6, 12]) put(p, r0 + r, [v, a.chord[1]], b + 12 + iv[k]); });
      if (pad && a.pad) put(p, r0, a.pad, b + 12);
      for (let k = 0; k < 16; k += 4) put(p, r0 + k, k % 8 ? a.snare : a.kick, k % 8 ? n('C4') : n('C3'));
      for (let k = 2; k < 16; k += 4) put(p, r0 + k, a.hat, n('C5'));
    });
  }
  rhythm(0, { arps: false });
  rhythm(1);
  rhythm(2, { pad: true });
  rhythm(3, { pad: true });
  for (const [note, r] of TUNE) put(1, r, a.lead, n(note));
  for (const [note, r] of TUNE) put(2, r, a.lead2, n(note));
  for (const [note, r] of TUNE2) put(3, r, a.lead, n(note));
  if (a.echo) for (const [note, r] of TUNE2) if (r + 2 < 64) put(3, r + 2, a.echo, n(note) - 12);
  if (a.bell) for (const [note, r] of TUNE2) if (r % 8 === 0) put(3, r + 2, a.bell, n(note) - 12);
  [0, 1, 2, 1, 3, 2].forEach((p, k) => s.setOrder(k, p));
  s.length = 6;
  s.loop = 1;
  const file = `demo.${sys.fileExt}`;
  writeFileSync(new URL(`../web/songs/${file}`, import.meta.url), s.toFile());
  console.log(`web/songs/${file} written`);
}
