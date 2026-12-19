// Standard MIDI files (.mid): read them into a song, and write a song as one.
// MSX note n = MIDI note n + 23 below: note 37 (C-4) is middle C, MIDI 60.
import { Song, NOTE_OFF, MAXPAT, ORDMAX, NVOICES, SCCINS, SCCIBASE, clamp } from './mtk.js';
import { sccDefaults } from './sccdefaults.js';

export const MIDI_OFFSET = 23;
export const toMidiNote = (n) => n + MIDI_OFFSET;
export const fromMidiNote = (m) => m - MIDI_OFFSET;

// ---------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------
// returns { ppq, tempo (µs per beat, the first), tempos: [{ tick, tempo }],
//           notes: [{ tick, end, note, vel, ch, track }],
//           groups: [{ key, track, ch, name, count, lo, hi, drums }] }
export function parseMidi(buf) {
  const b = new Uint8Array(buf);
  const str = (o, n) => String.fromCharCode(...b.subarray(o, o + n));
  const u32 = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const u16 = (o) => (b[o] << 8) | b[o + 1];
  if (b.length < 14 || str(0, 4) !== 'MThd') throw new Error('Not a MIDI file (.mid)');
  const ntrk = u16(10), div = u16(12);
  if (div & 0x8000) throw new Error('This MIDI file uses SMPTE time, which is not supported');
  if (!div) throw new Error('The MIDI file is damaged (0 ticks per beat)');
  let o = 8 + u32(4);
  const notes = [], names = [], tempos = [];
  let truncated = false, endTick = 0;
  // a track name: UTF-8 if it is valid UTF-8, else Latin-1; no control characters
  const text = (o2, n) => {
    const raw = b.subarray(o2, Math.min(o2 + n, b.length));
    let s;
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { s = String.fromCharCode(...raw); }
    return s.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  };
  // chunks other than MTrk (some programs add their own) are skipped
  for (let t = 0; t < ntrk && o + 8 <= b.length;) {
    const id = str(o, 4), clen = u32(o + 4);
    if (!/^[\x20-\x7e]{4}$/.test(id)) throw new Error('The MIDI file is damaged');
    if (o + 8 + clen > b.length) truncated = true;
    const end = Math.min(b.length, o + 8 + clen);
    if (id !== 'MTrk') { o = end; continue; }
    let p = o + 8, tick = 0, run = 0;
    const open = new Map();
    // (a number of at most 4 bytes, never negative: a damaged file cannot send the reading back)
    const vlq = () => { let v = 0, c, k = 0; do { c = b[p++]; v = v * 128 + (c & 127); } while (c & 128 && p < end && ++k < 4); return Math.min(v, 0x0fffffff); };
    while (p < end) {
      tick += vlq();
      let st = b[p];
      if (st & 0x80) p++; else st = run;
      if (st === 0xff) {
        const type = b[p++], len = vlq();
        const tp = (b[p] << 16) | (b[p + 1] << 8) | b[p + 2];
        if (type === 0x51 && len === 3 && tp > 0) tempos.push({ tick, tempo: tp });   // (a tempo of 0 is ignored)
        if (type === 0x03 && !names[t]) names[t] = text(p, len);
        p += len;
        continue;
      }
      if (st === 0xf0 || st === 0xf7) { const n = vlq(); p += n; continue; }   // SysEx: skipped
      // other system messages (not allowed in a file, but some have them): their
      // data bytes are skipped, and they do not become the running status
      if (st > 0xf0) { p += st === 0xf2 ? 2 : st === 0xf1 || st === 0xf3 ? 1 : 0; continue; }
      if (!(st & 0x80)) { p++; continue; }        // data with no status byte before it
      run = st;
      const kind = st & 0xf0, ch = st & 15;
      const d1 = b[p++], d2 = kind === 0xc0 || kind === 0xd0 ? 0 : b[p++];
      const key = `${ch}:${d1}`;
      // the same key struck again while it sounds: each note-off ends the
      // oldest of them, so a re-struck note keeps its own length
      if (kind === 0x90 && d2 > 0) {
        if (!open.has(key)) open.set(key, []);
        open.get(key).push({ tick, end: tick, note: d1, vel: d2, ch, track: t });
      } else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) {
        const n = open.get(key)?.shift();
        if (n) { n.end = tick; notes.push(n); }
      }
    }
    for (const list of open.values()) for (const n of list) { n.end = tick; notes.push(n); }
    endTick = Math.max(endTick, tick);    // where the track ends (after its last note too)
    o = end;
    t++;
  }
  notes.sort((a, c) => a.tick - c.tick || c.note - a.note);
  const g = new Map();
  for (const n of notes) {
    const k = `${n.track}:${n.ch}`;
    const e = g.get(k) || { key: k, track: n.track, ch: n.ch, name: names[n.track] || '', count: 0, lo: 127, hi: 0, drums: n.ch === 9 };
    e.count++; e.lo = Math.min(e.lo, n.note); e.hi = Math.max(e.hi, n.note);
    g.set(k, e);
  }
  tempos.sort((a, c) => a.tick - c.tick);
  // one tempo per tick (the last one written wins)
  const tl = [];
  for (const x of tempos) { if (tl.length && tl[tl.length - 1].tick === x.tick) tl.pop(); tl.push(x); }
  const tempo = tl.length && tl[0].tick === 0 ? tl[0].tempo : 500000;
  if (!tl.length || tl[0].tick > 0) tl.unshift({ tick: 0, tempo });
  return { ppq: div, tempo, tempos: tl, title: names[0] || '', notes, groups: [...g.values()], truncated, end: endTick };
}

