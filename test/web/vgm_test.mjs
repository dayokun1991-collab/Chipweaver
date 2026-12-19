// Checks the VGM export: a VGM player's view of the file (header, waits,
// loop, GD3 tag) and that replaying its AY-3-8910 writes gives exactly the
// registers the engine plays, frame by frame.
// usage: node test/web/vgm_test.mjs song.mtk...
import { readFileSync } from 'node:fs';
import { Song, I_SHAPE } from '../../web/js/mtk.js';
import { makeVgm, playFrames, psgState, MSX_PSG_CLOCK, VGM_RATE } from '../../web/js/vgm.js';
import { burstTimes } from '../../web/js/engine.js';
import { kitSample } from '../../web/js/samples.js';
import { sccSong } from '../replayer/scc_song.mjs';
import { SCC_CLOCK } from '../../web/js/vgm.js';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`); if (!ok) fails++; };

for (const path of process.argv.slice(2)) {
  const song = Song.fromMTK(readFileSync(path));
  for (const hz of [60, 50]) {
    const tag = `${path.split('/').pop()} ${hz}Hz`;
    const { vgm } = makeVgm(song.data, { hz, title: song.name });
    const v = new DataView(vgm.buffer);
    check(`${tag}: "Vgm " 1.61 header`, String.fromCharCode(...vgm.subarray(0, 4)) === 'Vgm ' && v.getUint32(8, true) === 0x161);
    check(`${tag}: end-of-file offset`, v.getUint32(4, true) + 4 === vgm.length);
    check(`${tag}: AY-3-8910 at the MSX clock`, v.getUint32(0x74, true) === MSX_PSG_CLOCK && vgm[0x78] === 0);
    check(`${tag}: rate ${hz}`, v.getUint32(0x24, true) === hz);
    const data = 0x34 + v.getUint32(0x34, true);
    const loopAt = v.getUint32(0x1c, true) ? 0x1c + v.getUint32(0x1c, true) : -1;
    const gd3At = 0x14 + v.getUint32(0x14, true);
    check(`${tag}: GD3 tag with the title`, String.fromCharCode(...vgm.subarray(gd3At, gd3At + 4)) === 'Gd3 '
      && Buffer.from(vgm.subarray(gd3At + 12, gd3At + 12 + song.name.length * 2)).toString('utf16le') === song.name);
    // play it like a VGM player
    const regs = new Array(14).fill(0);
    const states = [];
    let i = data, samples = 0, loopSample = -1, ok = true, r13writes = [];
    let r13 = false;
    while (i < gd3At) {
      if (i === loopAt) loopSample = samples;
      const c = vgm[i];
      if (c === 0xa0) { regs[vgm[i + 1]] = vgm[i + 2]; if (vgm[i + 1] === 13) r13 = true; i += 3; continue; }
      let n = 0;
      if (c === 0x61) { n = vgm[i + 1] | (vgm[i + 2] << 8); i += 3; } else if (c === 0x62) { n = 735; i++; } else if (c === 0x63) { n = 882; i++; } else if (c === 0x66) { i++; break; } else { ok = false; break; }
      states.push(regs.slice()); r13writes.push(r13); r13 = false;
      samples += n;
    }
    check(`${tag}: only known commands`, ok && i === gd3At);
    check(`${tag}: total samples`, samples === v.getUint32(0x18, true), samples);
    check(`${tag}: loop samples`, loopSample >= 0 && samples - loopSample === v.getUint32(0x20, true), `${loopSample}`);
    const secs = samples / 44100, fps = hz === 50 ? 50.159 : 59.923;
    const { frames, loopStart } = playFrames(song.data);
    check(`${tag}: one VGM frame per engine frame`, states.length === frames.length, `${states.length} / ${frames.length}`);
    check(`${tag}: length matches the frame rate`, Math.abs(secs - frames.length / fps) < 0.05, secs.toFixed(2));
    let bad = -1;
    for (let f = 0; f < frames.length && bad < 0; f++) {
      for (let r = 0; r < 13; r++) if (states[f][r] !== frames[f].regs[r]) { bad = f; break; }
      if (r13writes[f] !== frames[f].r13 || (frames[f].r13 && states[f][13] !== frames[f].regs[13])) bad = f;
    }
    check(`${tag}: the writes give the engine's registers in every frame`, bad < 0, bad >= 0 ? `frame ${bad}` : `${frames.length} frames`);
    check(`${tag}: the loop starts at the song's loop point`, loopStart > 0 && Math.abs(loopSample - Math.round(loopStart * 44100 / fps)) < 2, `${loopStart}`);
  }
}
// sample drums: every sample is in the file, at its time in the frame
{
  const song = Song.fromMTK(readFileSync('web/songs/demo.mtk'));
  song.setSample(1, kitSample(0)); song.setSample(2, kitSample(1));
  for (const [i, k] of [[6, 1], [7, 2]]) song.setInsByte(i, I_SHAPE, (song.insByte(i, I_SHAPE) & 15) | (k << 4));
  const { vgm } = makeVgm(song.data, { hz: 60 });
  const v = new DataView(vgm.buffer), data = 0x34 + v.getUint32(0x34, true), end = 0x14 + v.getUint32(0x14, true);
  const timeline = [];                          // [sample, reg, value]
  let i = data, t = 0, ok = true;
  while (i < end) {
    const c = vgm[i];
    if (c === 0xa0) { timeline.push([t, vgm[i + 1], vgm[i + 2]]); i += 3; } else if (c === 0x61) { t += vgm[i + 1] | (vgm[i + 2] << 8); i += 3; } else if (c === 0x62) { t += 735; i++; } else if (c === 0x63) { t += 882; i++; } else if (c === 0x66) break; else { ok = false; break; }
  }
  check('samples: only known commands', ok);
  check('samples: same length as without samples', t === v.getUint32(0x18, true));
  // replay: the volume register at each sample's time
  const { frames } = playFrames(song.data);
  const per = VGM_RATE / 59.923;
  let acc = 0, start = 0, k = 0, bad = 0, n = 0;
  const reg = new Array(16).fill(0);
  for (const f of frames) {
    if (f.burst) {
      const ts = burstTimes(f.burst.vals.length);
      f.burst.vals.forEach((val, j) => {
        const at = start + Math.round(ts[j] * VGM_RATE);
        while (k < timeline.length && timeline[k][0] <= at) { reg[timeline[k][1]] = timeline[k][2]; k++; }
        n++;
        if (reg[8 + f.burst.ch] !== val) bad++;
      });
    }
    acc += per; const m = Math.floor(acc); acc -= m; start += m;
  }
  check(`samples: each of ${n} samples is in the volume register on time`, n > 20000 && bad === 0, `${bad} wrong`);
}
// SCC voices: K051649 writes (D2 port register value) give the engine's SCC each frame
{
  const song = sccSong();
  const { vgm } = makeVgm(song.data, { hz: 60 });
  const v = new DataView(vgm.buffer), data = 0x34 + v.getUint32(0x34, true), end = 0x14 + v.getUint32(0x14, true);
  check('SCC: K051649 clock in the header', v.getUint32(0x9c, true) === SCC_CLOCK);
  const state = new Array(144).fill(0), states = [];
  let i = data, ok = true;
  while (i < end) {
    const c = vgm[i];
    if (c === 0xa0) i += 3;
    else if (c === 0xd2) {
      const [port, reg, val] = [vgm[i + 1], vgm[i + 2], vgm[i + 3]];
      const k = [0, 128, 138, 143][port] + reg;
      if (port > 3 || (port === 0 && reg > 127) || (port === 1 && reg > 9) || (port === 2 && reg > 4) || (port === 3 && reg)) ok = false;
      state[k] = val; i += 4;
    } else if (c === 0x61 || c === 0x62 || c === 0x63) { states.push(state.slice()); i += c === 0x61 ? 3 : 1; } else if (c === 0x66) break; else { ok = false; break; }
  }
  check('SCC: only known commands and registers', ok);
  const { frames } = playFrames(song.data, { state: psgState });
  let bad = -1;
  for (let f = 0; f < frames.length && bad < 0; f++) if (states[f].join() !== Array.from(frames[f].scc).join()) bad = f;
  check(`SCC: the writes give the engine's SCC in every frame`, bad < 0 && states.length === frames.length, bad >= 0 ? `frame ${bad}` : `${frames.length} frames`);
  const plain = makeVgm(Song.fromMTK(readFileSync('web/songs/demo.mtk')).data, { hz: 60 }).vgm;
  check('SCC: a song without SCC voices has no K051649 clock', new DataView(plain.buffer).getUint32(0x9c, true) === 0);
}
console.log(`RESULT fails=${fails}`);
process.exit(fails ? 1 : 0);
