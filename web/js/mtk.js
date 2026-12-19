// MSXTRACK song model. The bytes are laid out exactly like the MSX
// tracker's memory, so the engine port can read them the same way and
// .MTK files round-trip byte for byte.

export const NOTE_OFF = 97;
export const ROWS = 64;          // pattern storage is always 64 rows
export const ROWSZ = 12;         // 3 channels x 4 bytes
export const PATSIZE = ROWS * ROWSZ;
export const MAXPAT = 64;
export const ORDMAX = 128;
export const NINS = 16;
export const INSSZ = 96;
export const STEPS = 16;

// song block offsets (identical to the tracker's SONGDATA)
export const S_SPEED = 0, S_PATLEN = 1, S_LEN = 2, S_LOOP = 3, S_NAME = 4;
export const S_ORDERS = 32;
export const S_INSTR = 160;
export const SONGBLK = 1696;
export const PATBASE = SONGBLK;
export const BASE_TOTAL = SONGBLK + MAXPAT * PATSIZE;   // what the MSX tracker holds

// ---- extensions (Chipweaver and the MTKPLAY replayer) ----
// stored in the .MTK file after the patterns, in an "MTKX" trailer that the
// cartridge tracker ignores. In memory they follow the patterns:
export const S_GROOVE = 20;                 // song block: groove length 0-8, then ticks per row
export const FX2BASE = BASE_TOTAL;          // second effect column: per pattern 64 rows x 3 x (cmd|40h, param)
export const FX2ROW = 6, FX2SIZE = ROWS * FX2ROW;
export const NSCC = 5;                      // Konami SCC voices D-H
export const NVOICES = 3 + NSCC;            // voices 0-2 PSG (A-C), 3-7 SCC (D-H)
export const SCCINS = 16;                   // SCC instrument k is instrument id SCCINS + k in the Song API
export const SCCROW = NSCC * 4, SCCPSIZE = ROWS * SCCROW;
export const SCCPBASE = FX2BASE + MAXPAT * FX2SIZE;          // SCC patterns
export const SCCIBASE = SCCPBASE + MAXPAT * SCCPSIZE;        // SCC instruments (16 x 96, slot 0 unused)
export const NWAVES = 32, WAVESZ = 32;
export const SCCWBASE = SCCIBASE + NINS * INSSZ;             // SCC waveforms (signed bytes)
export const NSMP = 16, SMPMAX = 4096;                       // sample drums 1-15, up to 4096 4-bit samples
export const SMPBASE = SCCWBASE + NWAVES * WAVESZ;           // lengths: 16 x 2 bytes, then 15 x 2048 bytes
export const SMPDATA = SMPBASE + NSMP * 2;
export const TOTAL = SMPDATA + NSMP * (SMPMAX / 2);
// the per-pattern areas: what copying or clearing a pattern must touch
export const PAT_AREAS = [[PATBASE, PATSIZE], [FX2BASE, FX2SIZE], [SCCPBASE, SCCPSIZE]];
// systems with more than 8 voices (systems/common): voices 9-16 in an extra
// pattern area after the samples ("XPAT" chunk in the file)
export const NXV = 8, XROW = NXV * 4, XPSIZE = ROWS * XROW;
export const XPBASE = TOTAL;
export const XTOTAL = XPBASE + MAXPAT * XPSIZE;
export const XPAT_AREAS = [...PAT_AREAS, [XPBASE, XPSIZE]];

// instrument offsets
export const I_LEN = 0, I_LOOP = 1, I_SPEED = 2, I_SHAPE = 3, I_EMODE = 4,
  I_EPERL = 5, I_EPERH = 6, I_NEXT = 7, I_NAME = 8, I_STEPS = 16, STEPSZ = 5;
// step flags: 1 tone, 2 noise, 4 hardware envelope, 8 fine pitch (the sweep
// byte is a fixed offset, not added up). Instrument byte 3 (shape): the high
// nibble picks a sample drum.

const MAGIC = [77, 83, 88, 84, 82, 75]; // "MSXTRK"
const XMAGIC = 'MTKX';
const NAMES = ['C-', 'C#', 'D-', 'D#', 'E-', 'F-', 'F#', 'G-', 'G#', 'A-', 'A#', 'B-'];

export function noteName(n) {
  if (!n) return '---';
  if (n >= NOTE_OFF) return '===';
  return NAMES[(n - 1) % 12] + (Math.floor((n - 1) / 12) + 1);
}