// which voice each group goes to at first: the busiest tunes, then drums
export function defaultVoices(groups) {
  const out = {}, free = [0, 1, 2];
  // tracks MSXTRACK wrote are named after their voice: "A PLUCK", "D BELL"
  // (from a system with more voices, I-L too: those have no MSX voice, so they
  // are left out at first)
  if (groups.length && groups.every((g) => /^[A-P] /.test(g.name))) {
    for (const g of groups) { const v = 'ABCDEFGH'.indexOf(g.name[0]); if (v >= 0) out[g.key] = v; }
    return out;
  }
  const mel = groups.filter((x) => !x.drums).sort((a, c) => c.count - a.count);
  const drums = groups.filter((x) => x.drums).sort((a, c) => c.count - a.count);
  if (drums.length && mel.length >= 3) mel.length = 2;     // keep a voice for the drums
  for (const x of mel) { if (free.length) out[x.key] = free.shift(); }
  for (const x of drums) { if (free.length) out[x.key] = free.shift(); }
  return out;
}

// General MIDI drum notes -> kick / snare / hi-hat
function drumKind(m) {
  if (m === 35 || m === 36) return 0;
  if ([37, 38, 39, 40, 41, 43, 45, 47, 48, 50].includes(m)) return 1;
  return 2;
}

// Build a song from parsed MIDI.
//   voices: { groupKey: 0-7 } (missing = left out; 3-7 are the SCC voices D-H,
//   which play the SCC instrument with the same number)
//   sounds: { groupKey: instrument } for tunes; drums: [kick, snare, hat] as { ins, note }
//   base: a Song whose instruments are kept; rowsPerBeat: 4 = 16th notes
// returns { song, rows, cut, clamped } (cut = rows that did not fit,
// clamped = notes outside C-1..B-8 that were moved into it)
// an instrument number from the dialog, in the bank of voice v
const insFor = (i, v) => (v >= 3 ? SCCINS + ((i & 15) || 1) : i);

