// PC Engine songs: six voices (A-F) on the HuC6280, every one a wavetable
// voice. A song keeps the MSXTRACK song layout (mtk.js), so the windows and
// the engine read it the same way: voices A-C are stored where the MSX keeps
// its PSG voices, D-F where it keeps the SCC's first three; all six play the
// wavetable instruments (ids SCCINS + 1..15) and waveforms of the SCC's banks.
// Files are .PTK: a .MTK file with "PCETRK" in place of "MSXTRK".
import {
  Song, SCCINS, SCCIBASE, NINS, INSSZ, I_LEN, I_SPEED, I_NAME, I_STEPS, STEPSZ, I_LOOP,
  FX2BASE, SCCPBASE, SCCPSIZE, SCCROW, MAXPAT, ROWS, SMPBASE, TOTAL, STEPS,
} from '../../mtk.js';
import { sccDefaults } from '../../sccdefaults.js';

export const PCE_VOICES = 6;
export const PCE_MAGIC = 'PCETRK';
const MSX_MAGIC = 'MSXTRK';

export class PceSong extends Song {
  clone() { return new PceSong(this.data); }

  // every voice: one effect column, the wavetable instruments
  getCell(pat, row, ch) {
    const o = this.cellOffset(pat, row, ch), d = this.data;
    const flags = d[o + 2], i = d[o + 1] >> 4;
    return {
      note: d[o],
      ins: i ? SCCINS + i : 0,
      vol: flags & 0x80 ? d[o + 1] & 15 : null,
      fx: flags & 0x40 ? flags & 15 : null,
      param: d[o + 3],
    };
  }
  setCell(pat, row, ch, c) {
    const { fx2, param2, ...cell } = c;      // (no second effect column)
    super.setCell(pat, row, ch, cell);
  }
  getFx2() { return { fx: null, param: 0 }; }
  setFx2() {}

  // the effects of a row in the order the player applies them: A to F
  rowEffects(pat, r) {
    const out = [];
    for (let v = 0; v < PCE_VOICES; v++) out.push(this.getCell(pat, r, v));
    return out;
  }

  compacted() {
    const s = super.compacted();
    return new PceSong(s.data);
  }

  // (the MSX's SCC: not a PC Engine thing)
  usesScc() { return false; }

  // the .PTK file: the instruments and waveforms always go with it
  toFile() {
    const b = this.toMTK({ sounds: true });
    for (let i = 0; i < 6; i++) b[i] = PCE_MAGIC.charCodeAt(i);
    return b;
  }

  static isFile(b) { return b.length >= 6 && String.fromCharCode(...b.subarray(0, 6)) === PCE_MAGIC; }

  static fromFile(bytes) {
    const b = new Uint8Array(bytes);
    if (!PceSong.isFile(b)) throw new Error('Not a PC Engine song (.PTK) file');
    const m = b.slice();
    for (let i = 0; i < 6; i++) m[i] = MSX_MAGIC.charCodeAt(i);
    let s;
    try { s = Song.fromMTK(m); } catch (err) { throw new Error(err.message.replace('.MTK', '.PTK').replace('MSXTRACK song', 'PC Engine song')); }
    const p = new PceSong(s.data);
    // the same safety fixes as for the MSX's instruments
    for (let i = 1; i < NINS; i++) {
      const o = p.insOffset(SCCINS + i), d = p.data;
      d[o + I_LEN] = Math.min(16, Math.max(1, d[o + I_LEN]));
      if (!d[o + I_SPEED]) d[o + I_SPEED] = 1;
    }
    scrub(p.data);
    // (the first bank is not the PC Engine's: as its files keep it, empty)
    for (let i = 1; i < NINS; i++) { const o = p.insOffset(i); p.data.fill(0, o, o + INSSZ); }
    return p;
  }
}

// what a .PTK cannot hold but the MSX layout can (from a hand-made or
// renamed file): it would play while no window shows it, so it goes
function scrub(d) {
  d.fill(0, FX2BASE, SCCPBASE);                    // the second effect column
  for (let p = 0; p < MAXPAT; p++) {               // the MSX's SCC voices G and H
    for (let r = 0; r < ROWS; r++) { const o = SCCPBASE + p * SCCPSIZE + r * SCCROW; d.fill(0, o + 12, o + SCCROW); }
  }
  d.fill(0, SMPBASE, TOTAL);                       // sample drums
  for (let i = 1; i < NINS; i++) {                 // the AY's envelope flag
    const o = SCCIBASE + i * INSSZ + I_STEPS;
    for (let k = 0; k < STEPS; k++) d[o + k * STEPSZ + 4] &= ~4;
  }
}

// drums for the noise voices (E and F) and a kick, in place of the last
// three starting sounds: [name, speed, loop, steps: [volume, arp, sweep, wave or noise, flags]]
const N = 2, T = 1;
const DRUMS = [
  ['KICK', 1, 255, [[15, 0, 0, 0, T], [15, 0, 40, 0, T], [13, 0, 40, 0, T], [10, 0, 40, 0, T], [6, 0, 40, 0, T], [2, 0, 40, 0, T]]],
  ['SNARE', 1, 255, [[15, 0, 0, 24, N], [13, 0, 0, 22, N], [10, 0, 0, 22, N], [7, 0, 0, 22, N], [4, 0, 0, 22, N], [2, 0, 0, 22, N]]],
  ['HIHAT', 1, 255, [[12, 0, 0, 31, N], [7, 0, 0, 31, N], [3, 0, 0, 31, N]]],
];

// a new song: the wavetable starting sounds, three drums, a pattern of rows
export function newPceSong() {
  const s = new PceSong();
  const d = s.data;
  d[0] = 6; d[1] = 64; d[2] = 1;                   // speed, steps, length
  sccDefaults(s);
  DRUMS.forEach(([name, speed, loop, steps], k) => {
    const o = SCCIBASE + (NINS - DRUMS.length + k) * INSSZ;
    d.fill(0, o, o + INSSZ);
    d[o + I_LEN] = steps.length; d[o + I_LOOP] = loop; d[o + I_SPEED] = speed;
    for (let j = 0; j < 8; j++) d[o + I_NAME + j] = j < name.length ? name.charCodeAt(j) : 32;
    steps.forEach((st, j) => st.forEach((v, f) => { d[o + I_STEPS + j * STEPSZ + f] = v & 255; }));
  });
  return s;
}

