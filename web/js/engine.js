// Port of the MSXTRACK replay engine (src/player_core.asm) to JavaScript.
// It reads the song bytes the same way and keeps the Z80 code's 8/16-bit
// wrap-around, so it produces the same PSG register values frame by frame.
import { notetab, voltab, sinetab } from './tables.js';
import {
  NOTE_OFF, PATBASE, PATSIZE, ROWSZ, MAXPAT, S_SPEED, S_PATLEN, S_LEN, S_LOOP,
  S_ORDERS, S_INSTR, INSSZ, I_LEN, I_LOOP, I_SPEED, I_SHAPE, I_EMODE, I_EPERL,
  I_EPERH, I_STEPS, STEPSZ, I_NEXT, S_GROOVE, FX2BASE, FX2SIZE, FX2ROW,
  SMPBASE, SMPDATA, SMPMAX, NSMP, NSCC, SCCPBASE, SCCPSIZE, SCCROW, SCCIBASE, SCCWBASE, WAVESZ,
} from './mtk.js';

// sample drums: 64 bytes (128 4-bit samples) a frame, written to the
// channel's volume register; T-states from one write to the next, in turn
// (the replayer's mtk_smp_burst loop)
export const SMP_BYTES = 64, SMP_T = [357, 344];
export const SMP_START = 900;      // T-states from the frame interrupt to the first sample (measured)
export const Z80_CLOCK = 3579545;
// times of a frame's sample writes, in seconds after the frame starts
export function burstTimes(count) {
  const t = new Float64Array(count);
  let T = SMP_START;
  for (let i = 0; i < count; i++) { t[i] = T / Z80_CLOCK; T += SMP_T[i & 1]; }
  return t;
}

const s8 = (v) => (v & 0x80 ? (v & 0xff) - 256 : v & 0xff);
const w16 = (v) => v & 0xffff;
function swapFx(c) {
  let t = c.fx; c.fx = c.fx2; c.fx2 = t;
  t = c.fxp; c.fxp = c.fxp2; c.fxp2 = t;
}

// signed 16-bit clamp to -4095..4095 (clamp_pitch)
function clampPitch(hl) {
  hl = w16(hl);
  if (!(hl & 0x8000)) return (hl >> 8) >= 0x10 ? 0x0fff : hl;
  return (hl >> 8) >= 0xf0 ? hl : 0xf001;
}

export function newChannel() {
  return {
    note: 0, ins: 0, insOff: 0, step: 0, stick: 0, active: 0, vol: 15,
    swp: 0, sld: 0, fx: 0xff, fxp: 0, arpc: 0, vibp: 0, cut: 0xff, dly: 0,
    dnote: 0, div: 0, dfl: 0, det: 0, novr: 0xff, mute: 0,
    opl: 1, ovol: 0, omix: 0, onoi: 0, oenv: 0, pspd: 0, vibpar: 0,
    fx2: 0xff, fxp2: 0,             // the second running effect (second effect column)
  };
}

export class Engine {
  constructor(data) {
    this.data = data;              // Uint8Array laid out like mtk.js Song.data
    this.numpat = MAXPAT;
    this.ch = [newChannel(), newChannel(), newChannel()];
    this.reg = new Uint8Array(14);
    this.envTrig = 0;
    this.playing = 0;              // 0 stop, 1 song, 2 pattern loop
    this.tick = 0; this.speed = 6; this.ordpos = 0; this.row = 0; this.patptr = PATBASE;
    this.jump = 0xff; this.brk = 0xff; this.first = 0; this.envMan = 0;
    this.rowFlag = 0; this.dispRow = 0; this.dispOrd = 0;
    this.jamCut = 30;
    this.grvPos = 0; this.grvOff = 0; this.fx2ptr = FX2BASE;
    this.sfxOn = 0; this.sfxTime = 0; this.sfxChan = 0; this.sfxCh = newChannel();
    this.smpOn = 0; this.smpCh = 0; this.smpPtr = 0; this.smpLeft = 0; this.smpLevel = 0;
    this.burst = null;             // {ch, vals}: the samples written this frame
    // Konami SCC voices D-H: channels like the PSG ones, with their own
    // instruments; sccReg is the chip's 9880h-988Fh (periods, volumes,
    // enable bits) and sccWave its 4 waveforms (voice 5 shares the 4th)
    this.insBase = S_INSTR;
    this.curPat = 0;
    this.scc = Array.from({ length: NSCC }, newChannel);
    this.sccReg = new Uint8Array(16);
    this.sccWave = Array.from({ length: 4 }, () => new Uint8Array(WAVESZ));
    this.sccWlast = [255, 255, 255, 255];
    this.resetChans();
  }

