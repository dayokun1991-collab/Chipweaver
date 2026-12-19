// The NES's sound (the 2A03's APU): two pulse voices, a triangle, noise and
// the DPCM sample voice. Written as VGM does (0xB4: register 4000h + a), with
// the DPCM samples in its memory (a VGM data block). Each voice is followed
// event by event and averaged over an output sample; the voices are mixed
// with the usual linear approximation of the NES's mixer (so the Studio's
// mixer can set each voice's volume and panning).
import { ChanMix } from '../common/driver.js';

const DUTY = [[0, 1, 0, 0, 0, 0, 0, 0], [0, 1, 1, 0, 0, 0, 0, 0], [0, 1, 1, 1, 1, 0, 0, 0], [1, 0, 0, 1, 1, 1, 1, 1]];
const TRI = Array.from({ length: 32 }, (_, k) => (k < 16 ? 15 - k : k - 16));
export const NOISE_PER = [4, 8, 16, 32, 64, 96, 128, 160, 202, 254, 380, 508, 762, 1016, 2034, 4068];
export const DMC_RATE = [428, 380, 340, 320, 286, 254, 226, 214, 190, 160, 142, 128, 106, 84, 72, 54];
export const NES_CLOCK = 1789773, NES_PAL_CLOCK = 1662607;
// (a PAL 2A03 has its own noise and DPCM periods)
export const NOISE_PER_PAL = [4, 8, 14, 30, 60, 88, 118, 148, 188, 236, 354, 472, 708, 944, 1890, 3778];
export const DMC_RATE_PAL = [398, 354, 316, 298, 276, 236, 210, 198, 176, 148, 132, 118, 98, 78, 66, 50];
export const dmcRates = (clock) => (clock === NES_PAL_CLOCK ? DMC_RATE_PAL : DMC_RATE);
const LEN = [10, 254, 20, 2, 40, 4, 80, 6, 160, 8, 60, 10, 14, 12, 26, 14, 12, 16, 24, 18, 48, 20, 96, 22, 192, 24, 72, 26, 16, 28, 32, 30];
// linear mixer weights: pulse, pulse, triangle, noise, DPCM
const W = [0.00752, 0.00752, 0.00851, 0.00494, 0.00335];

export class NesApu {
  constructor(sampleRate, clock = NES_CLOCK) {
    this.setClock(clock, sampleRate);
    this.reg = new Uint8Array(0x20);
    this.ram = new Uint8Array(0x10000);
    this.len = new Int32Array(4);              // length counters (only 0 or not: the driver halts them)
    this.timer = new Float64Array(5).fill(1);
    this.seq = Int32Array.from([0, 0, 15, 0]);  // (the triangle starts at its 0 step: no thump at the start)
    this.lfsr = 1;
    this.enabled = 0;
    // DPCM
    this.dLevel = 0; this.dAddr = 0; this.dLeft = 0; this.dBits = 0; this.dShift = 0; this.dOn = false;
    this.mix = new ChanMix(5);
    this.gain = 1.6;
  }
  setClock(clock, sampleRate) { this.cps = clock / sampleRate; this.pal = clock === NES_PAL_CLOCK; }   // (cycles per output sample)
  write(_cmd, a, d) {
    a &= 0x1f; d &= 255;
    this.reg[a] = d;
    const ch = a >> 2;
    if (a === 0x15) {
      this.enabled = d;
      for (let c = 0; c < 4; c++) if (!(d & (1 << c))) this.len[c] = 0;
      if (!(d & 16)) this.dOn = false;
      else if (!this.dOn) this.dmcStart();
    } else if (a === 0x11) this.dLevel = d & 0x7f;
    else if ((a & 3) === 3 && ch < 4) {
      if (this.enabled & (1 << ch)) this.len[ch] = LEN[d >> 3];
      if (ch < 2) this.seq[ch] = 0;                       // (a pulse starts its cycle again)
    }
  }
  block(w) { if (w.block === 0xc2) this.ram.set(w.data.subarray ? w.data : Uint8Array.from(w.data), w.addr & 0xffff); }
  dmcStart() {
    this.dAddr = 0xc000 + this.reg[0x12] * 64;
    this.dLeft = this.reg[0x13] * 16 + 1;
    this.dBits = 0; this.dOn = true;
  }

  // the period (CPU cycles per step) and the level of a voice now
  period(c) {
    const r = this.reg;
    if (c < 2) return 2 * (((r[c * 4 + 3] & 7) << 8 | r[c * 4 + 2]) + 1);
    if (c === 2) return ((r[11] & 7) << 8 | r[10]) + 1;
    if (c === 3) return (this.pal ? NOISE_PER_PAL : NOISE_PER)[r[14] & 15];
    return (this.pal ? DMC_RATE_PAL : DMC_RATE)[r[0x10] & 15];
  }
  level(c) {
    const r = this.reg;
    if (c < 2) {
      const t = (r[c * 4 + 3] & 7) << 8 | r[c * 4 + 2];
      const sw = r[c * 4 + 1], target = t + (t >> (sw & 7));
      if (!this.len[c] || t < 8 || (!(sw & 8) && target > 0x7ff)) return 0;
      return DUTY[r[c * 4] >> 6][this.seq[c]] ? r[c * 4] & 15 : 0;
    }
    if (c === 2) return TRI[this.seq[2]];
    if (c === 3) return this.len[3] && !(this.lfsr & 1) ? r[12] & 15 : 0;
    return this.dLevel;
  }
  step(c) {
    if (c < 2) this.seq[c] = (this.seq[c] + 1) & 7;
    else if (c === 2) {
      const t = (this.reg[11] & 7) << 8 | this.reg[10];
      if (this.len[2] && (this.reg[8] & 0x7f) && t >= 2) this.seq[2] = (this.seq[2] + 1) & 31;   // (ultrasonic: it holds)
    } else if (c === 3) {
      const fb = (this.lfsr ^ (this.lfsr >> (this.reg[14] & 0x80 ? 6 : 1))) & 1;
      this.lfsr = (this.lfsr >> 1) | (fb << 14);
    } else if (this.dOn) {
      if (!this.dBits) {
        if (!this.dLeft) { if (this.reg[0x10] & 0x40) this.dmcStart(); else { this.dOn = false; return; } }
        this.dShift = this.ram[this.dAddr]; this.dAddr = this.dAddr === 0xffff ? 0x8000 : this.dAddr + 1;
        this.dLeft--; this.dBits = 8;
      }
      if (this.dShift & 1) { if (this.dLevel <= 125) this.dLevel += 2; } else if (this.dLevel >= 2) this.dLevel -= 2;
      this.dShift >>= 1; this.dBits--;
    }
  }

  render(outL, outR, offset, n) {
    for (let c = 0; c < 5; c++) {
      const w = W[c] * this.gain;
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
        this.mix.add(outL, outR, offset + i, c, (acc / this.cps) * w);
      }
    }
  }
}
