// The MSX system's player: the MSXTRACK engine (a port of the Z80 replayer)
// with the AY-3-8910 PSG and the Konami SCC. The audio worklet and the
// exporter drive every system's player the same way (see systems/audio.js);
// what only the MSX has (sample drums, the SCC, the sound effect tester) goes
// through command().
import { Synth } from '../../synth.js';
import { TOTAL, SMPBASE, SMPDATA, S_INSTR, SCCIBASE, INSSZ } from '../../mtk.js';

export class MsxPlayer extends Synth {
  constructor(sampleRate, data = new Uint8Array(TOTAL), hz = 60) {
    super(sampleRate, data, hz);
    this.loopPat = -1;
  }

  // ---- what every player has ----
  // the song from position ord, row (mode 1), or pattern pat looped (mode 2)
  playSong(ord, row) { const e = this.engine; e.previewSmp = 0; e.playStart(1, ord, row); }
  playPattern(pat, row) { const e = this.engine; e.previewSmp = 0; this.loopPat = pat; e.playPattern(pat, row); }
  stop() { this.engine.playStop(); }
  // where it plays: { ord, pat, row, playing } (playing 0 stopped, 1 song, 2 pattern)
  where() {
    const e = this.engine;
    return { ord: e.playing === 2 ? -1 : e.dispOrd, pat: e.playing === 2 ? this.loopPat : -1, row: e.dispRow, playing: e.playing };
  }
  stoppedAt() { const e = this.engine; return { ord: e.ordpos, row: e.row, playing: 0 }; }
  // a new row started since the last call
  rowStarted() { const e = this.engine; if (!e.rowFlag) return false; e.rowFlag = 0; return true; }
  // what each voice is doing, for the meters and the instrument editors
  levels() {
    const e = this.engine;
    return {
      playing: e.playing,
      ch: [...e.ch, ...e.scc].map((c, v) => ({
        vol: c.active ? c.ovol : 0, ins: c.ins, step: c.step, active: c.active,
        // the instrument whose step it is (along a chain: not the first one)
        cur: Math.round((c.insOff - (v < 3 ? S_INSTR : SCCIBASE)) / INSSZ),
      })),
      sfx: e.sfxOn ? { ch: e.sfxChan, vol: e.sfxCh.ovol, left: e.sfxTime } : null,
    };
  }
  setMute(mute) { [...this.engine.ch, ...this.engine.scc].forEach((c, i) => { c.mute = mute[i] ? 1 : 0; }); }

  // ---- the MSX's own commands ----
  command(m) {
    const e = this.engine;
    switch (m.type) {
      // a note of an instrument (ins: its id; the engine takes its number 1-15 in the high nibble)
      case 'jam': e.jam(m.ch, m.note, (m.ins & 15) << 4, 0, 0, m.cut, m.byte ?? null); break;
      case 'jamdata': { // preview an instrument that is not in the song: it uses the spare slot 0
        e.data.set(m.bytes, S_INSTR);
        e.previewSmp = m.sample ? 1 : 0;      // its own sample drum: in the spare sample slot 0
        if (m.sample) { e.data[SMPBASE] = m.slen & 255; e.data[SMPBASE + 1] = m.slen >> 8; e.data.set(m.sample, SMPDATA); }
        const c = e.ch[m.ch];
        if (!c.preview) { c.pvIns = c.ins; c.pvOff = c.insOff; }   // the song's instrument, for later
        c.preview = 0;
        e.setInstr(c, 0); e.jam(m.ch, m.note, 0, 0, 0, m.cut);
        c.preview = 1;
        break;
      }
      case 'sfx': e.sfx(m.ins, m.note, m.ch); break;          // like the game replayer's mtk_sfx
      case 'sfxstop': e.sfxStop(); break;
      case 'jamoff': if (!e.playing) e.voice(m.ch).active = 0; break;
    }
  }
}