  // ---- addressing ----
  patAddr(p) { if (p >= this.numpat) p = 0; return PATBASE + p * PATSIZE; }
  insAddr(i) { return this.insBase + (i & 255) * INSSZ; }
  // a channel's instrument bank: its own (systems/common: per voice), else the one in use
  insAddrOf(c, i) { return (c.bank ?? this.insBase) + (i & 255) * INSSZ; }
  // voice 0-2 = PSG A-C, 3-7 = SCC D-H
  voice(v) { return v < 3 ? this.ch[v] : this.scc[v - 3]; }
  withScc(fn) { const b = this.insBase; this.insBase = SCCIBASE; try { return fn(); } finally { this.insBase = b; } }
  setInstr(c, i) { c.ins = i; c.insOff = this.insAddrOf(c, i); }
  setPatptr(pos) {
    let p = this.data[S_ORDERS + pos];
    if (p >= this.numpat) p = 0;
    this.patptr = this.patAddr(p);
    this.fx2ptr = FX2BASE + p * FX2SIZE;
    this.curPat = p;
  }

  resetChans() {
    for (let i = 0; i < 3; i++) {
      const mute = this.ch[i].mute;
      const c = newChannel();
      c.mute = mute;
      this.setInstr(c, 1);
      this.ch[i] = c;
    }
    this.withScc(() => {                    // ext_reset
      for (let i = 0; i < NSCC; i++) {
        const c = newChannel();
        c.mute = this.scc[i].mute;
        this.setInstr(c, 1);
        this.scc[i] = c;
      }
    });
  }

  // ticks for the next row: the groove if the song has one (until an Fxx)
  nextSpeed() {
    const d = this.data, n = d[S_GROOVE];
    if (this.grvOff || !n || n > 8) return this.speed;
    let pos = this.grvPos < n ? this.grvPos : 0;
    const v = d[S_GROOVE + 1 + pos];
    this.grvPos = pos + 1 < n ? pos + 1 : 0;
    return v || this.speed;
  }

  playStart(mode, ord, row) {
    this.grvPos = 0; this.grvOff = 0;
    this.resetChans();
    this.speed = this.data[S_SPEED];
    this.tick = 1;
    this.ordpos = ord;
    this.setPatptr(ord);
    this.row = row;
    this.envMan = 0;
    this.rowFlag = 0;
    this.playing = mode;
  }

  // loop any pattern, also one that is not in the song yet
  playPattern(pat, row) {
    this.grvPos = 0; this.grvOff = 0;
    this.fx2ptr = FX2BASE + pat * FX2SIZE;
    this.curPat = pat < this.numpat ? pat : 0;
    this.resetChans();
    this.speed = this.data[S_SPEED];
    this.tick = 1;
    this.patptr = this.patAddr(pat);
    this.row = row < this.data[S_PATLEN] ? row : 0;
    this.envMan = 0;
    this.rowFlag = 0;
    this.playing = 2;
  }

  playStop() { this.playing = 0; this.resetChans(); }

  // one video frame: sequencer + instruments, then the register image
  frame() {
    if (this.playing) {
      this.tick = (this.tick - 1) & 255;
      if (this.tick === 0) {
        this.processRow();
        this.tick = this.nextSpeed();
        this.first = 1;
      }
    }
    for (const c of this.ch) this.chanTick(c);
    this.sccTicks();
    this.first = 0;
    this.smpHold();
    if (this.sfxOn) this.sfxTick();
    const trig = this.psgUpdate();
    this.smpBurst();
    return trig;
  }

