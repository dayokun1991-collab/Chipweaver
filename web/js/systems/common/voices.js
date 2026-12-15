// What the systems after the MSX and the PC Engine share: their songs keep
// the MSXTRACK layout (mtk.js) with a system's own file magic, so every
// window and the engine work on them unchanged. A system maps its voices on
// the layout's pattern areas: voices 0-2 where the MSX keeps its PSG voices,
// 3-7 where it keeps the SCC's, 8-15 in an extra area (systems with more than
// 8 voices). Each voice plays the instruments of one of the two banks (the
// first: ids 1-15, the second: SCCINS + 1-15).
//
// The engine plays every voice the same way; after each frame voices() says
// what each one plays: a period (frequency = PSG_HZ / period, as on the MSX
// PSG), a volume 0-15, tone and noise flags, the step's 0-31 byte (noise,
// waveform, duty or FM sound by chip) and a count of the notes started. A
// system's driver (common/driver.js) turns that into its chips' register
// writes, for the live player and the VGM export alike.
import {
  Song, SCCINS, SCCIBASE, S_INSTR, INSSZ, NINS, I_LEN, I_SPEED, I_SHAPE, TOTAL, XTOTAL, XPBASE, XPSIZE, XROW, NXV,
  FX2BASE, SCCPBASE, SCCPSIZE, SCCROW, MAXPAT, ROWS, SMPBASE, STEPS, STEPSZ, I_STEPS, ROWSZ, PATBASE, PATSIZE, SCCWBASE,
} from '../../mtk.js';
import { Engine, newChannel } from '../../engine.js';
import { notetab } from '../../tables.js';

export const PSG_HZ = 3579545 / 32;            // the engine's periods: frequency = PSG_HZ / period
// a period as a fraction: a note's own (whole) period is the note in tune, so a
// chip with finer periods than the PSG rounds once, from the note itself
const NOTE_OF = new Map();
for (let m = notetab.length - 1; m >= 1; m--) if (notetab[m]) NOTE_OF.set(notetab[m], m);
export const exactPer = (per) => (NOTE_OF.has(per) ? PSG_HZ / (440 * 2 ** ((NOTE_OF.get(per) - 46) / 12)) : per);
export const periodHz = (per) => PSG_HZ / Math.max(1, per);
const MSX_MAGIC = 'MSXTRK';

// the bank of instruments a voice plays: 0 (ids 1-15) or SCCINS (ids SCCINS + 1-15)
const bankAddr = (bank) => (bank ? SCCIBASE : S_INSTR);

