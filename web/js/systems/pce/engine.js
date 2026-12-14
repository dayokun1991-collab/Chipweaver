// The PC Engine's player: the MSXTRACK engine (engine.js) with every voice
// playing the wavetable instruments. Voices A-C are the engine's first three
// channels, D-F its first three SCC channels; after each frame, voices()
// gives what each of the six plays (period, volume, waveform or noise).
import { Engine } from '../../engine.js';

export class PceEngine extends Engine {
  // (the instruments of every voice are the wavetable ones)
  resetChans() {
    super.resetChans();
    this.withScc(() => { for (const c of this.ch) this.setInstr(c, 1); });
  }
  processRow() { this.withScc(() => super.processRow()); }
  frame() { return this.withScc(() => super.frame()); }
  jam(...a) { return this.withScc(() => super.jam(...a)); }
  sfx(...a) { return this.withScc(() => super.sfx(...a)); }
  smpNote() {}                     // (no sample drums on the PC Engine)

  // the six voices' channels
  get voiceList() { return [...this.ch, this.scc[0], this.scc[1], this.scc[2]]; }

  // what each voice plays this frame: { per, vol (0-15), wave, noise, nf }
  // (noise only on voices E and F, as on the chip; the step's wave byte is
  // then the noise pitch)
  voices() {
    return this.voiceList.map((c, v) => {
      const noise = v >= 4 && (c.omix & 2) ? 1 : 0, tone = c.omix & 1;
      return { per: c.opl, vol: c.mute || !(tone || noise) ? 0 : Math.min(15, c.ovol), wave: c.onoi & 31, noise, nf: c.onoi & 31 };
    });
  }
}