  // ---- SCC voices (the replayer's ext_row and ext_ticks) ----
  sccRow() {
    let a = SCCPBASE + this.curPat * SCCPSIZE + this.dispRow * SCCROW;
    this.withScc(() => { for (const c of this.scc) { this.processCell(c, a); a += 4; } });
  }
  sccTicks() {
    const r = this.sccReg, d = this.data;
    r[15] = 0;
    this.withScc(() => {
      this.scc.forEach((c, v) => {
        this.chanTick(c);
        const per = (c.opl - 1) & 0xffff;   // SCC period = PSG period - 1
        r[v * 2] = per & 255; r[v * 2 + 1] = per >> 8;
        let vol = 0;
        if ((c.omix & 1) && !c.mute) { r[15] |= 1 << v; vol = c.ovol & 15; }
        r[10 + v] = vol;
        if (v < 4) {                        // the step's noise byte picks the waveform
          const w = c.onoi & 31;
          if (w !== this.sccWlast[v]) {
            this.sccWlast[v] = w;
            this.sccWave[v].set(d.subarray(SCCWBASE + w * WAVESZ, SCCWBASE + (w + 1) * WAVESZ));
          }
        }
      });
    });
  }

  // ---- sample drums (the replayer's smp_note, smp_hold, smp_burst) ----
  smpNote(c) {
    const d = this.data;
    let any = 0;
    for (let k = 1; k < NSMP; k++) if (d[SMPBASE + k * 2] | d[SMPBASE + k * 2 + 1]) { any = 1; break; }
    // a library preview (spare instrument 0) brings its own sample, in the spare sample slot 0
    const pv = this.previewSmp && c.insOff === this.insAddr(0);
    if (!any && !pv) return;               // no SMPL chunk: the replayer skips it all
    const i = this.ch.indexOf(c), ci = i < 0 ? 3 : i;
    const k = pv ? 0 : d[c.insOff + I_SHAPE] >> 4;
    const len = k || pv ? d[SMPBASE + k * 2] | (d[SMPBASE + k * 2 + 1] << 8) : 0;
    if (len) {
      if (ci >= 3) return;                 // not on the effect voice
      // a sample playing on another voice: that voice ends, as when its sample ends
      if (this.smpOn && this.smpCh !== ci) this.ch[this.smpCh].active = 0;
      this.smpPtr = SMPDATA + k * (SMPMAX / 2);
      this.smpLeft = (len + 1) >> 1;
      this.smpCh = ci; this.smpLevel = 0; this.smpOn = 1;
    } else if (this.smpOn && this.smpCh === ci) this.smpOn = 0;   // another note ends it
  }
  smpHold() {
    if (!this.smpOn) return;
    const c = this.ch[this.smpCh];
    if (!c.active) { this.smpOn = 0; return; }   // a note-off or cut ended it
    c.omix = 0; c.ovol = this.smpLevel;
  }
  // {ch, vals, pre}: the samples written this frame (see burstTimes)
  smpBurst() {
    this.burst = null;
    if (!this.smpOn) return;
    const d = this.data, ch = this.smpCh, c = this.ch[ch];
    const b = Math.min(SMP_BYTES, this.smpLeft);
    this.smpLeft -= b;
    let level;
    if (c.mute || (this.sfxOn && this.sfxChan === ch)) {
      level = d[this.smpPtr + b - 1] & 15;   // silent, but time goes on
    } else {
      const vals = new Uint8Array(b * 2);
      for (let i = 0; i < b; i++) {
        const v = d[this.smpPtr + i];
        vals[i * 2] = v >> 4; vals[i * 2 + 1] = v & 15;
      }
      level = vals[b * 2 - 1];
      this.burst = { ch, vals, pre: this.reg[8 + ch] };   // pre: the level until the first sample
      this.reg[8 + ch] = level;
    }
    this.smpPtr += b;
    this.smpLevel = level;
    if (!this.smpLeft) { this.smpOn = 0; c.active = 0; }
  }

