// VGM export: the song as the sound-chip register writes the MSX makes, in
// the standard VGM 1.61 format (AY-3-8910) that chiptune players and
// archives use. The song is played twice: the first pass is the intro and
// the second pass, from the song's loop point, is what players loop.
import { Engine, burstTimes } from './engine.js';
import { S_LEN, S_LOOP, Song } from './mtk.js';
import { scaledRegs } from './psg.js';

export const VGM_RATE = 44100;
export const MSX_PSG_CLOCK = 1789773;          // 3.579545 MHz / 2
export const SCC_CLOCK = 1789772;              // K051649 clock as VGM files give it
const MAX_FRAMES = 60 * 60 * 90;               // an hour and a half: a 45-minute song and its loop

// frames of register state: [{ regs: Uint8Array(14), r13: bool }], plus where
// the loop starts (frame index; the frames end where it would start again).
// A groove can make the passes of the loop differ in length (6 4 over an odd
// number of rows): then the loop is as many passes as it takes to come back
// to the same groove position, so the VGM repeats exactly what the MSX plays.
// (engine and snap: another system's engine, and what a frame keeps of it;
// state: what its voices hold, as a string. A wrap to a spot played before
// is the loop only if the voices hold the same there as then: a note held
// over the song's end makes the first pass differ, and the loop is the
// second. A song whose state never comes back loops at the first spot.)
export function playFrames(songData, { engine = null, snap = null, state = null } = {}) {
  const e = engine || new Engine(songData.slice());
  // every row start: its position, row and timing state (groove step,
  // speed). When the song wraps to a spot it has played before in the same
  // state, it goes on exactly as from there: that is the loop. Usually the
  // first time it wraps; with a groove that does not fit, a few passes later.
  const seen = new Map();                       // key: [{ frame, state }]
  let pending = false, wrapped = false, wrapKey = '', rowKey = null;
  const frames = [];
  const setOrd = e.setOrd.bind(e), processRow = e.processRow.bind(e);
  e.setOrd = (pos) => {
    if (e.playing === 1 && (pos >= e.data[S_LEN] || pos <= e.ordpos)) pending = true;
    setOrd(pos);
  };
  e.processRow = () => {
    const key = `${e.ordpos}:${e.row}:${e.grvPos}:${e.grvOff}:${e.speed}`;
    if (pending) { pending = false; wrapped = true; wrapKey = key; } else if (!seen.has(key)) rowKey = key;
    processRow();
  };
  e.playStart(1, 0, 0);
  const scc = new Song(songData).usesScc();
  let loopStart = -1, passes = 0, fallback = null;
  // (a row start: the end of the song if it comes back to one in the same state)
  const atRow = () => {
    const st = state ? state(e) : '';
    if (rowKey !== null) { seen.set(rowKey, [{ frame: frames.length, st }]); rowKey = null; }
    if (!wrapped) return false;
    const list = seen.get(wrapKey);
    if (list) {
      if (!fallback) fallback = { loopStart: list[0].frame, len: frames.length };
      const m = list.find((x) => x.st === st);
      if (m) { loopStart = m.frame; return true; }
    }
    if (++passes > 8) return true;               // never the same: no loop point
    if (list) list.push({ frame: frames.length, st }); else seen.set(wrapKey, [{ frame: frames.length, st }]);
    return false;
  };
  while (frames.length < MAX_FRAMES) {
    wrapped = false;
    const trig = e.frame();
    if (atRow()) break;
    if (snap) { frames.push(snap(e)); continue; }
    const f = { regs: Uint8Array.from(e.reg.slice(0, 14)), r13: !!trig, burst: e.burst };
    if (scc) {                                  // SCC: 4 waveforms (128 bytes), then 9880h-988Fh
      f.scc = new Uint8Array(144);
      e.sccWave.forEach((w, k) => f.scc.set(w, k * 32));
      f.scc.set(e.sccReg, 128);
    }
    if (e.burst) f.regs[8 + e.burst.ch] = e.burst.pre;    // the samples follow in the frame
    frames.push(f);
  }
  // (the state never came back: the loop is where the song came back first)
  if (loopStart < 0 && fallback) { frames.length = fallback.len; loopStart = fallback.loopStart; }
  // (a song too long to play to its loop here: it all plays once, no loop)
  return { frames, loopStart };
}

export function gd3(tags) {
  const sys = tags.system || 'MSX';
  const strs = [tags.title, '', tags.game || '', '', sys, sys, tags.author || '', '', tags.date || '', 'Chipweaver', tags.notes || ''];
  const parts = [];
  for (const s of strs) { for (let i = 0; i < s.length; i++) parts.push(s.charCodeAt(i)); parts.push(0); }   // (UTF-16: a character past FFFF is its two halves)
  const body = new Uint8Array(parts.length * 2);
  parts.forEach((c, i) => { body[i * 2] = c & 255; body[i * 2 + 1] = c >> 8; });
  const out = new Uint8Array(12 + body.length), v = new DataView(out.buffer);
  out.set([0x47, 0x64, 0x33, 0x20], 0);                 // "Gd3 "
  v.setUint32(4, 0x100, true);
  v.setUint32(8, body.length, true);
  out.set(body, 12);
  return out;
}

