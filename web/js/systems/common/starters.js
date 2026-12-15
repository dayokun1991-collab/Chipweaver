// Starting sounds for the PSG-like systems (Master System, NES, Game Boy):
// the same 15 instruments, with the step byte each chip gives its own
// meaning (duty, noise kind). b: { lead, bass, pluck, noiseHi, noiseMid, noiseLo }
const T = 1, N = 2;
export function psgStarters(b) {
  const L = b.lead ?? 0, B = b.bass ?? L, P = b.pluck ?? L;
  return [
    ['LEAD', 2, 3, [[15, 0, 0, L, T], [14, 0, 0, L, T], [13, 0, 0, L, T], [12, 0, 0, L, T]]],
    ['BASS', 2, 3, [[15, 0, 0, B, T], [14, 0, 0, B, T], [13, 0, 0, B, T], [12, 0, 0, B, T]]],
    ['PLUCK', 2, 255, [[15, 0, 0, P, T], [12, 0, 0, P, T], [9, 0, 0, P, T], [7, 0, 0, P, T], [5, 0, 0, P, T], [3, 0, 0, P, T], [1, 0, 0, P, T]]],
    ['ARP MAJ', 1, 0, [[13, 0, 0, L, T], [13, 4, 0, L, T], [13, 7, 0, L, T]]],
    ['ARP MIN', 1, 0, [[13, 0, 0, L, T], [13, 3, 0, L, T], [13, 7, 0, L, T]]],
    ['KICK', 1, 255, [[15, 0, 0, B, T], [15, 0, 30, B, T], [13, 0, 30, B, T], [10, 0, 30, B, T], [6, 0, 30, B, T], [2, 0, 30, B, T]]],
    ['SNARE', 1, 255, [[15, 0, 0, b.noiseMid, N], [12, 0, 0, b.noiseMid, N], [9, 0, 0, b.noiseMid, N], [6, 0, 0, b.noiseMid, N], [3, 0, 0, b.noiseMid, N]]],
    ['HIHAT', 1, 255, [[11, 0, 0, b.noiseHi, N], [6, 0, 0, b.noiseHi, N], [2, 0, 0, b.noiseHi, N]]],
    ['CRASH', 2, 255, [[13, 0, 0, b.noiseHi, N], [11, 0, 0, b.noiseHi, N], [9, 0, 0, b.noiseHi, N], [7, 0, 0, b.noiseHi, N], [5, 0, 0, b.noiseHi, N], [3, 0, 0, b.noiseHi, N], [1, 0, 0, b.noiseHi, N]]],
    ['TOM', 1, 255, [[15, 0, 0, b.noiseLo, N], [12, 0, 0, b.noiseLo, N], [8, 0, 0, b.noiseLo, N], [4, 0, 0, b.noiseLo, N]]],
    ['ECHO', 3, 255, [[12, 0, 0, L, T], [0, 0, 0, L, T], [6, 0, 0, L, T], [0, 0, 0, L, T], [3, 0, 0, L, T], [0, 0, 0, L, T]]],
    ['VIBRATO', 1, 0, [[13, 0, 0, L, T], [13, 0, 0, L, T | 8], [13, 0, 2, L, T | 8], [13, 0, 0, L, T | 8], [13, 0, -2, L, T | 8]]],
    ['SLIDE UP', 1, 255, [[14, 0, 0, L, T], [14, 0, -3, L, T], [13, 0, -3, L, T], [12, 0, -3, L, T], [11, 0, -3, L, T], [10, 0, -3, L, T]]],
    ['SOFT', 3, 3, [[6, 0, 0, P, T], [9, 0, 0, P, T], [11, 0, 0, P, T], [12, 0, 0, P, T]]],
    ['BLIP', 1, 255, [[15, 12, 0, L, T], [12, 0, 0, L, T], [0, 0, 0, L, 0]]],
  ];
}
// the rack of an empty song: kick, snare, hihat, bass, lead
export const psgRack = (drumVoice, noiseVoice, bassVoice, leadVoice) => [
  { ins: 6, voice: drumVoice, note: 25 }, { ins: 7, voice: noiseVoice, note: 49 }, { ins: 8, voice: noiseVoice, note: 49 },
  { ins: 2, voice: bassVoice, note: 25 }, { ins: 1, voice: leadVoice, note: 49 },
];