  // ---- sound effects over the music (the game replayer's mtk_sfx) ----
  // instrument `ins` at `note` on channel `chan`; a non-looping instrument
  // ends after its last step, a looping one plays until sfxStop()
  sfx(ins, note, chan) {
    const c = newChannel();
    for (const k in c) c[k] = 0;            // the Z80 code clears all 32 bytes
    c.vol = 15; c.fx = 0xff; c.fx2 = 0xff; c.cut = 0xff; c.novr = 0xff;
    c.insOff = this.insAddr(ins);
    // its length in frames: steps * speed, along a chain of instruments too;
    // 0 (until stopped) if the last one loops or the chain goes round
    const d = this.data;
    let t = 0, a = c.insOff, k = 16;
    for (;;) {
      if (k-- === 0) { t = 0; break; }
      t = (t + d[a + I_LEN] * (d[a + I_SPEED] || 1)) & 0xffff;
      const next = d[a + I_NEXT] & 15;
      if (next) { a = this.insAddr(next); continue; }
      if (d[a + I_LOOP] < d[a + I_LEN]) t = 0;
      break;
    }
    this.sfxTime = t;
    this.sfxChan = chan;
    this.sfxCh = c;
    this.triggerNote(c, note);
    this.sfxOn = 1;
  }
  sfxStop() { this.sfxOn = 0; }
  sfxTick() {
    const c = this.sfxCh, m = this.ch[this.sfxChan];
    this.chanTick(c);
    // the effect replaces the music's sound on its channel
    m.opl = c.opl; m.ovol = c.ovol; m.omix = c.omix; m.onoi = c.onoi;
    if (this.sfxTime) {
      this.sfxTime = (this.sfxTime - 1) & 0xffff;
      if (!this.sfxTime) this.sfxOn = 0;
    }
  }

  processRow() {
    this.dispRow = this.row;
    this.dispOrd = this.ordpos;
    this.jump = 0xff; this.brk = 0xff;
    let a = this.patptr + this.row * ROWSZ;
    for (const c of this.ch) { this.processCell(c, a); a += 4; }
    // the second effect column, after the cells
    let f = this.fx2ptr + this.dispRow * FX2ROW;
    for (const c of this.ch) {
      if (!this.noFx2 && (this.data[f] & 0x40)) {   // its running effects use the second slot
        swapFx(c);
        this.applyFx(c, this.data[f] & 15, this.data[f + 1]);
        swapFx(c);
      }
      f += 2;
    }
    this.sccRow();
    this.rowFlag = 1;
    const d = this.data;
    let row;
    if (this.jump !== 0xff) {
      row = this.brk !== 0xff ? this.brk : 0;
      if (this.playing !== 2) this.setOrd(this.jump);
    } else if (this.brk !== 0xff) {
      row = this.brk;
      if (this.playing !== 2) this.setOrd((this.ordpos + 1) & 255);
    } else {
      const r = (this.row + 1) & 255;
      if (r < d[S_PATLEN]) { this.row = r; return; }
      row = 0;
      if (this.playing !== 2) this.setOrd((this.ordpos + 1) & 255);
    }
    this.row = row < d[S_PATLEN] ? row : 0;
  }

  setOrd(pos) {
    const d = this.data;
    if (pos >= d[S_LEN]) pos = d[S_LOOP] < d[S_LEN] ? d[S_LOOP] : 0;
    this.ordpos = pos;
    this.setPatptr(pos);
  }

  processCell(c, a) {
    const d = this.data;
    const note = d[a], iv = d[a + 1], fl = d[a + 2], par = d[a + 3];
    c.cut = 0xff;
    c.dly = 0;
    // a new note also ends the second running effect (here, so that a
    // delayed note keeps the one its row's second column starts)
    if (note && note !== NOTE_OFF) c.fx2 = 0xff;
    if ((fl & 0x40) && (fl & 15) === 9 && par) {
      let n = (par + 1) & 255;
      if (n === 0) n = 255;
      c.dly = n; c.dnote = note; c.div = iv; c.dfl = fl;
      return;
    }
    this.applyCell(c, note, iv, fl, par);
  }

  applyCell(c, note, iv, fl, par) {
    // after a library preview (the spare instrument 0) the song's next note
    // on the voice plays the song's instrument again, not the preview's
    if (c.preview && ((iv & 0xf0) || (note && note !== NOTE_OFF))) {
      c.preview = 0;
      if (!(iv & 0xf0)) { c.ins = c.pvIns; c.insOff = c.pvOff; }
    }
    if (iv & 0xf0) { this.setInstr(c, iv >> 4); c.vol = 15; }   // full volume unless the cell says
    if (fl & 0x80) c.vol = iv & 15;
    if (note && note !== NOTE_OFF) c.fx = 0xff;
    if (fl & 0x40) this.applyFx(c, fl & 15, par);
    if (!note) return;
    if (note === NOTE_OFF) { c.active = 0; return; }
    if ((c.fx === 3 || c.fx2 === 3) && c.active) {           // tone portamento
      const cur = w16(notetab[Math.min(c.note, 96)] + c.sld);
      c.note = note;
      c.sld = w16(cur - notetab[Math.min(note, 96)]);
      return;
    }
    this.triggerNote(c, note);
  }

