// HuC6280 sound (the PC Engine / TurboGrafx-16 PSG): six voices that each
// play a 32-step waveform of 5-bit samples at clock / (32 x period), with a
// 5-bit volume in 1.5 dB steps; voices 5 and 6 can play noise instead.
export const PCE_CLOCK = 3579545;

// volume 0-31: 1.5 dB a step, 0 is silent
const AMP = Array.from({ length: 32 }, (_, v) => (v ? 10 ** (-(31 - v) * 1.5 / 20) : 0));

export class HuC6280 {
  constructor(sampleRate) {
    this.clocksPerSample = PCE_CLOCK / sampleRate;
    this.wave = Array.from({ length: 6 }, () => new Uint8Array(32));
    this.per = new Uint16Array(6);
    this.vol = new Uint8Array(6);           // 0-31
    this.noise = new Uint8Array(6);         // noise on (voices 4, 5)
    this.nf = new Uint8Array(6);            // noise frequency 0-31 (higher: higher)
    this.pos = new Float64Array(6);
    this.npos = new Float64Array(6);
    this.lfsr = Uint32Array.from({ length: 6 }, () => 1);
    this.nout = new Float64Array(6);
    this.dcIn = new Float64Array(6);
    this.dcOut = new Float64Array(6);
    this.mixL = new Array(6).fill(1);
    this.mixR = new Array(6).fill(1);
    this.mix = new Array(6).fill(1);
    this.gain = 0.8;
  }

  setWave(v, bytes) { for (let i = 0; i < 32; i++) this.wave[v][i] = bytes[i] & 31; }

  setMix(gain, pan) {
    for (let c = 0; c < 6; c++) {
      const g = gain[c] ?? 1, a = ((pan[c] ?? 0) + 1) * Math.PI / 4;
      this.mixL[c] = g * Math.SQRT2 * Math.cos(a);
      this.mixR[c] = g * Math.SQRT2 * Math.sin(a);
      this.mix[c] = g;
    }
  }

  // add into outL (and outR) [offset .. offset+n); a tone sample is the
  // average of the wave over the time it covers (no harsh aliasing)
  render(outL, outR, offset, n) {
    const g = this.gain / 3 / 16;
    for (let c = 0; c < 6; c++) {
      const amp = AMP[this.vol[c]] * g;
      let dcIn = this.dcIn[c], dcOut = this.dcOut[c];
      if (!amp) {                            // silent: the output settles back to the middle
        if (!dcOut) continue;
        for (let i = 0; i < n; i++) dcOut *= 0.9995;
        this.dcOut[c] = Math.abs(dcOut) < 1e-6 ? 0 : dcOut;
        this.dcIn[c] = 0;
        continue;
      }
      if (this.noise[c]) {
        // a noise step every (31 - nf) x 64 clocks (nf 31: every 32)
        const k = 31 - (this.nf[c] & 31), step = this.clocksPerSample / (k ? k * 64 : 32);
        let p = this.npos[c], r = this.lfsr[c], o = this.nout[c];
        for (let i = 0; i < n; i++) {
          let acc = 0, left = step >= 1 ? step : 1, done = 0;
          if (step < 1) { acc = o; p += step; if (p >= 1) { p -= 1; r = next(r); o = r & 1 ? 31 : 0; } } else {
            while (done < left) {
              const part = Math.min(left - done, 1 - p);
              acc += o * part; p += part; done += part;
              if (p >= 1) { p -= 1; r = next(r); o = r & 1 ? 31 : 0; }
            }
            acc /= left;
          }
          const x = acc - 15.5, y = x - dcIn + 0.9995 * dcOut;
          dcIn = x; dcOut = y;
          out(outL, outR, offset + i, y * amp, this, c);
        }
        this.npos[c] = p; this.lfsr[c] = r; this.nout[c] = o;
      } else {
        const per = this.per[c] || 4096;
        if (per < 9) continue;               // (inaudible: above 12 kHz)
        const w = this.wave[c], step = this.clocksPerSample / per;   // wave steps per output sample
        let pos = this.pos[c];
        for (let i = 0; i < n; i++) {
          let x;
          if (step < 1) x = w[Math.floor(pos) & 31];
          else {
            let acc = 0, p = pos, left = step;
            while (left > 0) { const k = Math.floor(p), part = Math.min(left, k + 1 - p); acc += w[k & 31] * part; p += part; left -= part; }
            x = acc / step;
          }
          pos += step;
          if (pos >= 32) pos -= 32 * Math.floor(pos / 32);
          x -= 15.5;
          const y = x - dcIn + 0.9995 * dcOut;
          dcIn = x; dcOut = y;
          out(outL, outR, offset + i, y * amp, this, c);
        }
        this.pos[c] = pos;
      }
      this.dcIn[c] = dcIn; this.dcOut[c] = dcOut;
    }
  }
}

// the noise generator: an 18-bit shift register (taps 0, 1, 11, 12, 17),
// as in MAME and Mednafen; it repeats only after 131071 steps
export function next(r) { const b = (r ^ (r >> 1) ^ (r >> 11) ^ (r >> 12) ^ (r >> 17)) & 1; return (r >> 1) | (b << 17); }
function out(outL, outR, i, v, chip, c) {
  if (outR) { outL[i] += v * chip.mixL[c]; outR[i] += v * chip.mixR[c]; } else outL[i] += v * chip.mix[c];
}