export function midiToSong(midi, { voices, sounds, drums, base, hz = 60, rowsPerBeat = 4, transpose = 0, name = 'MIDI' }) {
  const song = new Song(base.data.subarray(0, 1696));
  song.data.set(base.data.subarray(SCCIBASE, Math.min(base.data.length, song.data.length)), SCCIBASE);      // SCC instruments, waves, samples
  if (Object.values(voices).some((v) => v >= 3)) sccDefaults(song);   // SCC sounds, if it had none
  song.name = name.slice(0, 16);
  song.patlen = 64;
  song.loop = 0;
  song.groove = [];                             // the MIDI file's tempo, not the old song's swing
  const speedOf = (tempo) => clamp(Math.round((hz * 60) / ((60e6 / tempo) * rowsPerBeat)), 1, 31);
  const tempos = midi.tempos || [{ tick: 0, tempo: midi.tempo }];
  song.speed = speedOf(tempos[0].tempo);
  // one tempo between two speeds (120 BPM at 60 Hz: 7.5 frames a row): a
  // groove of the two keeps it exact on average
  const exact = (hz * 60) / ((60e6 / tempos[0].tempo) * rowsPerBeat), lo = Math.floor(exact), k = Math.round((exact - lo) * 8);
  if (tempos.length === 1 && lo >= 1 && exact < 31 && k > 0 && k < 8) song.groove = Array.from({ length: 8 }, (_, i) => lo + (Math.floor(((i + 1) * k) / 8) - Math.floor((i * k) / 8)));
  const tpr = midi.ppq / rowsPerBeat;
  // tempo changes become Fxx on voice A
  const speedAt = new Map();
  let lastSpeed = song.speed;
  for (const t of tempos.slice(1)) {
    const sp = speedOf(t.tempo), row = Math.round(t.tick / tpr);
    if (sp !== lastSpeed) { speedAt.set(row, sp); lastSpeed = sp; }
  }
  let clamped = 0;
  const lanes = Array.from({ length: NVOICES }, () => []);
  for (const n of midi.notes) {
    const v = voices[`${n.track}:${n.ch}`];
    if (v == null) continue;
    const row = Math.round(n.tick / tpr);
    const end = Math.max(row + 1, Math.round(n.end / tpr));
    if (n.ch === 9) {
      if (v >= 3) continue;                    // the noise drums are PSG sounds
      const k = drumKind(n.note);
      lanes[v].push({ row, end: -1, note: drums[k].note, ins: insFor(drums[k].ins, v), pri: 1000 - k, drum: true });   // (a drum wins over a tune on the same row)
    } else {
      const want = fromMidiNote(n.note) + transpose, note = clamp(want, 1, 96);
      if (note !== want) clamped++;
      lanes[v].push({ row, end, note, ins: insFor(sounds[`${n.track}:${n.ch}`] || 1, v), pri: n.note, drum: false });
    }
  }
  let rows = 0;
  for (const l of lanes) for (const e of l) rows = Math.max(rows, e.drum ? e.row + 1 : e.end);
  if (midi.end) rows = Math.max(rows, Math.round(midi.end / tpr));   // the file's own end (silence too)
  for (const r of speedAt.keys()) if (r >= rows) speedAt.delete(r);
  // with tempo changes, row 0 sets the first speed again, so the song loops at it
  if (speedAt.size && !speedAt.has(0)) speedAt.set(0, song.speed);
  const maxRows = 64 * ORDMAX;
  const cut = Math.max(0, rows - maxRows);
  rows = Math.min(rows, maxRows);
  const npat = Math.max(1, Math.ceil(rows / 64));
  // one long track per voice, then cut into 64-row patterns
  const cells = lanes.map(() => new Array(npat * 64).fill(null));
  lanes.forEach((l, v) => {
    const byRow = new Map();
    for (const e of l) {                        // one note per row: the highest / kick first
      if (e.row >= rows) continue;
      const o = byRow.get(e.row);
      if (!o || e.pri > o.pri) byRow.set(e.row, e);
    }
    const list = [...byRow.values()].sort((a, c) => a.row - c.row);
    list.forEach((e, i) => {
      cells[v][e.row] = { note: e.note, ins: e.ins, vol: null, fx: null, param: 0 };
      const next = i + 1 < list.length ? list[i + 1].row : rows;
      if (!e.drum && e.end < next && e.end < rows) cells[v][e.end] = { note: NOTE_OFF, ins: 0, vol: null, fx: null, param: 0 };
    });
  });
  for (const [r, sp] of speedAt) {
    if (r >= cells[0].length) continue;
    cells[0][r] = { ...(cells[0][r] || { note: 0, ins: 0, vol: null }), fx: 0xf, param: sp };
  }
  // the song ends where the file does, not at the end of its last pattern:
  // a D00 on the last row goes round to the start
  if (rows % 64) {
    const v = [0, 1, 2].find((k) => !cells[k][rows - 1] || cells[k][rows - 1].fx == null);
    if (v != null) cells[v][rows - 1] = { ...(cells[v][rows - 1] || { note: 0, ins: 0, vol: null }), fx: 0xd, param: 0 };
  }
  // patterns, the same ones shared
  const seen = new Map();
  let pats = 0, positions = 0;
  for (let i = 0; i < npat; i++) {
    const key = cells.map((_, v) => cells[v].slice(i * 64, i * 64 + 64).map((c) => (c ? `${c.note}.${c.ins}.${c.fx}.${c.param}` : '')).join(',')).join('|');
    let p = seen.get(key);
    if (p == null) {
      if (pats >= MAXPAT) break;
      p = pats++;
      seen.set(key, p);
      for (let r = 0; r < 64; r++) for (let v = 0; v < NVOICES; v++) {
        const c = cells[v][i * 64 + r];
        song.setCell(p, r, v, c || { note: 0, ins: 0, vol: null, fx: null, param: 0 });
      }
    }
    song.setOrder(positions++, p);
  }
  song.length = positions;
  return { song, rows, cut: cut + Math.max(0, npat - positions) * 64, clamped };
}

