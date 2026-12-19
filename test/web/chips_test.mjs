// The systems on systems/common (the AY machines, Master System, NES, Game
// Boy, MSX-MUSIC, Mega Drive, Neo Geo, Sound Blaster): every voice plays a note at its
// pitch, the starting song and its demo play, and the VGM files hold only
// commands of their chips, with the chips' clocks in the header.
import { readFileSync } from 'node:fs';
import { SYSTEMS } from '../../web/js/systems/index.js';
import { createPlayer } from '../../web/js/systems/audio.js';
import { packSound, op, soundOffset } from '../../web/js/systems/common/fm.js';

let fails = 0;
const check = (ok, what) => { if (!ok) { fails++; console.log(`FAIL ${what}`); } };
const SR = 48000, A4 = 46;
// VGM commands: their lengths, and the header offset of the chip's clock
const CMD = { 0x50: [2, 0x0c], 0x4f: [2, 0x0c], 0x51: [3, 0x10], 0x52: [3, 0x2c], 0x53: [3, 0x2c], 0x5e: [3, 0x5c], 0x5f: [3, 0x5c], 0xa0: [3, 0x74], 0xb3: [3, 0x80], 0xb4: [3, 0x84], 0x58: [3, 0x4c], 0x59: [3, 0x4c] };

