// The player and the VGM export of the systems in systems/common: the
// engine plays the song, the system's driver turns what each voice plays
// into register writes, and the chip emulations play those writes (live) or
// the VGM file keeps them (export). Writes are VGM commands:
//   [cmd, addr, data, t?]  a chip register (t: seconds after the frame starts)
//   [cmd, data, t?]        for chips written a byte at a time (SN76489: 0x50, Game Gear stereo: 0x4F)
//   { block: type, addr, data }  a VGM data block (NES DPCM memory)
//   { block: type, romSize, start, data }  a part of a chip's ROM (YM2610 sample memories)
import { MsxPlayer } from '../msx/player.js';
import { playFrames, gd3, VGM_RATE } from '../../vgm.js';
import { insNumber } from './voices.js';

const ONE_BYTE = new Set([0x4f, 0x50, 0x30, 0x3f]);    // commands with a data byte and no address
export const isOneByte = (cmd) => ONE_BYTE.has(cmd);

// per-channel volume and panning (the mixer) for a chip emulation, and a
// DC blocker per channel (the chips' outputs are AC coupled)
export class ChanMix {
  constructor(n) {
    this.l = new Float64Array(n).fill(1); this.r = new Float64Array(n).fill(1); this.m = new Float64Array(n).fill(1);
    this.dcIn = new Float64Array(n); this.dcOut = new Float64Array(n);
  }
  set(ch, gain = 1, pan = 0) {
    const a = (pan + 1) * Math.PI / 4;
    this.l[ch] = gain * Math.SQRT2 * Math.cos(a); this.r[ch] = gain * Math.SQRT2 * Math.sin(a); this.m[ch] = gain;
  }
  // a channel's sample x (around 0 or not): DC removed, added into the
  // outputs (gl, gr: the chip's own panning, 0 or 1 a side)
  add(outL, outR, i, ch, x, gl = 1, gr = 1) {
    let y = x - this.dcIn[ch] + 0.9995 * this.dcOut[ch];
    if (y > -1e-18 && y < 1e-18) y = 0;    // (no denormals: they are very slow)
    this.dcIn[ch] = x; this.dcOut[ch] = y;
    if (outR) { outL[i] += y * this.l[ch] * gl; outR[i] += y * this.r[ch] * gr; } else outL[i] += y * this.m[ch] * Math.max(gl, gr);
  }
}

// A system's player. Subclasses set:
//   static SIZE, Engine, Driver, RATES ({ hz: fps })
//   makeChips(sampleRate)  this.chips = { cmd: chip, … } (chip.write(cmd, a, d), chip.render(outL, outR, i, n))
//   route(voice)           [chip, channel] for the mixer
export class VPlayer extends MsxPlayer {
  constructor(sampleRate, data = new Uint8Array(new.target.SIZE), hz = 60) {
    super(sampleRate, data, hz);
    this.timed = [];
    this.tpos = 0;
  }
  makeEngine(data) { return new this.constructor.Engine(data); }
  makeChips(sampleRate) {
    this.chipList = this.createChips(sampleRate);
    this.byCmd = new Map();
    for (const [cmds, chip] of this.chipList) for (const c of cmds) this.byCmd.set(c, chip);
    this.driver = new this.constructor.Driver();
    this.fresh = true;
  }
  setHz(hz) {
    const r = this.constructor.RATES;
    this.hz = r[hz] ? hz : +Object.keys(r)[0];
    this.samplesPerFrame = this.sampleRate / r[this.hz];
    if (this.driver) this.driver.hz = this.hz;
  }
  // a changed song (an edit, also while it plays): what the chips hold that
  // comes from the song (sample memory) is written again; the rest stays
  setSong(data) {
    this.engine.data.set(data);
    if (!this.fresh) for (const w of this.driver.songChanged?.(this.engine.data) || []) this.write(w);
  }
  setMix(gain, pan) {
    this.engine.voiceList.forEach((_, v) => { const r = this.route(v); if (r) r[0].mix.set(r[1], gain[v] ?? 1, pan[v] ?? 0); });
    this.driver.pan = pan.slice();
  }
  setMute(mute) { this.engine.voiceList.forEach((c, i) => { c.mute = mute[i] ? 1 : 0; }); }
  levels() {
    const e = this.engine;
    return {
      playing: e.playing,
      ch: e.voiceList.map((c) => ({ vol: c.active ? Math.min(15, c.ovol) : 0, ins: c.ins, step: c.step, active: c.active, cur: insNumber(c) })),
      sfx: null,
    };
  }
  command(m) {
    const e = this.engine;
    switch (m.type) {
      case 'jam': e.jam(m.ch, m.note, (m.ins & 15) << 4, 0, 0, m.cut, m.byte ?? null); break;
      case 'jamoff': if (!e.playing) e.voice(m.ch).active = 0; break;
    }
  }

  write(w) {
    if (!Array.isArray(w)) { this.byCmd.get('block')?.block?.(w); return; }
    const chip = this.byCmd.get(w[0]);
    if (!chip) return;
    if (isOneByte(w[0])) chip.write(w[0], 0, w[1]); else chip.write(w[0], w[1], w[2]);
  }
  frame() {
    const e = this.engine;
    e.frame();
    const d = this.driver;
    if (this.fresh) { this.fresh = false; d.reset(); for (const w of d.init(e.data)) this.write(w); }
    this.timed.length = 0; this.tpos = 0; this.sinceFrame = 0;
    for (const w of d.frame(e.voices(), e)) {
      const t = Array.isArray(w) ? w[isOneByte(w[0]) ? 2 : 3] : 0;
      if (t > 0) this.timed.push([t * this.sampleRate, w]); else this.write(w);
    }
    this.timed.sort((a, b) => a[0] - b[0]);
    if (this.onFrame) this.onFrame(e);
  }
  render(outL, outR, i, k) { for (const [, chip] of this.chipList) chip.render(outL, outR, i, k); }