export class Song {
  // (a system with more voices has a larger song: static SIZE, patAreas)
  static SIZE = TOTAL;
  constructor(bytes) {
    const size = this.constructor.SIZE;
    this.data = new Uint8Array(size);
    if (bytes) this.data.set(bytes.subarray(0, size));
  }
  get patAreas() { return this.data.length > TOTAL ? XPAT_AREAS : PAT_AREAS; }

  clone() { return new this.constructor(this.data); }

  // ---- settings ----
  get speed() { return this.data[S_SPEED]; }
  set speed(v) { this.data[S_SPEED] = clamp(v, 1, 31); }
  get patlen() { return this.data[S_PATLEN]; }
  set patlen(v) { this.data[S_PATLEN] = clamp(v, 1, 64); }
  get length() { return this.data[S_LEN]; }
  set length(v) {
    this.data[S_LEN] = clamp(v, 1, ORDMAX);
    if (this.loop >= this.length) this.loop = 0;
  }
  get loop() { return this.data[S_LOOP]; }
  set loop(v) { this.data[S_LOOP] = clamp(v, 0, this.length - 1); }
  get name() { return readText(this.data, S_NAME, 16); }
  set name(s) { writeText(this.data, S_NAME, 16, s.toUpperCase()); }

  order(pos) { return this.data[S_ORDERS + pos]; }
  setOrder(pos, pat) { this.data[S_ORDERS + pos] = clamp(pat, 0, MAXPAT - 1); }

  insertOrder(pos, pat) {
    if (this.length >= ORDMAX) return false;
    const o = this.data;
    for (let i = ORDMAX - 1; i > pos; i--) o[S_ORDERS + i] = o[S_ORDERS + i - 1];
    o[S_ORDERS + pos] = pat;
    o[S_LEN]++;
    if (pos <= o[S_LOOP] && pos < o[S_LEN] - 1) o[S_LOOP]++;   // the loop keeps its pattern
    return true;
  }

  deleteOrder(pos) {
    if (this.length < 2) return false;
    const o = this.data;
    for (let i = pos; i < ORDMAX - 1; i++) o[S_ORDERS + i] = o[S_ORDERS + i + 1];
    o[S_LEN]--;
    if (pos < o[S_LOOP]) o[S_LOOP]--;                         // the loop keeps its pattern
    if (this.loop >= this.length) this.loop = 0;
    return true;
  }

  // ---- patterns ----
  // voice ch 0-2: the PSG pattern; 3-7: the SCC pattern (its instruments
  // are ids SCCINS + 1..15 here)
  cellOffset(pat, row, ch) {
    return ch < 3 ? PATBASE + pat * PATSIZE + row * ROWSZ + ch * 4 : SCCPBASE + pat * SCCPSIZE + row * SCCROW + (ch - 3) * 4;
  }

  getCell(pat, row, ch) {
    const o = this.cellOffset(pat, row, ch), d = this.data;
    const flags = d[o + 2], i = d[o + 1] >> 4;
    return {
      note: d[o],
      ins: i && ch >= 3 ? SCCINS + i : i,
      vol: flags & 0x80 ? d[o + 1] & 15 : null,
      fx: flags & 0x40 ? flags & 15 : null,
      param: d[o + 3],
      // the second effect column goes with the cell when it is moved or copied
      ...(ch < 3 ? { fx2: this.getFx2(pat, row, ch).fx, param2: this.getFx2(pat, row, ch).param } : {}),
    };
  }

  // a cell with fx2 also sets the second effect column (null clears it);
  // without fx2 that column is left as it is
  setCell(pat, row, ch, c) {
    const o = this.cellOffset(pat, row, ch), d = this.data;
    d[o] = c.note;
    d[o + 1] = ((c.ins & 15) << 4) | (c.vol ?? 0);
    d[o + 2] = (c.vol != null ? 0x80 : 0) | (c.fx != null ? 0x40 | c.fx : 0);
    d[o + 3] = c.fx != null ? c.param : 0;
    if ('fx2' in c) this.setFx2(pat, row, ch, c.fx2 ?? null, c.param2 ?? 0);
  }

  patternEmpty(p) {
    for (const [base, size] of this.patAreas) {
      const o = base + p * size;
      for (let i = 0; i < size; i++) if (this.data[o + i]) return false;
    }
    return true;
  }

