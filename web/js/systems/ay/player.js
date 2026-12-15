// The AY machines (ZX Spectrum 128, Amstrad CPC, Atari ST): the MSX's player
// with the AY-3-8910 / YM2149 at the machine's own clock. The engine works
// in MSX periods (PSG at 1.79 MHz); the chip gets them scaled to its clock,
// so notes sound at the same pitch.
import { MsxPlayer } from '../msx/player.js';
import { PSG, scaledRegs } from '../../psg.js';

// a PSG that takes MSX periods and plays them at its clock
class ScaledPSG extends PSG {
  constructor(sampleRate, clock) { super(sampleRate, clock); this.clock = clock; this.img = new Uint8Array(16); }
  write(r, v) {
    r &= 15;
    this.img[r] = v & 255;
    if (r <= 6 || r === 11 || r === 12) {
      const s = scaledRegs(this.img, this.clock);
      for (const k of [0, 1, 2, 3, 4, 5, 6, 11, 12]) this.reg[k] = s[k];
    } else super.write(r, v);
  }
}

// a player class for a machine: its chip clock and frame rates ({ hz: fps })
export function ayPlayer(clock, rates) {
  return class AyPlayer extends MsxPlayer {
    makeChips(sampleRate) { this.psg = new ScaledPSG(sampleRate, clock); this.scc = { render() {}, setMix() {}, setWave() {}, freq: [], vol: [] }; }
    setHz(hz) { this.hz = rates[hz] ? hz : +Object.keys(rates)[0]; this.samplesPerFrame = this.sampleRate / rates[this.hz]; }
    setMix(gain, pan) { this.psg.setMix(gain.slice(0, 3), pan.slice(0, 3)); }
    levels() { const l = super.levels(); l.ch = l.ch.slice(0, 3); return l; }
  };
}
