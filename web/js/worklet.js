// AudioWorklet: plays the song live with the player of the song's system
// (systems/audio.js) and reports the position to the page.
import { createPlayer } from './systems/audio.js';

class MsxTrackProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.volume = 0.8;
    this.hz = 60;
    this.use('msx');
    this.port.onmessage = (ev) => this.command(ev.data);
  }

  // a player for this system (a new song of another system)
  use(system) {
    this.system = system;
    this.player = createPlayer(system, sampleRate, undefined, this.hz);
    this.frames = 0;
    this.player.onFrame = () => {
      const p = this.player;
      if (p.rowStarted()) this.port.postMessage({ type: 'pos', ...p.where() });
      if (++this.frames % 2 === 0) this.port.postMessage({ type: 'levels', ...p.levels() });
    };
  }

  command(m) {
    const p = this.player;
    switch (m.type) {
      case 'system':
        if (m.system === this.system) break;
        try { this.use(m.system); } catch (err) { this.port.postMessage({ type: 'error', message: err.message }); }
        break;
      case 'song': p.setSong(m.data); break;
      case 'play': p.playSong(m.ord, m.row); this.port.postMessage({ type: 'pos', ord: m.ord, row: m.row, playing: 1 }); break;   // (a pattern: 'playpat')
      case 'playpat': p.playPattern(m.pat, m.row); this.port.postMessage({ type: 'pos', ord: -1, pat: m.pat, row: m.row, playing: 2 }); break;
      case 'stop': p.stop(); this.port.postMessage({ type: 'pos', ...p.stoppedAt() }); break;
      case 'mix': p.setMix(m.gain, m.pan); break;
      case 'mute': p.setMute(m.mute); break;
      case 'hz': this.hz = m.hz; p.setHz(m.hz); break;
      case 'volume': this.volume = m.volume; break;
      default: p.command(m);                      // the system's own (preview notes, sound effects…)
    }
  }

  process(inputs, outputs) {
    const out = outputs[0];
    const left = out[0], right = out[1] || null;
    left.fill(0); right?.fill(0);               // (some players add into the buffer)
    this.player.process(left, left.length, right);
    // the volume, and a limiter: loud chords are turned down for a moment
    // instead of clipping (the exports scale the whole file instead)
    const v = this.volume;
    let env = this.env || 0;
    for (let i = 0; i < left.length; i++) {
      const a = Math.max(Math.abs(left[i]), right ? Math.abs(right[i]) : 0) * v;
      env = a > env ? a : env * 0.9997;
      const g = env > 0.97 ? (0.97 / env) * v : v;
      left[i] *= g;
      if (right) right[i] *= g;
    }
    this.env = env;
    return true;
  }
}

registerProcessor('msxtrack', MsxTrackProcessor);
