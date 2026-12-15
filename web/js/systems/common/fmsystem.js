// What the FM systems share in their descriptors: the FM chip (its
// instruments pick one of the song's 32 FM sounds a step) and its help.
export const fmChip = (o) => ({
  stepFlags: [1, 8],
  byteRow: { label: 'SND', max: 31, title: 'FM sound 0-31 for this step (edited below)' },
  ...o,
});
export const fmExport = (chips, about) => ({
  mp3: `Played by the same engine with an emulation of the ${chips}.`,
  wav: `Played by the same engine with an emulation of the ${chips}. Uncompressed.`,
  vgm: `The ${chips}${/ and /.test(chips) ? "'" : "'s"} register writes (VGM 1.61) for VGM players such as foobar2000 or VGMPlay${about}. Loops at the song's loop point.`,
  mid: 'The notes of each voice and instrument as MIDI tracks, for other music programs.',
});
export const fmHelp = { '8xx': '. On an FM voice: FM sound xx (0-31; 20 or more = the instrument\'s)' };
export const fmHint = (isFm) => (fx, v) => (fx === 8 && isFm(v) ? ['FM sound', 'FM sound xx (0-31) for this voice'] : null);
