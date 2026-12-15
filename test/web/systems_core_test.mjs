// The core helpers with the systems: core.js under Node with a tiny DOM stub.
// The MSX's helpers give what they gave before the system layer, for every
// instrument id; a made-up second system goes through the same helpers; the
// autosave of a system this version doesn't have is kept.
const WEB = new URL('../../web', import.meta.url).href;
globalThis.document = { addEventListener() {}, getElementById: () => ({ classList: { add() {}, remove() {}, toggle() {} }, dataset: {} }), title: '' };
globalThis.window = globalThis;
globalThis.localStorage = { _m: new Map(), getItem(k) { return this._m.get(k) ?? null; }, setItem(k, v) { this._m.set(k, String(v)); }, removeItem(k) { this._m.delete(k); } };
const C = await import(`${WEB}/js/core.js`);
const { Song, SCCINS, NINS } = await import(`${WEB}/js/mtk.js`);
const { createPlayer } = await import(`${WEB}/js/systems/audio.js`);
let fails = 0;
const check = (ok, what) => { if (!ok) { fails++; console.log(`FAIL ${what}`); } };
const { app } = C;
C.audio.send = () => {}; C.audio.cmd = async () => {};

// 1. the MSX: as before the system layer, for every instrument id the app can select (1-15, 17-31)
const oldIfv = (i, v) => ((i & 15) || 1) + (v >= 3 ? SCCINS : 0);
const oldClamp = (ins, scc) => { if (!scc && ins > SCCINS) ins -= SCCINS; return ins > SCCINS ? Math.min(Math.max(ins, SCCINS + 1), SCCINS + NINS - 1) : Math.min(Math.max(ins, 1), NINS - 1); };
for (const scc of [false, true]) {
  app.scc = scc;
  check(C.voiceCount() === (scc ? 8 : 3), `msx: voices shown scc=${scc}`);
  for (let i = 0; i <= 31; i++) {
    for (let v = 0; v < 8; v++) check(C.insForVoice(i, v) === oldIfv(i, v), `msx: insForVoice(${i}, ${v})`);
    app.ins = i; app.song = new Song(); C.clampSelection();
    check(app.ins === oldClamp(i, scc), `msx: clampSelection ins ${i} scc=${scc} -> ${app.ins}`);
  }
}

// 2. a fake second system: 4 voices on one chip, instruments 1-9, one frame rate
const FAKE = {
  id: 'fake', name: 'Fake', title: 'Fake', voiceNames: 'WXYZ', maxVoices: 4,
  chips: { only: { label: 'ONE', name: 'one', voices: [0, 1, 2, 3], bank: 0, count: 9 } },
  voiceCount: () => 4, chipOf: () => 'only', insChip: () => 'only', insLabel: String, lastColumn: () => 5,
  rates: [{ hz: 50, label: '50 Hz' }], defaultRack: [{ ins: 1, voice: 3, note: 25 }],
  fileExt: 'fak', fileKind: 'Fake song', demo: 'demo.mtk', Song, newSong: () => new Song(),
  songFromFile: (b) => Song.fromMTK(b), songToFile: (s) => s.toMTK({ sounds: true }), prepare() {},
  exports: ['wav'], exportAbout: { wav: 'w' }, features: {},
};
app.scc = true; app.ch = 7; app.ins = 20;
C.loadSong(FAKE.newSong(), 'x', null, { system: FAKE });
check(app.system === FAKE && app.mute.length === 4 && app.mixer.gain.length === 4, 'fake: setSystem gives it its voices');
check(app.ch < 4, 'fake: the cursor on one of its voices');
C.clampSelection();
check(app.ins >= 1 && app.ins <= 9, `fake: instrument clamped to its bank (${app.ins})`);
check(C.insForVoice(9, 3) === 9 && C.chipRange('only') === 'W–Z' && C.voiceCss(3) === '', 'fake: helpers');
check(!C.isSccVoice(3) && !C.isSccIns(5), 'fake: no SCC');
check(JSON.stringify(C.deriveRack(FAKE.newSong())) === JSON.stringify(FAKE.defaultRack), 'fake: starting rack');
let threw = false;
try { createPlayer('fake', 44100); } catch { threw = true; }
check(threw, 'fake: no player is an error (not the MSX player)');
check(!app.scc, 'fake: the MSX\'s SCC is off after switching system');

// 3. an autosave of a system this version doesn't have: kept until the song changes
const KEY = 'msxtrack-web-song';
app.starting = false;
const theirs = JSON.stringify({ system: 'nosuch', mtk: 'AAAA', saved: false, path: null });
localStorage.setItem(KEY, theirs);
check(C.restoreSong()?.unknown === 'nosuch', 'unknown system: restoreSong says which');
C.loadSong(new Song(), null, null, { system: C.systemById('msx'), keep: true });
C.saveNow();
check(localStorage.getItem(KEY) === theirs, 'unknown system: the autosave is kept');
C.songChanged(); C.saveNow();
check(JSON.parse(localStorage.getItem(KEY)).system === 'msx', 'unknown system: a change is saved over it');
check(C.systemById('MSX')?.id === 'msx' && C.systemById(null) === null, 'systemById: any case; not a string: none');
console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: systems+ OK');
process.exit(fails ? 1 : 0);