// ---------------------------------------------------------------------------
// writing
// ---------------------------------------------------------------------------
const PPQ = 96;

// The song as played once through its playlist, as a type 1 MIDI file with
// one track per voice and instrument (like the channel rack's lines).
// (other systems: voices, their names, fps: the frame rate)
export function songToMidi(song, { hz = 60, rowsPerBeat = 4, voices = null, names = 'ABCDEFGH', fps = 0, insLabel = null } = {}) {
  const tpr = PPQ / rowsPerBeat;
  const events = new Map();       // `${voice}:${ins}` -> [{ tick, on, note, vel }]
  const tempos = [];
  // a groove plays at its average speed, until an Fxx
  let tick = 0, speed = song.rowTicks;
  tempos.push({ tick: 0, speed });
  const scc = song.usesScc(), NV = voices ?? (scc ? 8 : 3);   // the SCC voices D-H too, when the song has them
  const playing = new Array(NV).fill(null);   // per voice: { key, note, at }
  const insNow = new Array(NV).fill(0);
  const add = (key, ev) => { if (!events.has(key)) events.set(key, []); events.get(key).push(ev); };
  const stopVoice = (v, at = tick) => {
    const p = playing[v];
    if (!p) return;
    if (at <= p.at) events.get(p.key).pop();          // cut before it sounded: no note at all
    else add(p.key, { tick: at, on: false, note: p.note, vel: 0 });
    playing[v] = null;
  };
  // a frame of the row as MIDI ticks (Cxx cuts and 9xx delays are in frames)
  const ticksOf = (frames) => Math.round((frames / speed) * tpr);
  // follow the song as the player does (Dxx starts the next position at its
  // row, Bxx jumps), once: until it goes past the end or jumps back
  let pos = 0, start = 0;
  for (let guard = 0; guard < 256 && pos < song.length; guard++) {
    const pat = song.order(pos);
    let jump = -1, brk = -1;
    for (let r = start; r < song.patlen; r++) {
      // the row's speed, jump and break, in the order the player applies them
      for (const f of song.rowEffects(pat, r, scc)) {
        if (f.fx === 0xf && f.param) { speed = f.param; tempos.push({ tick, speed }); }
        else if (f.fx === 0xd) brk = f.param;
        else if (f.fx === 0xb) jump = f.param;
      }
      for (let v = 0; v < NV; v++) {
        const c = song.getCell(pat, r, v), fx = [c, song.getFx2(pat, r, v)];
        const dly = fx.find((f) => f.fx === 9 && f.param), cut = fx.find((f) => f.fx === 0xc);
        if (c.ins) insNow[v] = c.ins;
        if (c.note === NOTE_OFF) stopVoice(v);
        else if (c.note && !(dly && dly.param >= speed)) {   // (a delay as long as the row: never played)
          const at = tick + (dly ? ticksOf(dly.param) : 0);
          const key = `${v}:${insNow[v]}`, note = clamp(toMidiNote(c.note), 0, 127);
          const p = playing[v];
          // the same key going on in another track (which can share its
          // channel): the old one ends a tick early, so a player that merges
          // the tracks does not end the new one with it
          stopVoice(v, p && p.key !== key && p.note === note ? Math.max(p.at + 1, at - 1) : at);
          const vel = c.vol != null ? Math.max(1, Math.round((c.vol / 15) * 127)) : 100;
          add(key, { tick: at, on: true, note, vel });
          playing[v] = { key, note, at };
        }
        if (cut && cut.param < speed) stopVoice(v, tick + ticksOf(cut.param));   // Cxx: cut in the row
      }
      tick += tpr;
      if (jump >= 0 || brk >= 0) break;
    }
    start = brk >= 0 && brk < song.patlen ? brk : 0;
    const next = jump >= 0 ? jump : pos + 1;
    if (next >= song.length || next <= pos) break;
    pos = next;
  }
  for (let v = 0; v < NV; v++) stopVoice(v);
  const songEnd = tick;

  const vlq = (n) => { const out = [n & 127]; while ((n >>= 7)) out.unshift((n & 127) | 128); return out; };
  const text = (s) => Array.from(s, (ch) => ch.charCodeAt(0) & 127);
  const track = (list) => {            // list: [{ tick, bytes }] sorted
    const out = [];
    let t = 0;
    for (const e of list) { out.push(...vlq(e.tick - t), ...e.bytes); t = e.tick; }
    out.push(...vlq(Math.max(0, songEnd - t)), 0xff, 0x2f, 0);   // every track lasts the whole song
    return [0x4d, 0x54, 0x72, 0x6b, (out.length >>> 24) & 255, (out.length >> 16) & 255, (out.length >> 8) & 255, out.length & 255, ...out];
  };
  // an instrument's number as the tracker shows it: 1-F, or S1-SF for the SCC bank
  const hex1 = (i) => `${i > SCCINS ? 'S' : ''}${(i > SCCINS ? i - SCCINS : i).toString(16).toUpperCase()}`;
  const tracks = [];
  // the tempo track: rows per second = hz / speed
  const t0 = tempos.map(({ tick: tk, speed: sp }) => {
    const us = Math.round((sp * rowsPerBeat * 1e6) / (fps || (hz === 50 ? 50.159 : 59.923)));
    return { tick: tk, bytes: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] };
  });
  t0.unshift({ tick: 0, bytes: [0xff, 0x03, ...vlq(song.name.length), ...text(song.name)] });
  tracks.push(track(t0));
  const keys = [...events.keys()].filter((k) => events.get(k).length)
    .sort((a, b) => { const [va, ia] = a.split(':').map(Number), [vb, ib] = b.split(':').map(Number); return va - vb || ia - ib; });
  // a channel for each track; with more tracks than channels, the channel of
  // the track's voice (a voice plays one note at a time, so they never overlap)
  const own = keys.length <= 15;
  let ch = 0;
  for (const key of keys) {
    const [v, i] = key.split(':').map(Number);
    if (!own) ch = v < 9 ? v : Math.min(15, v + 1);   // (channel 10 is drums)
    const nm = `${names[v]} ${song.insName(i) || `INS ${insLabel ? insLabel(i) : hex1(i)}`}`;
    const list = [{ tick: 0, bytes: [0xff, 0x03, ...vlq(nm.length), ...text(nm)] }];
    for (const e of events.get(key)) list.push({ tick: e.tick, bytes: [(e.on ? 0x90 : 0x80) | ch, e.note, e.on ? e.vel : 64] });
    const rank = (e) => (e.bytes[0] === 0xff ? 0 : e.bytes[0] & 0xf0);
    list.sort((a, c) => a.tick - c.tick || rank(a) - rank(c));   // the name first, then offs before ons
    tracks.push(track(list));
    ch = (ch + 1) % 16;
    if (ch === 9) ch++;
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, PPQ >> 8, PPQ & 255];
  return new Uint8Array([...head, ...tracks.flat()]);
}
