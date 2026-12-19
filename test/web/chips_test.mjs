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
    let z = 0; const seg = b.subarray(SR * 0.05, SR * 0.45);
    for (let i = 1; i < seg.length; i++) if (seg[i - 1] < 0 && seg[i] >= 0) z++;
    check(Math.abs(z / 0.4 - want) <= want * 0.02, `neogeo: voice ${S.voiceNames[v]} plays the sample at ${want} Hz (${(z / 0.4).toFixed(1)})`);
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
}
console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: chips OK');
process.exit(fails ? 1 : 0);