// songData: the Song's bytes; returns { vgm: Uint8Array, seconds, loopSeconds }
// (the AY machines: clock, ayType (0 AY-3-8910, 0x10 YM2149), fps, system)
// (the loop needs the voices playing the same: what the PSG and SCC voices that
// are heard play, from the registers)
export function psgState(e) {
  const r = e.reg, s = [];
  for (let ch = 0; ch < 3; ch++) {
    const v = r[8 + ch] & 31, mix = (r[7] >> ch) & 9;
    s.push(v && mix !== 9 ? `${v},${r[ch * 2]},${r[ch * 2 + 1] & 15},${mix}${mix & 8 ? '' : `,${r[6] & 31}`}${v & 16 ? `,${r[11]},${r[12]},${r[13]}` : ''}` : '-');
  }
  if (e.sccReg) {
    for (let k = 0; k < 5; k++) {
      const v = e.sccReg[10 + k] & 15;
      s.push(v && e.sccReg[15] & (1 << k) ? `${v},${e.sccReg[k * 2]},${e.sccReg[k * 2 + 1] & 15},${(e.sccWave[Math.min(k, 3)] || []).join(',')}` : '-');
    }
  }
  return s.join(';');
}
export function makeVgm(songData, { hz = 60, title = '', date = '', clock = MSX_PSG_CLOCK, ayType = 0, fps = 0, system = 'MSX' } = {}) {
  const { frames, loopStart } = playFrames(songData, { state: psgState });
  if (clock !== MSX_PSG_CLOCK) for (const f of frames) f.regs = scaledRegs(f.regs, clock);
  const perFrame = VGM_RATE / (fps || (hz === 50 ? 50.159 : 59.923));
  const cmd = [];
  const last = new Int16Array(14).fill(-1);
  const sccLast = new Int16Array(144).fill(-1);
  const useScc = !!frames[0]?.scc;
  let acc = 0, total = 0, loopOffset = -1, loopSample = 0;
  const wait = (n) => {
    while (n > 0) {
      const k = Math.min(n, 65535);
      if (k === 735) cmd.push(0x62);
      else if (k === 882) cmd.push(0x63);
      else cmd.push(0x61, k & 255, k >> 8);
      n -= k;
    }
  };
  frames.forEach((f, i) => {
    if (i === loopStart) {                      // the loop starts from a known state
      loopOffset = cmd.length;
      loopSample = total;
      last.fill(-1);
      sccLast.fill(-1);
    }
    for (let r = 0; r < 13; r++) {
      if (f.regs[r] !== last[r]) { cmd.push(0xa0, r, f.regs[r]); last[r] = f.regs[r]; }
    }
    if (f.r13) { cmd.push(0xa0, 13, f.regs[13]); last[13] = f.regs[13]; }   // restarts the envelope
    if (f.scc) {                                // K051649: D2 port register value
      for (let k = 0; k < 144; k++) {
        const val = f.scc[k];
        if (val === sccLast[k]) continue;
        sccLast[k] = val;
        if (k < 128) cmd.push(0xd2, 0, k, val);               // port 0: waveforms
        else if (k < 138) cmd.push(0xd2, 1, k - 128, val);    // port 1: frequencies
        else if (k < 143) cmd.push(0xd2, 2, k - 138, val);    // port 2: volumes
        else cmd.push(0xd2, 3, 0, val);                       // port 3: voices on
      }
    }
    acc += perFrame;
    const n = Math.floor(acc);
    acc -= n;
    let done = 0;
    if (f.burst) {                              // sample drums: every write at its time
      const t = burstTimes(f.burst.vals.length), reg = 8 + f.burst.ch;
      f.burst.vals.forEach((v, k) => {
        const at = Math.min(n, Math.round(t[k] * VGM_RATE));
        wait(at - done); done = at;
        if (v !== last[reg]) { cmd.push(0xa0, reg, v); last[reg] = v; }
      });
    }
    wait(n - done);
    total += n;
  });
  cmd.push(0x66);

  const tag = gd3({ title, date, system, notes: 'Made with Chipweaver' });
  const head = 0x100, size = head + cmd.length + tag.length;
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  out.set([0x56, 0x67, 0x6d, 0x20], 0);                  // "Vgm "
  v.setUint32(0x04, size - 0x04, true);                  // end of file
  v.setUint32(0x08, 0x161, true);                        // version 1.61
  v.setUint32(0x14, head + cmd.length - 0x14, true);     // GD3 tag
  v.setUint32(0x18, total, true);                        // samples in all
  if (loopOffset >= 0) {
    v.setUint32(0x1c, head + loopOffset - 0x1c, true);
    v.setUint32(0x20, total - loopSample, true);
  }
  v.setUint32(0x24, hz === 50 ? 50 : 60, true);
  v.setUint32(0x34, head - 0x34, true);                  // data starts at 100h
  v.setUint32(0x74, clock, true);                        // AY-3-8910 clock
  out[0x78] = ayType;                                    // 0x00 AY8910, 0x01 AY8912, 0x10 YM2149
  out[0x79] = 0x01;                                      // flags: legacy output (the spec's default)
  if (useScc) v.setUint32(0x9c, SCC_CLOCK, true);         // K051649 (SCC)
  out.set(cmd, head);
  out.set(tag, head + cmd.length);
  return { vgm: out, seconds: total / VGM_RATE, loopSeconds: loopOffset >= 0 ? (total - loopSample) / VGM_RATE : 0 };
}