  // ---- second effect column ----
  fx2Offset(pat, row, ch) { return FX2BASE + pat * FX2SIZE + row * FX2ROW + ch * 2; }
  getFx2(pat, row, ch) {
    if (ch >= 3) return { fx: null, param: 0 };     // the SCC voices have one effect column
    const o = this.fx2Offset(pat, row, ch), d = this.data;
    return d[o] & 0x40 ? { fx: d[o] & 15, param: d[o + 1] } : { fx: null, param: 0 };
  }
  setFx2(pat, row, ch, fx, param) {
    if (ch >= 3) return;
    const o = this.fx2Offset(pat, row, ch);
    this.data[o] = fx != null ? 0x40 | fx : 0;
    this.data[o + 1] = fx != null ? param : 0;
  }

  // the effects of a row in the order the player applies them: the cells of
  // A-C, then their second effect column, then the SCC voices D-H (so of two
  // Fxx on a row, the last one in this order wins)
  rowEffects(pat, r, scc = this.usesScc()) {
    const out = [];
    for (let v = 0; v < 3; v++) out.push(this.getCell(pat, r, v));
    for (let v = 0; v < 3; v++) out.push(this.getFx2(pat, r, v));
    if (scc) for (let v = 3; v < 8; v++) out.push(this.getCell(pat, r, v));
    return out;
  }

  // frames the song takes once through its playlist, as the player plays it:
  // the groove or speed, Fxx speed changes, Dxx and Bxx jumps; it has gone
  // round when it goes past the end or jumps back (as the exports count it)
  playFrames() {
    const g = this.groove, scc = this.usesScc();
    let speed = this.speed, grvOff = false, gp = 0, frames = 0, pos = 0, start = 0;
    for (let guard = 0; guard < 256 && pos < this.length; guard++) {
      const pat = this.order(pos);
      let jump = -1, brk = -1;
      for (let r = start; r < this.patlen; r++) {
        for (const f of this.rowEffects(pat, r, scc)) {
          if (f.fx === 0xf && f.param) { speed = f.param; grvOff = true; }
          else if (f.fx === 0xd) brk = f.param;
          else if (f.fx === 0xb) jump = f.param;
        }
        if (!grvOff && g.length) { frames += g[gp] || speed; gp = (gp + 1) % g.length; } else frames += speed;
        if (jump >= 0 || brk >= 0) break;
      }
      start = brk >= 0 && brk < this.patlen ? brk : 0;
      const next = jump >= 0 ? jump : pos + 1;
      if (next >= this.length || next <= pos) break;
      pos = next;
    }
    return frames;
  }

  // average frames per row: the groove's, else the speed
  get rowTicks() { const g = this.groove; return g.length ? g.reduce((a, b) => a + b, 0) / g.length : this.speed; }

  // ---- groove (swing): ticks per row, taking turns ----
  get groove() {
    const d = this.data, n = Math.min(8, d[S_GROOVE]);
    return Array.from({ length: n }, (_, i) => d[S_GROOVE + 1 + i]);
  }
  set groove(list) {
    const d = this.data;
    d.fill(0, S_GROOVE, S_GROOVE + 9);
    const l = list.slice(0, 8).map((v) => clamp(v, 1, 31));
    d[S_GROOVE] = l.length;
    l.forEach((v, i) => { d[S_GROOVE + 1 + i] = v; });
  }

  usedInSong(p) {
    for (let i = 0; i < this.length; i++) if (this.order(i) === p) return true;
    return false;
  }

  freePattern() {
    for (let p = 0; p < MAXPAT; p++) if (!this.usedInSong(p) && this.patternEmpty(p)) return p;
    return -1;
  }

  copyPattern(from, to) {
    for (const [b, z] of this.patAreas) this.data.copyWithin(b + to * z, b + from * z, b + (from + 1) * z);
  }
  clearPattern(p) {
    for (const [b, z] of this.patAreas) this.data.fill(0, b + p * z, b + (p + 1) * z);
  }

  // highest pattern in use + 1 (what a save stores), like the tracker
  usedPatterns() {
    let n = 1;
    for (let i = 0; i < this.length; i++) n = Math.max(n, this.order(i) + 1);
    for (let p = MAXPAT - 1; p >= n; p--) if (!this.patternEmpty(p)) return p + 1;
    return n;
  }