// A system's song class.
//   magic: 6 letters at the start of its files ("ZXSTRK"); voices: how many;
//   banks: [0 | SCCINS] per voice; fx2: voices 0-2 have the second effect
//   column; accept: other magics it opens (the MSX's, for the AY machines);
//   keep: { samples, env } what its instruments may use (else cleared)
export function songClass({ magic, kind, voices, banks, fx2 = false, accept = [], keep = {} }) {
  const big = voices > 8;
  class VSong extends Song {
    static SIZE = big ? XTOTAL : TOTAL;
    static MAGIC = magic;

    cellOffset(pat, row, ch) {
      if (ch < 8) return super.cellOffset(pat, row, ch);
      return XPBASE + pat * XPSIZE + row * XROW + (ch - 8) * 4;
    }
    getCell(pat, row, ch) {
      const o = this.cellOffset(pat, row, ch), d = this.data;
      const flags = d[o + 2], i = d[o + 1] >> 4;
      const c = {
        note: d[o],
        ins: i ? banks[ch] + i : 0,
        vol: flags & 0x80 ? d[o + 1] & 15 : null,
        fx: flags & 0x40 ? flags & 15 : null,
        param: d[o + 3],
      };
      if (fx2 && ch < 3) { const f = this.getFx2(pat, row, ch); c.fx2 = f.fx; c.param2 = f.param; }
      return c;
    }
    setCell(pat, row, ch, c) {
      if (!fx2 || ch >= 3) { const { fx2: _f, param2: _p, ...cell } = c; c = cell; }
      super.setCell(pat, row, ch, c);
    }
    getFx2(pat, row, ch) { return fx2 ? super.getFx2(pat, row, ch) : { fx: null, param: 0 }; }
    setFx2(pat, row, ch, fx, param) { if (fx2) super.setFx2(pat, row, ch, fx, param); }

    // the effects of a row in the order the engine applies them: the cells
    // of voices 0-2, their second effect column, then the other voices
    rowEffects(pat, r) {
      const out = [];
      for (let v = 0; v < Math.min(3, voices); v++) out.push(this.getCell(pat, r, v));
      if (fx2) for (let v = 0; v < 3; v++) out.push(this.getFx2(pat, r, v));
      for (let v = 3; v < voices; v++) out.push(this.getCell(pat, r, v));
      return out;
    }
    // (the MSX's SCC: not a thing here)
    usesScc() { return false; }

    // the file: the instruments and sounds of both banks always go with it
    toFile() {
      const b = this.toMTK({ sounds: true });
      for (let i = 0; i < 6; i++) b[i] = magic.charCodeAt(i);
      return b;
    }
    static isFile(b) { return b.length >= 6 && String.fromCharCode(...b.subarray(0, 6)) === magic; }
    static fromFile(bytes) {
      const b = new Uint8Array(bytes), head = b.length >= 6 ? String.fromCharCode(...b.subarray(0, 6)) : '';
      if (head !== magic && !accept.includes(head)) throw new Error(`Not ${/^(A|E|I|O|U|MSX|NES)/.test(kind) ? 'an' : 'a'} ${kind} file`);
      const m = b.slice();
      for (let i = 0; i < 6; i++) m[i] = MSX_MAGIC.charCodeAt(i);
      let s;
      try { s = this.fromMTK(m); } catch (err) {
        // (the magic is right here, so "not a song" means it is cut short)
        throw new Error(/^Not a /.test(err.message) ? `The ${kind} file is damaged (cut short)`
          : err.message.replace('.MTK file', `${kind} file`).replace('.MTK version', 'version'));
      }
      // the same safety fixes as for the first bank's instruments
      const d = s.data;
      for (let i = 1; i < NINS; i++) {
        const o = SCCIBASE + i * INSSZ;
        d[o + I_LEN] = Math.min(16, Math.max(1, d[o + I_LEN]));
        if (!d[o + I_SPEED]) d[o + I_SPEED] = 1;
      }
      scrub(d, { voices, fx2, bank2: banks.includes(SCCINS), ...keep });
      return s;
    }
  }
  return VSong;
}

// what the layout can hold but this system cannot play (a renamed or
// hand-made file, or an MSX song opened as one): it would play unseen
function scrub(d, { voices, fx2, bank2, samples = false, env = false, sounds = false }) {
  if (!fx2) d.fill(0, FX2BASE, SCCPBASE);
  // the second bank's instruments, and the waveforms (FM sounds: kept)
  if (!bank2) d.fill(0, SCCIBASE, sounds ? SCCWBASE : SMPBASE);
  for (let p = 0; p < MAXPAT; p++) {
    for (let r = 0; r < ROWS; r++) {
      if (voices < 3) { const o = PATBASE + p * PATSIZE + r * ROWSZ; d.fill(0, o + voices * 4, o + ROWSZ); }
      const o = SCCPBASE + p * SCCPSIZE + r * SCCROW;
      d.fill(0, o + Math.max(0, Math.min(5, voices - 3)) * 4, o + SCCROW);
      if (d.length > TOTAL) { const x = XPBASE + p * XPSIZE + r * XROW; d.fill(0, x + Math.max(0, voices - 8) * 4, x + XROW); }
    }
  }
  if (!samples) {
    d.fill(0, SMPBASE, TOTAL);
    for (const base of [S_INSTR, SCCIBASE]) for (let i = 1; i < NINS; i++) d[base + i * INSSZ + I_SHAPE] &= 15;
  }
  if (!env) {                                     // the AY's envelope flag
    for (const base of [S_INSTR, SCCIBASE]) {
      for (let i = 1; i < NINS; i++) {
        const o = base + i * INSSZ + I_STEPS;
        for (let k = 0; k < STEPS; k++) d[o + k * STEPSZ + 4] &= ~4;
      }
    }
  }
}

