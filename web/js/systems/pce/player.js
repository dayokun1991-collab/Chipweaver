// The PC Engine system's player: its engine (pce/engine.js) and the HuC6280
// chip, driven the same way as the MSX player (see systems/audio.js).
import { MsxPlayer } from '../msx/player.js';
import { PceEngine } from './engine.js';
import { HuC6280 } from './huc6280.js';
import { SCCWBASE, WAVESZ, SCCIBASE, INSSZ } from '../../mtk.js';

// the PC Engine's video rate (NTSC: 59.83 Hz)
export const PCE_HZ = 59.826;

export class PcePlayer extends MsxPlayer {
  makeEngine(data) { return new PceEngine(data); }
  makeChips(sampleRate) { this.chip = new HuC6280(sampleRate); this.waveKey = null; }

  setHz() { this.hz = 60; this.samplesPerFrame = this.sampleRate / PCE_HZ; }
  setSong(data) { this.engine.data.set(data); this.waveKey = null; }
  setMix(gain, pan) { this.huc().setMix(gain, pan); }
  setMute(mute) { this.engine.voiceList.forEach((c, i) => { c.mute = mute[i] ? 1 : 0; }); }
  huc() { return this.chip; }

  levels() {
    const e = this.engine;
    return {
      playing: e.playing,
      ch: e.voiceList.map((c) => ({
        vol: c.active ? c.ovol : 0, ins: c.ins, step: c.step, active: c.active,
        cur: Math.round((c.insOff - SCCIBASE) / INSSZ),
      })),
      sfx: null,
    };
  }

  frame() {
    const e = this.engine, chip = this.huc(), d = e.data;
    e.frame();
    if (!this.waveKey) this.waveKey = new Array(6).fill('');
    e.voices().forEach((o, v) => {
      chip.per[v] = o.per & 4095;
      chip.vol[v] = o.vol ? o.vol * 2 + 1 : 0;
      chip.noise[v] = o.noise; chip.nf[v] = o.nf;
      if (o.noise) return;
      // a waveform's 8-bit samples, as 5-bit ones; a different one is written
      // with the voice off, which restarts it (as in the VGM export)
      const a = SCCWBASE + o.wave * WAVESZ;
      const w = Array.from(d.subarray(a, a + WAVESZ), (b) => (((b << 24) >> 24) + 128) >> 3), key = w.join(',');
      if (key !== this.waveKey[v]) { this.waveKey[v] = key; chip.setWave(v, w); chip.pos[v] = 0; }
    });
    this.writes.length = 0; this.wpos = 0; this.sinceFrame = 0;
    if (this.onFrame) this.onFrame(e);
  }

  render(outL, outR, i, k) { this.huc().render(outL, outR, i, k); }

  command(m) {
    const e = this.engine;
    switch (m.type) {
      case 'jam': e.jam(m.ch, m.note, (m.ins & 15) << 4, 0, 0, m.cut, m.byte ?? null); break;
      case 'jamoff': if (!e.playing) e.voice(m.ch).active = 0; break;
    }
  }
}
