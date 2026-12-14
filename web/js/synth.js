// Engine + PSG driven at the MSX video frame rate. Used by the audio
// worklet for live playback and by the exporter for offline rendering.
import { Engine, burstTimes } from './engine.js';
import { PSG } from './psg.js';
import { SCC } from './scc.js';
import { S_LEN } from './mtk.js';

export class Synth {
  constructor(sampleRate, data, hz = 60) {
    this.sampleRate = sampleRate;
    this.engine = this.makeEngine(data);
    this.makeChips(sampleRate);
    this.setHz(hz);
    this.untilFrame = 0;
    this.writes = [];           // sample drum writes in this frame: [sample position, reg, value]
    this.wpos = 0;
    this.sinceFrame = 0;        // output samples since the frame started
    this.wrapped = false;       // the song has gone round to its loop point
    this.wraps = 0;             // how many times
    this.wrapList = [];         // the sample positions of the wraps in the last process() call
    this.onFrame = null;
    // notice the end of the song: the player picks the next position while
    // it reads the last row, so the wrap is when the row after that starts
    const e = this.engine, setOrd = e.setOrd.bind(e), processRow = e.processRow.bind(e);
    let pending = false;
    e.setOrd = (pos) => {
      if (e.playing === 1 && (pos >= e.data[S_LEN] || pos <= e.ordpos)) pending = true;
      setOrd(pos);
    };
    e.processRow = () => {
      if (pending) { pending = false; this.wrapped = true; this.wraps++; }
      processRow();
    };
  }

  makeEngine(data) { return new Engine(data); }
  makeChips(sampleRate) { this.psg = new PSG(sampleRate); this.scc = new SCC(sampleRate); }

  // the real MSX video rates: NTSC 59.92 Hz, PAL 50.16 Hz
  setHz(hz) { this.hz = hz; this.samplesPerFrame = this.sampleRate / (hz === 50 ? 50.159 : 59.923); }

  // a changed song: the SCC waveforms are loaded again (a redrawn wave keeps its number)
  setSong(data) { this.engine.data.set(data); this.engine.sccWlast.fill(255); }

  // mixer: gain and pan per voice (0-2 PSG, 3-7 SCC)
  setMix(gain, pan) {
    this.psg.setMix(gain.slice(0, 3), pan.slice(0, 3));
    this.scc.setMix(gain.slice(3), pan.slice(3));
  }

  frame() {
    const e = this.engine;
    const trig = e.frame();
    for (let r = 0; r < 13; r++) this.psg.write(r, e.reg[r]);
    if (trig) this.psg.write(13, e.reg[13]);
    const r = e.sccReg, scc = this.scc;          // the SCC voices
    for (let v = 0; v < 5; v++) { scc.freq[v] = r[v * 2] | ((r[v * 2 + 1] & 15) << 8); scc.vol[v] = r[10 + v] & 15; }
    scc.enable = r[15];
    for (let w = 0; w < 4; w++) scc.setWave(w, e.sccWave[w]);
    this.writes.length = 0; this.wpos = 0; this.sinceFrame = 0;
    const b = e.burst;
    if (b) {                    // sample drums: each sample at its own time in the frame
      this.psg.write(8 + b.ch, b.pre);
      const t = burstTimes(b.vals.length), reg = 8 + b.ch;
      for (let i = 0; i < b.vals.length; i++) this.writes.push([t[i] * this.sampleRate, reg, b.vals[i]]);
    }
    if (this.onFrame) this.onFrame(e);
  }

  // the sound chips' samples for [i, i+k)
  render(outL, outR, i, k) {
    this.psg.render(outL, outR, i, k);
    this.scc.render(outL, outR, i, k);
  }

  // samples into outL[0..n) (and outR for stereo)
  process(outL, n, outR = null) {
    let i = 0;
    this.wrapList.length = 0;
    while (i < n) {
      if (this.untilFrame <= 0) {
        const was = this.wrapped, n0 = this.wraps;
        this.frame();
        if (!was && this.wrapped) this.wrapAt = i;   // sample where the loop starts
        if (this.wraps !== n0) this.wrapList.push(i);
        this.untilFrame += this.samplesPerFrame;
      }
      const w = this.writes;
      while (this.wpos < w.length && w[this.wpos][0] <= this.sinceFrame) {
        this.psg.write(w[this.wpos][1], w[this.wpos][2]);
        this.wpos++;
      }
      let k = Math.min(n - i, Math.ceil(this.untilFrame));
      if (this.wpos < w.length) k = Math.max(1, Math.min(k, Math.ceil(w[this.wpos][0] - this.sinceFrame)));
      this.render(outL, outR, i, k);
      this.untilFrame -= k;
      this.sinceFrame += k;
      i += k;
    }
  }
}
