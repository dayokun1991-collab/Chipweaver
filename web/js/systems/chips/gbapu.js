// The Game Boy's sound (DMG): two pulse voices, a wave voice (32 4-bit
// samples) and noise; each voice to the left, the right or both (NR51).
// Written as VGM does (0xB3: register FF10h + a). Each voice is followed
// event by event and averaged over an output sample.
import { ChanMix } from '../common/driver.js';

const DUTY = [[0, 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 1, 1, 1], [0, 1, 1, 1, 1, 1, 1, 0]];
export const GB_CLOCK = 4194304;
const WAVE_SHIFT = [4, 0, 1, 2];                       // NR32: mute, 100%, 50%, 25%

export class GbApu {
  constructor(sampleRate) {
    this.cps = GB_CLOCK / sampleRate;                  // clock cycles per output sample
    this.reg = new Uint8Array(0x30);
    this.on = [false, false, false, false];
    this.vol = new Uint8Array(4);
    this.timer = new Float64Array(4).fill(1);
    this.seq = new Int32Array(3);
    this.lfsr = 0x7fff;
    this.mix = new ChanMix(4);
    this.gain = 0.02;
  }
  write(_cmd, a, d) {
    a &= 0x3f; d &= 255;
    if (a >= 0x30) return;
    this.reg[a] = d;
    const trig = d & 0x80;
    if (a === 0x04 && trig) this.start(0);
    else if (a === 0x09 && trig) this.start(1);
    else if (a === 0x0e && trig) this.start(2);
    else if (a === 0x13 && trig) this.start(3);
    else if (a === 0x0a && !(d & 0x80)) this.on[2] = false;           // the wave voice's DAC off
    else if (a === 0x02 && !(d & 0xf8)) this.on[0] = false;          // a voice's DAC off: silent at once
    else if (a === 0x07 && !(d & 0xf8)) this.on[1] = false;
    else if (a === 0x11 && !(d & 0xf8)) this.on[3] = false;
    else if (a === 0x16 && !(d & 0x80)) this.on.fill(false);
  }
  start(c) {
    const r = this.reg;
    if (c === 2) { this.on[2] = !!(r[0x0a] & 0x80); this.seq[2] = 0; return; }
    const env = r[[0x02, 0x07, 0, 0x11][c]];
    this.on[c] = !!(env & 0xf8);
    this.vol[c] = env >> 4;
    if (c === 3) this.lfsr = 0x7fff;
  }
  period(c) {
    const r = this.reg;
    if (c < 2) { const b = c * 5; return (2048 - (((r[b + 4] & 7) << 8) | r[b + 3])) * 4; }   // 8 steps a cycle
    if (c === 2) return (2048 - (((r[0x0e] & 7) << 8) | r[0x0d])) * 2;                        // 32 steps a cycle
    const n = r[0x12], div = n & 7;
    return (div ? div * 16 : 8) << (n >> 4);
  }
  // a voice's output: its DAC turns 0…15 into +…−, around the middle; a DAC
  // that is off gives the middle (so a note ended by turning it off does not thump)
  level(c) {
    const r = this.reg;
    if (!(r[0x16] & 0x80) || !(c === 2 ? r[0x0a] & 0x80 : r[[2, 7, 0, 0x11][c]] & 0xf8)) return 0;
    return 7.5 - this.digital(c);
  }
  digital(c) {
    if (!this.on[c]) return 0;
    const r = this.reg;
    if (c < 2) return DUTY[r[c * 5 + 1] >> 6][this.seq[c]] ? this.vol[c] : 0;
    if (c === 2) { const b = r[0x20 + (this.seq[2] >> 1)]; return (this.seq[2] & 1 ? b & 15 : b >> 4) >> WAVE_SHIFT[(r[0x0c] >> 5) & 3]; }
    return this.lfsr & 1 ? 0 : this.vol[3];
  }
  step(c) {
    if (c < 2) this.seq[c] = (this.seq[c] + 1) & 7;
    else if (c === 2) this.seq[2] = (this.seq[2] + 1) & 31;
    else {
      const fb = (this.lfsr ^ (this.lfsr >> 1)) & 1;
      this.lfsr = (this.lfsr >> 1) | (fb << 14);
      if (this.reg[0x12] & 8) this.lfsr = (this.lfsr & ~0x40) | (fb << 6);   // the short kind: 7 bits
    }
  }
  render(outL, outR, offset, n) {
    const r = this.reg, nr51 = r[0x15], nr50 = r[0x14];
    const ml = ((nr50 >> 4) & 7) + 1, mr = (nr50 & 7) + 1;
    for (let c = 0; c < 4; c++) {
      const g = this.gain, sl = (nr51 >> (4 + c)) & 1, sr = (nr51 >> c) & 1;
      for (let i = 0; i < n; i++) {
        let left = this.cps, acc = 0;
        while (this.timer[c] <= left) {
          acc += this.level(c) * this.timer[c];
          left -= this.timer[c];
          this.step(c);
          this.timer[c] = this.period(c);
        }
        acc += this.level(c) * left;
        this.timer[c] -= left;
        const x = (acc / this.cps) * g;
        if (outR) {
          const m = this.mix, y = x - m.dcIn[c] + 0.9995 * m.dcOut[c];
          m.dcIn[c] = x; m.dcOut[c] = y;
          outL[offset + i] += y * m.l[c] * sl * ml / 8; outR[offset + i] += y * m.r[c] * sr * mr / 8;
        } else this.mix.add(outL, null, offset + i, c, x * ((sl * ml + sr * mr) / 16));
      }
    }
  }
}