  triggerNote(c, note) {
    c.note = note;
    c.trig = ((c.trig | 0) + 1) & 0xffff;   // (a new note: other systems' players key on again)
    this.smpNote(c);
    c.active = 1;
    c.step = 0; c.stick = 0; c.swp = 0; c.sld = 0; c.vibp = 0; c.arpc = 0;
    const d = this.data;
    if (d[c.insOff + I_STEPS + 4] & 4) {
      this.reg[13] = d[c.insOff + I_SHAPE] & 15;
      this.envTrig = 1;
    }
  }

  applyFx(c, cmd, p) {
    switch (cmd) {
      case 0: if (p) { c.fx = 0; c.fxp = p; } else c.fx = 0xff; break;
      case 1: case 2: case 10: c.fx = cmd; c.fxp = p; break;
      case 3: c.fx = 3; if (p) c.pspd = p; break;
      case 4: c.fx = 4; if (p) c.vibpar = p; break;
      case 5: this.reg[12] = p; this.envMan = 1; break;
      case 6: this.reg[11] = p; this.envMan = 1; break;
      case 7: this.reg[13] = p & 15; this.envTrig = 1; break;
      case 8: c.novr = p < 0x20 ? p : 0xff; break;
      case 11: this.jump = p; break;
      case 12: c.cut = p; break;
      case 13: this.brk = p; break;
      case 14: c.det = p; break;
      case 15: if (p) { this.speed = p; this.grvOff = 1; } break;
    }
  }

  chanTick(c) {
    const d = this.data;
    if (c.dly) {
      c.dly = (c.dly - 1) & 255;
      if (!c.dly) this.applyCell(c, c.dnote, c.div, c.dfl, 0);
    }
    if (c.cut !== 0xff) {
      if (c.cut === 0) { c.active = 0; c.cut = 0xff; } else c.cut--;
    }
    c.oenv = 0;
    if (!c.active) { c.ovol = 0; c.omix = 0; return; }
    const ins = c.insOff;
    const st = ins + ((I_STEPS + ((c.step * STEPSZ) & 255)) & 255);
    c.ovol = voltab[(((d[st] & 15) << 4) + c.vol) & 255];
    let arp = d[st + 1];
    // F flag: the sweep byte is a fixed (fine) pitch offset
    c.swp = clampPitch((d[st + 4] & 8 ? 0 : c.swp) + s8(d[st + 2]));
    c.onoi = c.novr !== 0xff ? c.novr : d[st + 3] & 31;
    const flags = d[st + 4];
    c.omix = flags & 3;
    if (flags & 4) { c.ovol = 16; c.oenv = 1; }

    // running effects: both slots
    arp = this.runFx(c, arp);
    swapFx(c);
    arp = this.runFx(c, arp);
    swapFx(c);

    // pitch: note + arpeggio clamped to 1..96
    let n = w16(c.note + s8(arp));
    if (n & 0x8000) n = 1;
    else if (n >> 8) n = 96;
    else if (n === 0) n = 1;
    else if (n >= 97) n = 96;
    let per = w16(notetab[n] + c.swp + c.sld + s8(c.det));
    if (c.fx === 4 || c.fx2 === 4) per = w16(per + this.vibOffset(c));
    if (per & 0x8000) per = 1;
    else if ((per >> 8) >= 0x10) per = 0x0fff;
    else if (per === 0) per = 1;
    c.opl = per;
    this.envAndStep(c, per);
  }

