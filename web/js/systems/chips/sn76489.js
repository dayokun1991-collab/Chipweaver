// Texas Instruments SN76489 (Sega's version in the Master System, Game Gear
// and Mega Drive): three square-wave voices and one noise voice, 4-bit
// attenuation in 2 dB steps. Written as VGM does: a byte at a time (0x50),
// and the Game Gear's stereo byte (0x4F).
import { ChanMix } from '../common/driver.js';

const AMP = Array.from({ length: 16 }, (_, a) => (a === 15 ? 0 : 10 ** (-2 * a / 20)));

export class SN76489 {
  constructor(sampleRate, clock = 3579545) {
    this.ticks = clock / 16 / sampleRate;     // counter ticks per output sample
    this.tone = new Uint16Array(3);
    this.att = Uint8Array.from([15, 15, 15, 15]);
    this.noise = 0;
    this.latch = 0;
    this.cnt = new Int32Array(4);
    this.out = Uint8Array.from([1, 1, 1, 0]);
    this.nff = 0;                             // the noise counter's flip-flop
    this.lfsr = 0x8000;
    this.stereo = 0xff;
    this.acc = 0;
    this.lv = new Float64Array(4);
    this.mix = new ChanMix(4);
    this.gain = 0.25;
  }

  write(cmd, _a, d) {
    if (cmd === 0x4f) { this.stereo = d & 255; return; }
    if (d & 0x80) this.latch = (d >> 4) & 7;
    const ch = this.latch >> 1;
    if (this.latch & 1) { this.att[ch] = d & 15; return; }
    if (ch === 3) { this.noise = d & 7; this.lfsr = 0x8000; return; }
    this.tone[ch] = d & 0x80 ? (this.tone[ch] & 0x3f0) | (d & 15) : (this.tone[ch] & 15) | ((d & 0x3f) << 4);
  }

  tick() {
    for (let c = 0; c < 3; c++) {
      if (--this.cnt[c] <= 0) {
        const n = this.tone[c];
        this.cnt[c] = n || 1;
        this.out[c] = n <= 1 ? 1 : this.out[c] ^ 1;     // (0 or 1: a steady level)
      }
    }
    if (--this.cnt[3] <= 0) {
      const r = this.noise & 3;
      this.cnt[3] = r === 3 ? (this.tone[2] || 1) : 0x10 << r;
      this.nff ^= 1;
      if (this.nff) {                                   // a rising edge shifts the register
        const fb = this.noise & 4 ? ((this.lfsr ^ (this.lfsr >> 3)) & 1) : this.lfsr & 1;
        this.lfsr = (this.lfsr >> 1) | (fb << 15);
        this.out[3] = this.lfsr & 1;
      }
    }
    for (let c = 0; c < 4; c++) if (this.out[c]) this.lv[c] += AMP[this.att[c]];
  }

  render(outL, outR, offset, n) {
    const g = this.gain;
    for (let i = 0; i < n; i++) {
      this.acc += this.ticks;
      this.lv.fill(0);
      let k = 0;
      while (this.acc >= 1) { this.tick(); k++; this.acc -= 1; }
      for (let c = 0; c < 4; c++) {
        const x = k ? (this.lv[c] / k) * g : this.mix.dcIn[c];
        if (outR) {
          // the Game Gear's stereo: a voice on the left, the right or both
          const l = (this.stereo >> (4 + c)) & 1, r = (this.stereo >> c) & 1;
          const y = x - this.mix.dcIn[c] + 0.9995 * this.mix.dcOut[c];
          this.mix.dcIn[c] = x; this.mix.dcOut[c] = y;
          outL[offset + i] += y * this.mix.l[c] * l; outR[offset + i] += y * this.mix.r[c] * r;
        } else this.mix.add(outL, null, offset + i, c, x);
      }
    }
  }
}

// The writes for a frame: the SN76489's voices from what the engine's voices
// play. tones: the engine voices on the three square-wave voices (or -1),
// noise: the one on the noise voice; ratio: the chip's clock against the
// NTSC one (PAL machines run it a little slower).
export class SnWriter {
  constructor(cmd = 0x50) { this.cmd = cmd; this.reset(); }
  reset() { this.tone = [-1, -1, -1]; this.att = [-1, -1, -1, -1]; this.nreg = -1; this.stereo = -1; this.ntrig = -1; }
  frame(w, tones, noise, ratio = 1, pan = []) {
    // a period (10 bits: a note too low for it plays octaves up)
    const cmd = this.cmd, per = (v, div = 1) => {
      let p = v.per * ratio / div;
      while (p > 1023) p /= 2;
      return Math.max(1, Math.round(p));
    };
    // noise "follows voice C": C's period gives the noise its pitch (the
    // periodic kind repeats every 16 steps: C plays 4 octaves up for it)
    const follow = noise && (noise.byte & 3) === 3 && noise.vol && (noise.tone || noise.noise);
    tones.forEach((v, c) => {
      let p = v ? per(v) : 1, a = v && v.tone && v.vol ? 15 - v.vol : 15;
      // (C itself is silent then: its period is the noise's, not its own note)
      if (c === 2 && follow) { p = per(noise, noise.byte & 4 ? 1 : 16); a = 15; }
      if (p !== this.tone[c]) { w.push([cmd, 0x80 | (c << 5) | (p & 15)], [cmd, (p >> 4) & 0x3f]); this.tone[c] = p; }
      if (a !== this.att[c]) { w.push([cmd, 0x90 | (c << 5) | a]); this.att[c] = a; }
    });
    if (noise) {
      const reg = noise.byte & 7, a = (noise.tone || noise.noise) && noise.vol ? 15 - noise.vol : 15;
      // a new note starts the noise register again (the same drum each time)
      if (reg !== this.nreg || (noise.trig !== this.ntrig && a < 15)) { w.push([cmd, 0xe0 | reg]); this.nreg = reg; }
      this.ntrig = noise.trig;
      if (a !== this.att[3]) { w.push([cmd, 0xf0 | a]); this.att[3] = a; }
    }
    // the Game Gear's stereo, when the mixer pans a voice (nearly) hard to one side
    let st = 0;
    for (let c = 0; c < 4; c++) { const p = pan[c] ?? 0; if (p < 0.75) st |= 0x10 << c; if (p > -0.75) st |= 1 << c; }
    if (st !== 0xff || this.stereo >= 0) { if (st !== this.stereo) { w.push([cmd === 0x50 ? 0x4f : 0x3f, st]); this.stereo = st; } }
    return w;
  }
}