  // a copy holding only the patterns the playlist plays, numbered 0, 1, 2…
  // in order of first use (same sound, smallest file)
  compacted() {
    const out = new this.constructor(this.data.subarray(0, SONGBLK)), map = new Map();
    out.data.set(this.data.subarray(SCCIBASE, TOTAL), SCCIBASE);   // SCC instruments, waves, samples
    for (let i = 0; i < this.length; i++) {
      const p = this.order(i);
      if (!map.has(p)) { map.set(p, map.size); out.copyFrom(this, p, map.get(p)); }
      out.data[S_ORDERS + i] = map.get(p);
    }
    return out;
  }

  copyFrom(other, from, to) {
    for (const [b, z] of this.patAreas) this.data.set(other.data.subarray(b + from * z, b + (from + 1) * z), b + to * z);
  }

  // ---- instruments ----
  insOffset(i) { return i < SCCINS ? S_INSTR + i * INSSZ : SCCIBASE + (i - SCCINS) * INSSZ; }
  insName(i) { return readText(this.data, this.insOffset(i) + I_NAME, 8); }
  setInsName(i, s) { writeText(this.data, this.insOffset(i) + I_NAME, 8, s.toUpperCase()); }
  insByte(i, off) { return this.data[this.insOffset(i) + off]; }
  setInsByte(i, off, v) { this.data[this.insOffset(i) + off] = v & 255; }
  // change an instrument's step count: new steps start as a copy of the last
  // one (unless they still hold something from before); a loop point past
  // the end becomes "none"
  setInsLen(i, len) {
    const old = this.insByte(i, I_LEN) || 1;
    this.setInsByte(i, I_LEN, len);
    for (let k = old; k < len; k++) {
      if ([0, 1, 2, 3, 4].some((f) => this.stepByte(i, k, f))) continue;
      for (let f = 0; f < STEPSZ; f++) this.setStepByte(i, k, f, this.stepByte(i, old - 1, f));
    }
    if (this.insByte(i, I_LOOP) < 255 && this.insByte(i, I_LOOP) >= len) this.setInsByte(i, I_LOOP, 255);
  }
  stepByte(i, step, field) { return this.data[this.insOffset(i) + I_STEPS + step * STEPSZ + field]; }
  setStepByte(i, step, field, v) { this.data[this.insOffset(i) + I_STEPS + step * STEPSZ + field] = v & 255; }

  // ---- files ----
  // sounds: also keep SCC instruments and waveforms that no note plays yet
  // (for saving; a cartridge only needs what is played)
  toMTK({ sounds = false } = {}) {
    const n = this.usedPatterns();
    const ext = this.extChunks(n, sounds);
    const extLen = ext.length ? 4 + 8 + ext.reduce((a, c) => a + 8 + c.data.length, 0) : 0;
    const out = new Uint8Array(8 + SONGBLK + n * PATSIZE + extLen);
    out.set(MAGIC, 0);
    out[6] = 1;
    out[7] = n;
    out.set(this.data.subarray(0, SONGBLK + n * PATSIZE), 8);
    let o = 8 + SONGBLK + n * PATSIZE;
    if (ext.length) {
      for (let i = 0; i < 4; i++) out[o++] = XMAGIC.charCodeAt(i);
      for (const c of ext) {
        for (let i = 0; i < 4; i++) out[o++] = c.id.charCodeAt(i);
        const L = c.data.length;
        out[o++] = L & 255; out[o++] = (L >> 8) & 255; out[o++] = (L >> 16) & 255; out[o++] = 0;
        out.set(c.data, o);
        o += L;
      }
      for (const ch of 'END \0\0\0\0') out[o++] = ch.charCodeAt(0);
    }
    return out;
  }

