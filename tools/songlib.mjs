// A small toolkit for writing example songs in code (tools/make_songs.mjs):
// instruments, waveforms, FM sounds and sample drums, and patterns written
// as rows of text.
import { readFileSync } from 'node:fs';
import { systemById } from '../web/js/systems/index.js';
import { SCCINS, SCCWBASE, WAVESZ, I_SHAPE, I_EMODE, I_EPERL, I_EPERH, I_NEXT } from '../web/js/mtk.js';
import { putInstruments } from '../web/js/systems/common/voices.js';
import { packSound, soundOffset, op } from '../web/js/systems/common/fm.js';
import { kitSample } from '../web/js/samples.js';

export { SCCINS, op };
export const S = (k) => SCCINS + k;         // an instrument of the second bank (SCC, wave, FM)
const NOTE = { C: 1, 'C#': 2, D: 3, 'D#': 4, E: 5, F: 6, 'F#': 7, G: 8, 'G#': 9, A: 10, 'A#': 11, B: 12 };
export const n = (name) => { const m = /^([A-G]#?)(\d)$/.exec(name); if (!m) throw new Error(`bad note ${name}`); return (+m[2] - 1) * 12 + NOTE[m[1]]; };
export const KIT = { KICK: 0, SNARE: 1, CLAP: 2, HIHAT: 3, OPENHAT: 4, TOM: 5, RIM: 6, CRASH: 7, COWBELL: 8, HEY: 9, ORCHHIT: 10, CHOIR: 11 };

// a new song for a system: its starting instruments, or (base) a file in web/songs
export function newSong(id, { base, name, speed = 6, groove, patlen = 64 } = {}) {
  const sys = systemById(id);
  const s = base ? sys.songFromFile(new Uint8Array(readFileSync(new URL(`../web/songs/${base}`, import.meta.url)))) : sys.newSong();
  s.name = name.slice(0, 16);
  s.speed = speed;
  if (groove) s.groove = groove;
  s.patlen = patlen;
  return new Builder(sys, s);
}

class Builder {
  constructor(sys, s) { this.sys = sys; this.s = s; this.ins = {}; }
  // an instrument: steps [volume, arpeggio, pitch, byte, flags]; flags 1 tone,
  // 2 noise, 4 hardware envelope, 8 fine pitch. o: speed, loop, shape (AY
  // envelope shape), emode (envelope follows the note), eper, sample (a kit
  // drum or levels), next (chained instrument)
  instrument(key, id, name, steps, o = {}) {
    putInstruments(this.s, id, [[name, o.speed ?? 1, o.loop ?? 255, steps]], 0);
    const set = (f, v) => this.s.setInsByte(id, f, v);
    let shape = o.shape ?? 0;
    if (o.sample != null) {
      const vals = typeof o.sample === 'number' ? kitSample(o.sample) : o.sample;
      const slot = this.s.sampleSlot(vals);
      if (!this.s.sampleLength(slot)) this.s.setSample(slot, vals);
      shape |= slot << 4;
    }
    set(I_SHAPE, shape);
    if (o.emode) set(I_EMODE, o.emode);
    if (o.eper) { set(I_EPERL, o.eper & 255); set(I_EPERH, o.eper >> 8); }
    if (o.next) set(I_NEXT, o.next);
    this.ins[key] = id;
    return id;
  }
  // a waveform (32 steps, -128..127) for the wavetable chips
  wave(k, f) {
    const w = Array.from({ length: 32 }, (_, i) => Math.max(-128, Math.min(127, Math.round(typeof f === 'function' ? f(i / 32) : f[i]))));
    this.s.data.set(Int8Array.from(w).map((v) => v & 255), SCCWBASE + k * WAVESZ);
  }
  // an FM sound (slot 0-31): { alg, fb, rom, ops: [op(...)…] }
  fm(k, sound) { this.s.data.set(packSound(sound), soundOffset(k)); }

  // rows of text from row `at` (each token `step` rows apart):
  //   .  nothing    -  note off    C#4  a note    then  @key instrument,
  //   !h volume 0-F,  ~XYY effect,  ^XYY second effect column
  // A token without a note can still carry an effect or a volume.
  seq(p, v, text, { ins, at = 0, step = 1, tr = 0 } = {}) {
    const toks = text.split(/\s+/).filter((t) => t && t !== '|');
    toks.forEach((t, k) => {
      const r = at + k * step;
      if (t === '.' || r >= this.s.patlen) return;
      const c = { note: 0, ins: 0, vol: null, fx: null, param: 0 };
      let rest = t;
      if (t === '-') { c.note = 97; rest = ''; }
      const m = /^([A-G]#?\d)(.*)$/.exec(rest);
      if (m) {
        c.note = Math.max(1, Math.min(96, n(m[1]) + tr));
        rest = m[2];
        c.ins = this.ins[ins] ?? ins ?? 0;
      }
      for (const [, kind, val] of rest.matchAll(/([@!~^])([^@!~^]+)/g)) {
        if (kind === '@') { c.ins = this.ins[val]; if (c.ins == null) throw new Error(`no instrument ${val}`); }
        if (kind === '!') c.vol = parseInt(val, 16);
        if (kind === '~') { c.fx = parseInt(val[0], 16); c.param = parseInt(val.slice(1), 16); }
        if (kind === '^') { c.fx2 = parseInt(val[0], 16); c.param2 = parseInt(val.slice(1), 16); }
      }
      if (c.fx2 == null) delete c.fx2;
      // (keeps what is already there: an effect written on a row with a note)
      const old = this.s.getCell(p, r, v);
      if (!c.note && !c.ins && c.vol == null && old.note) {
        if (c.fx != null) { old.fx = c.fx; old.param = c.param; }
        if (c.fx2 != null) { old.fx2 = c.fx2; old.param2 = c.param2; }
        this.s.setCell(p, r, v, old);
        return;
      }
      this.s.setCell(p, r, v, c);
    });
  }
  // drums from a pattern of letters, one a row: map letter -> [instrument key, note name]
  beat(p, v, text, map, { at = 0, step = 1 } = {}) {
    [...text.replace(/[\s|]/g, '')].forEach((ch, k) => {
      if (!map[ch]) return;
      const [key, note, vol] = map[ch];
      this.s.setCell(p, at + k * step, v, { note: n(note), ins: this.ins[key], vol: vol ?? null, fx: null, param: 0 });
    });
  }
  copy(from, to) { this.s.copyPattern(from, to); }
  order(list, loop = 0) {
    list.forEach((p, k) => this.s.setOrder(k, p));
    this.s.length = list.length;
    this.s.loop = loop;
  }
  file() { return this.sys.cleanFile(this.s); }
}