for (const S of SYSTEMS.filter((s) => !['msx', 'pce'].includes(s.id))) {
  const t = (w) => `${S.id}: ${w}`;
  // the pitch of A-4 on each tone voice (an FM voice: a sine sound)
  for (let v = 0; v < S.maxVoices; v++) {
    const chip = S.chips[S.chipOf(v)];
    if (chip.byteRow?.label === 'NOI' && v === Math.max(...chip.voices)) continue;   // (the noise voice)
    if (S.id === 'gb' && v === 3) continue;
    if (S.id === 'nes' && v >= 3) continue;
    if (S.id === 'neogeo' && v >= 7) continue;     // (the sample voices: below)
    const song = S.blank ? S.songFromFile(new Uint8Array(readFileSync(new URL(`../../web/songs/${S.blank}`, import.meta.url)))) : S.newSong();
    if (chip.fm) {
      const four = chip.fm === 'opn', sil = op(1, 127, 31, 0, 0, 0, 15), car = op(1, 0, four ? 31 : 15, 0, 0, 0, 8);
      song.data.set(packSound({ alg: four ? 7 : 0, ops: four ? [sil, sil, sil, car] : [op(1, 63, 15, 0, 0, 0, 8), car] }), soundOffset(0));
      song.data[song.insOffset(chip.bank + 1) + 16 + 3] = 0;
    }
    song.setCell(0, 0, v, { note: A4, ins: chip.bank + 1, vol: null, fx: null, param: 0 });
    const p = createPlayer(S.id, SR, song.data.slice(), S.rates[0].hz);
    p.playPattern(0, 0);
    const b = new Float32Array(SR * 2); p.process(b, b.length);
    let z = 0; const seg = b.subarray(SR / 2, SR * 3 / 2);
    for (let i = 1; i < seg.length; i++) if (seg[i - 1] < 0 && seg[i] >= 0) z++;
    check(Math.abs(z - 440) <= 3, t(`voice ${S.voiceNames[v]} plays A-4 at 440 Hz (${z})`));
  }
  // the demo: it sounds, not too loud, and makes a VGM file of the chips' commands
  const demo = S.songFromFile(new Uint8Array(readFileSync(new URL(`../../web/songs/${S.demo}`, import.meta.url))));
  S.prepare(demo, {}, {});
  const p = createPlayer(S.id, SR, demo.data.slice(), S.rates[0].hz);
  p.playSong(0, 0);
  const L = new Float32Array(SR * 4), R = new Float32Array(SR * 4);
  p.process(L, L.length, R);
  let peak = 0, bad = false;
  for (let i = 0; i < L.length; i++) { if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) bad = true; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
  check(!bad && peak > 0.05 && peak < 1.5, t(`the demo plays at a sound level (peak ${peak.toFixed(2)})`));
  if (!S.exports.includes('vgm')) continue;
  const n = S.maxVoices, { vgm, seconds, loopSeconds } = S.makeVgm(demo.data, { hz: S.rates[0].hz, title: 'T', mixer: { gain: new Array(n).fill(1), pan: new Array(n).fill(0) } });
  const dv = new DataView(vgm.buffer);
  check(String.fromCharCode(...vgm.subarray(0, 4)) === 'Vgm ' && dv.getUint32(4, true) === vgm.length - 4, t('VGM: the header'));
  check(seconds > 5 && loopSeconds > 0 && loopSeconds < seconds, t(`VGM: its length and loop (${seconds.toFixed(1)} s, ${loopSeconds.toFixed(1)} s)`));
  let i = 0x100, end = false, unknown = null;
  const used = new Set();
  while (i < vgm.length && !end) {
    const c = vgm[i];
    if (c === 0x66) end = true;
    else if (c === 0x67) i += 7 + (vgm[i + 3] | (vgm[i + 4] << 8) | (vgm[i + 5] << 16));
    else if (c === 0x61) i += 3;
    else if (c === 0x62 || c === 0x63 || (c >= 0x70 && c <= 0x7f)) i += 1;
    else if (CMD[c]) { used.add(c); i += CMD[c][0]; } else { unknown = c; break; }
  }
  check(end && unknown === null, t(`VGM: only known commands, to the end (${unknown?.toString(16) ?? 'ok'})`));
  for (const c of used) check(dv.getUint32(CMD[c][1], true) > 0, t(`VGM: the clock of command ${c.toString(16)}'s chip`));
}
// the Mega Drive's sample drums: through the YM2612's DAC on voice F
{
  const S = SYSTEMS.find((x) => x.id === 'genesis'), { kitSample } = await import('../../web/js/samples.js'), { I_SHAPE } = await import('../../web/js/mtk.js');
  const song = S.newSong(), ins = S.chips.fm.bank + 13;
  song.setSample(1, kitSample(0));
  song.setInsByte(ins, I_SHAPE, 1 << 4);
  for (let r = 0; r < 64; r += 8) song.setCell(0, r, 5, { note: 25, ins, vol: null, fx: null, param: 0 });
  const p = createPlayer('genesis', SR, song.data.slice(), 60);
  p.playPattern(0, 0);
  const b = new Float32Array(SR); p.process(b, b.length);
  check(b.some((x) => Math.abs(x) > 0.05), 'genesis: a sample drum on voice F sounds');
  const { vgm } = S.makeVgm(song.data, { hz: 60, title: 'D' });
  let dac = 0;
  for (let i = 0x100; i < vgm.length - 2; i++) if (vgm[i] === 0x52 && vgm[i + 1] === 0x2a) dac++;
  check(dac > 500, `genesis: the VGM has its DAC writes (${dac})`);
}
// the Neo Geo's sample voices: a C-5 sine as a sample plays at its own
// speed on H-M (ADPCM-A) and at the note's pitch on N (ADPCM-B), and the
// VGM has both sample memories
{
  const S = SYSTEMS.find((x) => x.id === 'neogeo'), { toLevels, SMP_RATE } = await import('../../web/js/samples.js'), { I_SHAPE, SCCINS } = await import('../../web/js/mtk.js');
  const sine = toLevels(Float32Array.from({ length: 4000 }, (_, i) => Math.sin(2 * Math.PI * 523.25 * i / SMP_RATE)));
  for (const [v, note, want] of [[7, A4, 523.25], [12, 25, 523.25], [13, 49, 523.25], [13, A4, 440], [13, 37, 261.6]]) {
    const song = S.newSong();
    song.setSample(1, sine);
    song.setInsByte(1, I_SHAPE, 1 << 4);
    check(S.insChip(1, song) === 'adpcm' && S.insChip(2, song) === 'ssg' && S.insChip(SCCINS + 1, song) === 'fm', 'neogeo: an instrument with a sample is a sample instrument');
    song.setCell(0, 0, v, { note, ins: 1, vol: null, fx: null, param: 0 });
    const p = createPlayer('neogeo', SR, song.data.slice(), 60);
    p.playPattern(0, 0);
    const b = new Float32Array(SR * 0.45); p.process(b, b.length);
    let z = 0; const seg = b.subarray(SR * 0.05, SR * 0.35);   // (the 4000 levels last 0.39 s at C-5)
    for (let i = 1; i < seg.length; i++) if (seg[i - 1] < 0 && seg[i] >= 0) z++;
    check(Math.abs(z / 0.3 - want) <= want * 0.02, `neogeo: voice ${S.voiceNames[v]} plays the sample at ${want} Hz (${(z / 0.3).toFixed(1)})`);
  }
  const demo = S.songFromFile(new Uint8Array(readFileSync(new URL(`../../web/songs/${S.demo}`, import.meta.url))));
  const { vgm } = S.makeVgm(demo.data, { hz: 60, title: 'T' });
  const types = new Set();
  for (let i = 0x100; i < vgm.length;) {
    const c = vgm[i];
    if (c === 0x66) break;
    if (c === 0x67) { types.add(vgm[i + 2]); i += 7 + (vgm[i + 3] | (vgm[i + 4] << 8) | (vgm[i + 5] << 16)); } else if (c === 0x61) i += 3; else if (c === 0x58 || c === 0x59) i += 3; else i += 1;
  }
  check(types.has(0x82) && types.has(0x83), `neogeo: the VGM has the ADPCM-A and ADPCM-B memories (${[...types].map((x) => x.toString(16))})`);
  // the driver: a sample starts on the first frame its note is heard, and volume 0 stops it
  const { NgDriver } = await import('../../web/js/systems/neogeo.js');
  const song = S.newSong(), drv = new NgDriver();
  drv.init(song.data);
  const e = { reg: new Uint8Array(14), envOut: 0, data: song.data };
  const vs = Array.from({ length: 14 }, () => ({ active: false, mute: false, vol: 0, per: 0, tone: 0, noise: 0, env: false, byte: 0, trig: 0, smp: 0, smpTrig: 0 }));
  const keyA = (w) => w.filter((x) => x[0] === 0x59 && x[1] === 0).map((x) => x[2]);
  Object.assign(vs[7], { active: true, vol: 0, smp: 1, smpTrig: 1, trig: 1 });
  check(keyA(drv.frame(vs, e)).length === 0, 'neogeo: a sample note at volume 0 waits');
  vs[7].vol = 12;
  check(keyA(drv.frame(vs, e)).join() === '1', 'neogeo: it starts when its volume goes up');
  vs[7].vol = 0;
  check(keyA(drv.frame(vs, e)).join() === String(0x81), 'neogeo: volume 0 stops a playing sample');
  vs[7].vol = 12; vs[7].smpTrig = 2;
  drv.frame(vs, e);
  song.setSample(2, song.getSample(1).slice(0, 100));
  const w = drv.songChanged(song.data);
  check(w.some((x) => Array.isArray(x) && x[0] === 0x59 && x[1] === 0 && x[2] === 0x81) && w.some((x) => x.block === 0x82), 'neogeo: new sample memories stop the samples playing');
  // the chip: no FM channels 1 and 4, no DAC; the lowest ADPCM-A levels are silence
  const { YM2610 } = await import('../../web/js/systems/chips/ym2610.js');
  const ym = new YM2610(SR); let fmw = 0;
  const fw = ym.fm.write.bind(ym.fm); ym.fm.write = (...a) => { fmw++; fw(...a); };
  for (const [c, a, d] of [[0x58, 0x2a, 0x80], [0x58, 0x2b, 0x80], [0x58, 0x28, 0xf0], [0x58, 0x28, 0xf4], [0x58, 0x30, 1], [0x59, 0xa4, 1], [0x59, 0xb0, 7]]) ym.write(c, a, d);
  check(fmw === 0, `neogeo: writes to FM channels the YM2610 lacks do nothing (${fmw})`);
  ym.write(0x58, 0x28, 0xf1);
  check(fmw === 1, 'neogeo: a write to its FM channel 2 goes through');
  ym.block({ block: 0x82, start: 0, data: new Uint8Array(512).fill(0x77) });
  ym.write(0x59, 0x01, 0); ym.write(0x59, 0x08, 0xdf); ym.write(0x59, 0x10, 0); ym.write(0x59, 0x18, 0); ym.write(0x59, 0x20, 1); ym.write(0x59, 0x28, 0); ym.write(0x59, 0x00, 1);
  const L = new Float32Array(256), R = new Float32Array(256); ym.render(L, R, 0, 256);
  check(L.every((x) => x === 0), 'neogeo: ADPCM-A at total level 0 is silent');
}
// sample drums are made at the rate the MSX replayer's burst writes them, so
// they play in tune: the mean spacing of a frame's writes is 1 / SMP_RATE
{
  const { burstTimes, SMP_BYTES } = await import('../../web/js/engine.js'), { SMP_RATE, SMP_PER_FRAME } = await import('../../web/js/samples.js');
  const t = burstTimes(SMP_BYTES * 2), rate = (t.length - 1) / (t.at(-1) - t[0]);
  check(SMP_PER_FRAME === t.length && Math.abs(rate / SMP_RATE - 1) < 0.002, `samples: made at the replayer's burst rate (${rate.toFixed(0)} Hz, SMP_RATE ${SMP_RATE.toFixed(0)})`);
}
console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: chips OK');
process.exit(fails ? 1 : 0);