  // the running effect in c.fx/c.fxp for one frame; returns the arpeggio offset
  runFx(c, arp) {
    if (c.fx !== 0xff) {
      if (c.fx === 0) {
        const n = c.arpc;
        c.arpc = n + 1 >= 3 ? 0 : n + 1;
        if (n) arp = (arp + ((n === 1 ? c.fxp >> 4 : c.fxp) & 15)) & 255;
      } else if (!this.first) {
        switch (c.fx) {
          case 1: c.sld = clampPitch(c.sld - c.fxp); break;
          case 2: c.sld = clampPitch(c.sld + c.fxp); break;
          case 3:
            if (!(c.sld & 0x8000)) c.sld = c.sld < c.pspd ? 0 : c.sld - c.pspd;
            else c.sld = c.sld + c.pspd > 0xffff ? 0 : c.sld + c.pspd;
            break;
          case 4: c.vibp = (c.vibp + (c.vibpar >> 4)) & 255; break;
          case 10: {
            const p = c.fxp;
            if (p & 0xf0) c.vol = Math.min(15, c.vol + (p >> 4));
            else c.vol = Math.max(0, c.vol - p);
            break;
          }
        }
      }
    }

    return arp;
  }

  envAndStep(c, per) {
    const d = this.data, ins = c.insOff;
    // hardware envelope period
    if (c.oenv) {
      const mode = d[ins + I_EMODE];
      if (mode) {
        let p = per >> ((mode & 7) + 2);
        if (!p) p = 1;
        this.reg[11] = p & 255; this.reg[12] = p >> 8;
      } else if (!this.envMan) {
        this.reg[11] = d[ins + I_EPERL]; this.reg[12] = d[ins + I_EPERH];
      }
    }

    // advance the instrument sequence
    const a = (c.stick + 1) & 255;
    if (a < d[ins + I_SPEED]) { c.stick = a; return; }
    let s = (c.step + 1) & 255;
    const len = d[ins + I_LEN];
    const flags = (i, k) => d[i + I_STEPS + k * 5 + 4];
    if (s >= len && d[ins + I_NEXT] & 15) {
      c.insOff = this.insAddrOf(c, d[ins + I_NEXT] & 15);   // chained: its steps follow on
      c.step = 0; c.stick = 0;
      if (flags(c.insOff, 0) & 4) this.envRestart(c.insOff);   // with its own envelope shape
      return;
    } else if (s >= len) {
      const loop = d[ins + I_LOOP];
      if (loop < len) s = loop;
      else s = len ? len - 1 : 0;
    }
    // the first step with E after one without: the envelope starts again
    if (!(flags(ins, c.step) & 4) && flags(ins, s) & 4) this.envRestart(ins);
    c.step = s;
    c.stick = 0;
  }

  envRestart(ins) {
    this.reg[13] = this.data[ins + I_SHAPE] & 15;
    this.envTrig = 1;
  }

  vibOffset(c) {
    const e = sinetab[c.vibp & 31];
    const depth = c.vibpar & 15;
    let off = depth ? ((e * depth * 4) >> 8) & 0xffff : 0;
    if (c.vibp & 0x20) off = w16(-off);
    return off;
  }

  // registers 0-13 (R13 only meaningful when envTrig is set)
  psgUpdate() {
    let mix = 0, bit = 1;
    for (let i = 0; i < 3; i++) {
      const c = this.ch[i];
      this.reg[i * 2] = c.opl & 255;
      this.reg[i * 2 + 1] = c.opl >> 8;
      if (c.mute) this.reg[8 + i] = 0;
      else {
        this.reg[8 + i] = c.ovol;
        if (c.omix & 1) mix |= bit;
        if (c.omix & 2) { mix |= bit << 3; this.reg[6] = c.onoi; }
      }
      bit <<= 1;
    }
    this.reg[7] = 0x80 | (~mix & 0x3f);
    const trig = this.envTrig;
    this.envTrig = 0;
    return trig;
  }

  // preview one cell on a voice (0-2 PSG, 3-7 SCC; like the tracker's jam_cell)
  // (byte: the step byte to play instead of the instrument's, as 8xx does: the
  // FM sound or waveform an editor shows; null: the instrument's own)
  jam(ch, note, iv, fl, par, cut = this.jamCut, byte = null) {
    const c = this.voice(ch);
    if (byte != null) c.novr = byte & 31; else if (!this.playing) c.novr = 0xff;
    c.fx = 0xff; c.fx2 = 0xff; c.dly = 0; c.cut = cut & 255;
    if (!(fl & 0x80)) c.vol = 15;
    if ((fl & 15) === 9) fl &= ~0x40;
    if (ch >= 3) this.withScc(() => this.applyCell(c, note, iv, fl, par));
    else this.applyCell(c, note, iv, fl, par);
  }
}
