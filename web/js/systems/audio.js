// The players of the systems, for the audio worklet and the exporter. This
// file has no page code in it: the audio worklet imports it (a worklet cannot
// load modules later, so every system's player is listed here).
//
// A player (see systems/msx/player.js) has:
//   new Player(sampleRate, data?, hz?)   data: the song's bytes (system.Song#data)
//   process(left, n, right?)             n samples of sound (right: stereo)
//   setSong(data) setHz(hz) setMix(gain[], pan[]) setMute(bool[])
//   playSong(ord, row) playPattern(pat, row) stop()
//   where() stoppedAt() rowStarted() levels()   the position and the meters
//   wrapList                             samples (in the last process()) where the song went round
//   onFrame                              called each frame of the song
//   command(message)                     the system's own messages (preview notes…)
import { MsxPlayer } from './msx/player.js';
import { PcePlayer } from './pce/player.js';

export const PLAYERS = { msx: MsxPlayer, pce: PcePlayer };

export function createPlayer(system, sampleRate, data, hz) {
  const P = Object.hasOwn(PLAYERS, system) && PLAYERS[system];
  if (!P) throw new Error(`No player for the system "${system}"`);
  return new P(sampleRate, data, hz);
}