  // the extension chunks this song needs (none for a plain song)
  extChunks(n = this.usedPatterns(), sounds = false) {
    const d = this.data, any = (a, b) => d.subarray(a, b).some((x) => x);
    const out = [];
    if (any(FX2BASE, FX2BASE + n * FX2SIZE)) out.push({ id: 'FX2 ', data: d.slice(FX2BASE, FX2BASE + n * FX2SIZE) });
    const pats = any(SCCPBASE, SCCPBASE + n * SCCPSIZE);
    // (with SCC patterns both; else only the parts that hold sounds, so a song
    // that keeps only waveforms, such as the FM systems' sounds, has no empty SCCI)
    if (pats || (sounds && any(SCCIBASE, SCCIBASE + NINS * INSSZ))) out.push({ id: 'SCCI', data: d.slice(SCCIBASE, SCCIBASE + NINS * INSSZ) });
    if (pats || (sounds && any(SCCWBASE, SCCWBASE + NWAVES * WAVESZ))) out.push({ id: 'SCCW', data: d.slice(SCCWBASE, SCCWBASE + NWAVES * WAVESZ) });
    if (pats) out.push({ id: 'SCCP', data: d.slice(SCCPBASE, SCCPBASE + n * SCCPSIZE) });
    if (d.length > TOTAL && any(XPBASE, XPBASE + n * XPSIZE)) out.push({ id: 'XPAT', data: d.slice(XPBASE, XPBASE + n * XPSIZE) });
    // samples: count, then per sample its length (2 bytes) and 4-bit data, 2 per byte
    let last = 0;
    for (let k = 1; k < NSMP; k++) if (this.sampleLength(k)) last = k;
    if (last) {
      const parts = [last];
      for (let k = 1; k <= last; k++) {
        const L = this.sampleLength(k);
        parts.push(L & 255, L >> 8, ...d.subarray(this.sampleOffset(k), this.sampleOffset(k) + ((L + 1) >> 1)));
      }
      out.push({ id: 'SMPL', data: Uint8Array.from(parts) });
    }
    return out;
  }

  // ---- sample drums ----
  sampleLength(k) { return this.data[SMPBASE + k * 2] | (this.data[SMPBASE + k * 2 + 1] << 8); }
  sampleOffset(k) { return SMPDATA + k * (SMPMAX / 2); }
  // values 0-15, one per sample
  // the sample slot for these values: one that already holds them, else a free
  // one that no instrument points at (-1: none free)
  sampleSlot(vals) {
    for (let k = 1; k < NSMP; k++) {
      if (this.sampleLength(k) === vals.length && this.getSample(k).every((v, i) => v === vals[i])) return k;
    }
    const used = new Set();
    for (let i = 1; i < 16; i++) used.add(this.data[this.insOffset(i) + I_SHAPE] >> 4);
    for (let k = 1; k < NSMP; k++) if (!this.sampleLength(k) && !used.has(k)) return k;
    return -1;
  }
  getSample(k) {
    const L = this.sampleLength(k), o = this.sampleOffset(k), out = new Uint8Array(L);
    for (let i = 0; i < L; i++) out[i] = (this.data[o + (i >> 1)] >> (i & 1 ? 0 : 4)) & 15;
    return out;
  }
  setSample(k, values) {
    const L = Math.min(SMPMAX, values.length), o = this.sampleOffset(k), d = this.data;
    d.fill(0, o, o + SMPMAX / 2);
    for (let i = 0; i < L; i++) d[o + (i >> 1)] |= (values[i] & 15) << (i & 1 ? 0 : 4);
    d[SMPBASE + k * 2] = L & 255; d[SMPBASE + k * 2 + 1] = L >> 8;
  }

  // ---- SCC ----
  waveOffset(w) { return SCCWBASE + w * WAVESZ; }
  getWave(w) { return Array.from(this.data.subarray(this.waveOffset(w), this.waveOffset(w) + WAVESZ), (b) => (b << 24) >> 24); }
  setWave(w, vals) { vals.slice(0, WAVESZ).forEach((v, i) => { this.data[this.waveOffset(w) + i] = clamp(v, -128, 127) & 255; }); }
  // SCC instruments or waveforms that are not empty
  hasSccSounds() { return this.data.subarray(SCCIBASE, SCCWBASE + NWAVES * WAVESZ).some((x) => x); }
  usesScc() { return this.data.subarray(SCCPBASE, SCCIBASE).some((x) => x); }