// A system's engine: the MSXTRACK engine with `voices` voices, each with its
// instrument bank. sampleVoices: voices that play the instruments' sample
// drums through the chip (NES DPCM, Mega Drive DAC): c.smp is the sample
// number (0: none) and c.smpTrig counts the starts.
export function engineClass({ voices, banks, sampleVoices = [], fx2 = false }) {
  return class VEngine extends Engine {
    get voiceList() { return this._list; }
    voice(v) { return this._list[v] ?? this.ch[0]; }

    resetChans() {
      // the note counters go on counting (a driver sees a note started again
      // as a new note, also when playing starts again with no frame between)
      const counts = (this._list || []).map((c) => [c.trig | 0, c.smpTrig | 0]);
      super.resetChans();
      const old = this.xch || [];
      this.xch = Array.from({ length: NXV }, (_, k) => { const c = newChannel(); c.mute = old[k]?.mute || 0; return c; });
      this._list = [...this.ch, ...this.scc, ...this.xch].slice(0, voices);
      this._list.forEach((c, v) => { c.bank = bankAddr(banks[v]); this.setInstr(c, 1); [c.trig, c.smpTrig] = counts[v] || [0, 0]; });
      this.noFx2 = !fx2;                 // (a second effect column this system does not have: not played)
    }

    // the voices it has (the cells of voices it does not have are not played),
    // then the extra voices (8-15): their cells after the SCC area's
    sccRow() {
      let a = SCCPBASE + this.curPat * SCCPSIZE + this.dispRow * SCCROW;
      this.withScc(() => { for (const c of this.scc.slice(0, Math.max(0, voices - 3))) { this.processCell(c, a); a += 4; } });
      if (voices <= 8) return;
      a = XPBASE + this.curPat * XPSIZE + this.dispRow * XROW;
      for (const c of this.xch.slice(0, voices - 8)) { this.processCell(c, a); a += 4; }
    }
    sccTicks() {
      super.sccTicks();
      for (const c of this.xch.slice(0, Math.max(0, voices - 8))) this.chanTick(c);
    }

    // sample drums: only on the voices that play them through the chip
    smpNote(c) {
      const v = this._list.indexOf(c);
      if (!sampleVoices.includes(v)) return;
      const k = this.data[c.insOff + I_SHAPE] >> 4;
      const len = k ? this.data[SMPBASE + k * 2] | (this.data[SMPBASE + k * 2 + 1] << 8) : 0;
      c.smp = len ? k : 0;
      c.smpTrig = ((c.smpTrig | 0) + 1) & 0xffff;
    }

    // what each voice plays this frame
    voices() {
      return this._list.map((c) => ({
        per: c.opl, vol: c.mute ? 0 : Math.min(15, c.ovol), env: !!c.oenv,
        tone: c.omix & 1, noise: (c.omix >> 1) & 1, byte: c.onoi & 31,
        active: c.active, mute: c.mute, trig: c.trig | 0, note: c.note,
        smp: c.smp | 0, smpTrig: c.smpTrig | 0,
      }));
    }
  };
}

// the voices' instrument numbers (for levels): the slot in its bank
export const insNumber = (c) => Math.round((c.insOff - (c.bank ?? S_INSTR)) / INSSZ);

// starting sounds: [name, speed, loop, steps: [volume, arp, sweep, byte, flags]]
// into a bank (0 or SCCINS) from instrument 1 on
export function putInstruments(song, bank, list, first = 1) {
  const d = song.data;
  list.forEach(([name, speed, loop, steps], k) => {
    const o = song.insOffset(bank + first + k);
    d.fill(0, o, o + INSSZ);
    d[o + 0] = steps.length; d[o + 1] = loop; d[o + 2] = speed;
    for (let j = 0; j < 8; j++) d[o + 8 + j] = j < name.length ? name.charCodeAt(j) : 32;
    steps.forEach((st, j) => st.forEach((v, f) => { d[o + I_STEPS + j * STEPSZ + f] = v & 255; }));
  });
}
export { SCCINS };