  // (as Synth.process, with the timed writes of this system's driver)
  process(outL, n, outR = null) {
    let i = 0;
    this.wrapList.length = 0;
    outL.fill(0, 0, n); if (outR) outR.fill(0, 0, n);
    while (i < n) {
      if (this.untilFrame <= 0) {
        const was = this.wrapped, n0 = this.wraps;
        this.frame();
        if (!was && this.wrapped) this.wrapAt = i;
        if (this.wraps !== n0) this.wrapList.push(i);
        this.untilFrame += this.samplesPerFrame;
      }
      const w = this.timed;
      while (this.tpos < w.length && w[this.tpos][0] <= this.sinceFrame) this.write(w[this.tpos++][1]);
      let k = Math.min(n - i, Math.ceil(this.untilFrame));
      if (this.tpos < w.length) k = Math.max(1, Math.min(k, Math.ceil(w[this.tpos][0] - this.sinceFrame)));
      this.render(outL, outR, i, k);
      this.untilFrame -= k;
      this.sinceFrame += k;
      i += k;
    }
  }
}

// The VGM file of a song: the driver's writes frame by frame (VGM 1.61); the
// part from the song's loop point is what players loop.
//   header(view): sets the chips' clocks; system: the name in the tag
export function makeDriverVgm(songData, { Engine, Driver, fps, hz = 60, header, system, title = '', date = '', mixer = null }) {
  // where the loop starts (a first pass), then the writes
  // (the voices' state at a row, for the loop: what they play, not how many notes they started)
  const state = (en) => en.voices().map((v) => (v.active ? `${v.per},${v.vol},${v.env | 0},${v.tone},${v.noise},${v.byte},${v.note},${v.smp}` : '-')).join(';');
  const probe = playFrames(songData, { engine: new Engine(songData.slice()), snap: () => 0, state });
  const e = new Engine(songData.slice()), drv = new Driver();
  drv.hz = hz;
  if (mixer) drv.pan = mixer.pan.slice();
  e.playStart(1, 0, 0);
  const cmd = [], perFrame = VGM_RATE / fps;
  let acc = 0, total = 0, loopOffset = -1, loopSample = 0;
  const wait = (n) => {
    while (n > 0) {
      const k = Math.min(n, 65535);
      if (k === 735) cmd.push(0x62); else if (k === 882) cmd.push(0x63); else if (k <= 16) cmd.push(0x6f + k); else cmd.push(0x61, k & 255, k >> 8);
      n -= k;
    }
  };
  const put = (w) => {
    if (!Array.isArray(w)) {                         // a data block
      const u32 = (x) => [x & 255, (x >> 8) & 255, (x >> 16) & 255, (x >>> 24) & 255];
      const head = w.romSize != null ? [...u32(w.romSize), ...u32(w.start)]      // a ROM image's part (types 0x80-0xBF)
        : w.addr != null ? [w.addr & 255, w.addr >> 8] : [];
      const len = head.length + w.data.length;
      cmd.push(0x67, 0x66, w.block, ...u32(len), ...head);
      for (let i = 0; i < w.data.length; i++) cmd.push(w.data[i]);      // (a big block: not as arguments)
    } else if (isOneByte(w[0])) cmd.push(w[0], w[1] & 255);
    else cmd.push(w[0], w[1] & 255, w[2] & 255);
  };
  for (const w of drv.init(e.data)) put(w);
  for (let i = 0; i < probe.frames.length; i++) {
    if (i === probe.loopStart) { loopOffset = cmd.length; loopSample = total; drv.reset(); }
    e.frame();
    acc += perFrame;
    const n = Math.floor(acc);
    acc -= n;
    const now = [], later = [];
    for (const w of drv.frame(e.voices(), e)) {
      const t = Array.isArray(w) ? w[isOneByte(w[0]) ? 2 : 3] : 0;
      if (t > 0) later.push([Math.min(n, Math.round(t * VGM_RATE)), w]); else now.push(w);
    }
    now.forEach(put);
    later.sort((a, b) => a[0] - b[0]);
    let done = 0;
    for (const [at, w] of later) { wait(at - done); done = at; put(w); }
    wait(n - done);
    total += n;
  }
  cmd.push(0x66);
  const tag = gd3({ title, date, system, notes: 'Made with Chipweaver' });
  const head = 0x100, size = head + cmd.length + tag.length;
  const out = new Uint8Array(size), v = new DataView(out.buffer);
  out.set([0x56, 0x67, 0x6d, 0x20], 0);              // "Vgm "
  v.setUint32(0x04, size - 0x04, true);
  v.setUint32(0x08, 0x161, true);                    // version 1.61
  v.setUint32(0x14, head + cmd.length - 0x14, true);
  v.setUint32(0x18, total, true);
  if (loopOffset >= 0) {
    v.setUint32(0x1c, head + loopOffset - 0x1c, true);
    v.setUint32(0x20, total - loopSample, true);
  }
  v.setUint32(0x24, hz, true);
  v.setUint32(0x34, head - 0x34, true);
  header(v);
  out.set(cmd, head);
  out.set(tag, head + cmd.length);
  return { vgm: out, seconds: total / VGM_RATE, loopSeconds: loopOffset >= 0 ? (total - loopSample) / VGM_RATE : 0 };
}