  static fromMTK(buf) {
    const b = new Uint8Array(buf);
    if (b.length < 6 || MAGIC.some((m, i) => b[i] !== m)) throw new Error('Not an MSXTRACK song (.MTK) file');
    if (b.length < 8 + SONGBLK) throw new Error('The .MTK file is damaged (cut short)');
    if (b[6] !== 1) throw new Error('Unsupported .MTK version ' + b[6]);
    const n = b[7];
    if (n < 1 || n > MAXPAT || b.length < 8 + SONGBLK + n * PATSIZE) throw new Error('The .MTK file is damaged');
    const s = new this();
    s.data.set(b.subarray(8, 8 + SONGBLK + n * PATSIZE));
    readExt(s, b, 8 + SONGBLK + n * PATSIZE, n);
    // same safety fixes the tracker applies after loading
    const d = s.data;
    d[S_SPEED] = clamp(d[S_SPEED], 1, 31);
    d[S_PATLEN] = clamp(d[S_PATLEN], 1, 64);
    d[S_LEN] = clamp(d[S_LEN], 1, ORDMAX);
    if (d[S_LOOP] >= d[S_LEN]) d[S_LOOP] = 0;
    if (d[S_GROOVE] > 8) d[S_GROOVE] = 0;          // (the engine plays no groove longer than 8: none)
    for (let i = 0; i < ORDMAX; i++) if (d[S_ORDERS + i] >= MAXPAT) d[S_ORDERS + i] = 0;
    for (let i = 1; i < NINS; i++) {
      const o = s.insOffset(i);
      d[o + I_LEN] = clamp(d[o + I_LEN], 1, 16);
      if (!d[o + I_SPEED]) d[o + I_SPEED] = 1;
    }
    return s;
  }
}

// the "MTKX" trailer after the patterns
function readExt(s, b, o, n) {
  const cut = () => new Error('The .MTK file is damaged (cut short)');
  if (b.length < o + 4) {
    // (the start of an "MTKX" tag and then the end: cut short)
    if (b.length > o && XMAGIC.startsWith(String.fromCharCode(...b.subarray(o)))) throw cut();
    return;
  }
  if (String.fromCharCode(...b.subarray(o, o + 4)) !== XMAGIC) return;
  o += 4;
  while (o + 8 <= b.length) {
    const id = String.fromCharCode(...b.subarray(o, o + 4));
    const L = b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24);
    o += 8;
    if (L < 0 || o + L > b.length) throw new Error(`The .MTK file is damaged (extension ${/^[\x20-\x7e]{4}$/.test(id) ? id.trim() : '?'})`);
    const c = b.subarray(o, o + L), d = s.data;
    if (id === 'END ') return;
    if (id === 'FX2 ') d.set(c.subarray(0, Math.min(L, n * FX2SIZE)), FX2BASE);
    else if (id === 'SCCI') d.set(c.subarray(0, Math.min(L, NINS * INSSZ)), SCCIBASE);
    else if (id === 'SCCW') d.set(c.subarray(0, Math.min(L, NWAVES * WAVESZ)), SCCWBASE);
    else if (id === 'SCCP') d.set(c.subarray(0, Math.min(L, n * SCCPSIZE)), SCCPBASE);
    else if (id === 'XPAT' && d.length > TOTAL) d.set(c.subarray(0, Math.min(L, n * XPSIZE)), XPBASE);
    else if (id === 'SMPL') {
      let q = 1;
      for (let k = 1; k <= Math.min(c[0], NSMP - 1) && q + 2 <= L; k++) {
        const len = Math.min(SMPMAX, c[q] | (c[q + 1] << 8)), bytes = (len + 1) >> 1;
        d.set(c.subarray(q + 2, q + 2 + bytes), s.sampleOffset(k));
        d[SMPBASE + k * 2] = len & 255; d[SMPBASE + k * 2 + 1] = len >> 8;
        q += 2 + ((c[q] | (c[q + 1] << 8)) + 1 >> 1);
      }
    }
    o += L;                       // unknown chunks are skipped
  }
  throw cut();                    // (no END: the file stops inside the trailer)
}

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v | 0)); }

function readText(d, off, n) {
  let s = '';
  for (let i = 0; i < n; i++) { const c = d[off + i]; s += String.fromCharCode(c >= 32 && c < 127 ? c : 32); }
  return s.replace(/\s+$/, '');
}

// names are MSX ASCII: accented letters lose their accents (É -> E),
// a few become two letters, anything else becomes '?'
const TRANSLIT = { 'ß': 'SS', 'Æ': 'AE', 'æ': 'ae', 'Œ': 'OE', 'œ': 'oe', 'Ø': 'O', 'ø': 'o', 'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'Þ': 'TH', 'þ': 'th' };
export function asciiName(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/gu, (c) => TRANSLIT[c] ?? '?');
}

function writeText(d, off, n, s) {
  s = asciiName(s);
  for (let i = 0; i < n; i++) {
    const c = i < s.length ? s.charCodeAt(i) : 32;
    d[off + i] = c >= 32 && c < 127 ? c : 32;
  }
}
