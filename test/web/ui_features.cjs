// Browser test of the newer MSXTRACK Studio features: MIDI (keyboard
// input, .mid import and export), the instrument library, piano roll
// editing tools and the sound effect tester.
// usage: node test/web/ui_features.cjs http://localhost:8765/ <download dir>
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const url = process.argv[2] || 'http://localhost:8765/';
const outDir = process.argv[3] || '/tmp';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`); if (!ok) fails++; };

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song.name === 'DEMO TUNE');
  const ev = (f, a) => page.evaluate(f, a);
  const cell = (p, r, v) => ev(([p, r, v]) => window.msxtrack.app.song.getCell(p, r, v), [p, r, v]);
  const midi = (bytes) => ev((b) => window.msxtrack.midi(b), bytes);

  // ===================== MIDI =====================
  // export the demo as .mid
  await page.click('#btn-export');
  await page.check('input[name=fmt][value=mid]');
  check('MIDI export hides the audio options', await ev(() => document.getElementById('exp-audio').hidden));
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#exp-go')]);
  const midPath = path.join(outDir, 'demo.mid');
  await d.saveAs(midPath);
  await page.click('#dlg-export button[data-close]');
  const mid = fs.readFileSync(midPath);
  check('export .mid: a type 1 MIDI file', mid.toString('latin1', 0, 4) === 'MThd' && mid[9] === 1, `${mid.length} bytes`);
  const demoNotes = await ev(() => { const s = window.msxtrack.app.song; let n = 0; for (let i = 0; i < s.length; i++) for (let r = 0; r < s.patlen; r++) for (let v = 0; v < 3; v++) { const c = s.getCell(s.order(i), r, v); if (c.note && c.note < 97) n++; } return n; });

  // import it again through Open…
  await page.setInputFiles('#file-open', midPath);
  await page.waitForSelector('#dlg-midi[open]');
  const groups = await page.locator('#mi-groups select').count();
  check('Open… with a .mid shows the import dialog with its tracks', groups >= 6, groups);
  const auto = await ev(() => [...document.querySelectorAll('#mi-groups tr')].slice(1).every((tr) => {
    const name = tr.querySelector('td').firstChild.textContent.trim();     // "A ARP MIN"
    return tr.querySelector('[data-g]').value === String('ABC'.indexOf(name[0]))
      && tr.querySelector('[data-s] option:checked').textContent.slice(2) === name.slice(2);
  }));
  check('MSXTRACK\'s own tracks go back to their voices and sounds by themselves', auto);
  await page.click('#mi-go');
  await page.waitForFunction(() => window.msxtrack.app.song.name === 'DEMO_TUNE' || window.msxtrack.app.song.name === 'DEMO TUNE' || !document.getElementById('dlg-midi').open);
  const imp = await ev(() => { const s = window.msxtrack.app.song; let n = 0; for (let i = 0; i < s.length; i++) for (let r = 0; r < s.patlen; r++) for (let v = 0; v < 3; v++) { const c = s.getCell(s.order(i), r, v); if (c.note && c.note < 97) n++; } return { n, name: s.name, len: s.length }; });
  check('importing it gives a new song with every note', imp.n === demoNotes, `${imp.n} of ${demoNotes}, "${imp.name}"`);
  check('the imported song is in the rack', (await page.locator('.rk-row').count()) >= 3);
  await page.keyboard.press('Control+z');

  // a MIDI keyboard: notes in the tracker (step recording)
  await page.click('#tab-tracker');
  await page.click('#grid .prow[data-row="4"] .cell[data-ch="1"] .f[data-col="0"]');
  const p0 = await ev(() => window.msxtrack.app.pat);
  await ev(() => { window.msxtrack.app.ins = 3; });
  await midi([0x90, 60, 100]);
  await midi([0x80, 60, 0]);
  let c = await cell(p0, 4, 1);
  check('MIDI keyboard: middle C (60) types C-4 at the tracker cursor', c.note === 37 && c.ins === 3, JSON.stringify(c));
  await midi([0x90, 72, 100]); await midi([0x90, 72, 0]);
  check('... and the cursor moves on (note-on velocity 0 ends a note)', (await ev(() => window.msxtrack.app.row)) > 5 && (await cell(p0, 4 + (await ev(() => window.msxtrack.app.step)), 1)).note === 49);
  // with REC off it only plays
  await page.click('#btn-rec');
  const before = JSON.stringify(await cell(p0, 10, 1));
  await ev(() => { window.msxtrack.app.row = 10; });
  await midi([0x90, 64, 100]); await midi([0x80, 64, 0]);
  check('REC off: the MIDI keyboard only plays', JSON.stringify(await cell(p0, 10, 1)) === before);
  await page.click('#btn-rec');
  // live recording while it plays
  await page.click('#tab-roll');
  await page.click('.voices [data-voice="2"]');
  await page.click('#pat-new');
  const pl = await ev(() => window.msxtrack.app.pat);
  await page.click('#mode-pat');
  await page.click('#btn-play');
  await page.waitForFunction(() => window.msxtrack.app.playRow >= 2);
  await midi([0x90, 67, 100]);
  const r0 = await ev(() => window.msxtrack.app.song.getCell(window.msxtrack.app.pat, 0, 2) && window.msxtrack.app.playRow);
  await page.waitForFunction((r) => window.msxtrack.app.playRow >= r + 3 || window.msxtrack.app.playRow < r, r0);
  await midi([0x80, 67, 0]);
  await page.click('#btn-stop');
  const rec = await ev((p) => { const s = window.msxtrack.app.song, out = []; for (let r = 0; r < s.patlen; r++) { const c = s.getCell(p, r, 2); if (c.note) out.push(`${r}:${c.note}`); } return out; }, pl);
  check('live recording: the note lands on the playing row, with a note-off where the key was let go', rec.length === 2 && rec[0].endsWith(':44') && rec[1].endsWith(':97'), rec.join(' '));

  // ===================== sound library =====================
  const insBytes = (i) => ev((i) => { const s = window.msxtrack.app.song; return Array.from(s.data.slice(s.insOffset(i), s.insOffset(i) + 96)); }, i);
  const songHash = () => ev(() => Array.from(window.msxtrack.app.song.data).join(','));
  const cats = await page.$$eval('#lib-cats button', (b) => b.map((x) => x.textContent));
  check('library: six sound types', cats.length === 6 && cats[0] === 'Drums', cats.join(', '));
  check('library: drums listed', (await page.$$('#lib-list [data-k]')).length >= 8);
  await page.locator('#ins-list button[data-i="5"]').click();
  const ins5 = await insBytes(5);
  let h0 = await songHash();
  await page.click('#lib-cats button[data-cat="Bass"]');
  await page.click('#lib-list button[data-k="2"]');
  await page.waitForTimeout(100);
  check('library: clicking a sound previews it without changing the song', (await songHash()) === h0 && (await page.textContent('#lib-list .sel')).includes('SUB BASS'));
  check('library: the hint names the target instrument', (await page.textContent('#lib-target')).startsWith('5'));
  await page.click('#lib-list button[data-use="2"]');
  const want = await ev(async () => { const m = await import('./js/presets.js'); return Array.from(m.presetBytes(m.PRESETS.find((p) => p.name === 'SUB BASS'))); });
  check('Use: puts the sound in the selected instrument', JSON.stringify(await insBytes(5)) === JSON.stringify(want));
  check('Use: the instrument list shows the new name', (await page.textContent('#ins-list button[data-i="5"]')).includes('SUB BASS'));
  await page.keyboard.press('Control+z');
  check('Use: undo brings the old sound back', JSON.stringify(await insBytes(5)) === JSON.stringify(ins5));
  await page.keyboard.press('Control+y');
  await page.click('#lib-cats button[data-cat="Game FX"]');
  await page.dblclick('#lib-list button[data-k="0"]');
  check('double-click uses a sound', (await ev(() => window.msxtrack.app.song.insName(5))) === 'LASER');
  h0 = await songHash();
  const undoN = await ev(() => window.msxtrack.app.undo.length);
  await page.click('#lib-list button[data-use="0"]');
  check('Use again with the same sound makes no undo step', (await ev(() => window.msxtrack.app.undo.length)) === undoN && (await songHash()) === h0);
  // the preview must not leave the library sound in the song after a play
  await page.click('#lib-list button[data-k="3"]');
  await page.waitForTimeout(100);
  check('preview leaves the song alone', (await songHash()) === h0);
  // sounds from another .MTK
  await page.setInputFiles('#lib-file', path.join(__dirname, '../../web/songs/neon_run.mtk'));
  await page.waitForSelector('#lib-cats button[data-cat="file"]');
  const fileNames = await page.$$eval('#lib-list [data-k]', (b) => b.map((x) => x.textContent));
  const neon = await ev(async () => { const m = await import('./js/mtk.js'); const r = await fetch('songs/neon_run.mtk'); const s = m.Song.fromMTK(await r.arrayBuffer()); const out = []; for (let i = 1; i < 16; i++) if (s.insName(i)) out.push(s.insName(i)); return out; });
  check('.MTK file: its instruments are listed', fileNames.length >= neon.length && neon.every((n) => fileNames.includes(n)), fileNames.join(' '));
  check('.MTK file: the song itself is not loaded', (await ev(() => window.msxtrack.app.song.name)) !== 'NEON RUN' && (await songHash()) === h0);
  await page.click('#lib-list button[data-use="1"]');
  const fileIns = await ev(async () => { const m = await import('./js/mtk.js'); const r = await fetch('songs/neon_run.mtk'); const s = m.Song.fromMTK(await r.arrayBuffer()); return s.insName(2) || null; });
  check('.MTK file: Use copies that instrument', (await ev(() => window.msxtrack.app.song.insName(5))) === fileNames[1], `${fileNames[1]} / ${fileIns}`);
  await page.setInputFiles('#lib-file', { name: 'bad.mtk', mimeType: 'application/octet-stream', buffer: Buffer.from('nonsense') });
  await page.waitForTimeout(200);
  check('a bad file is refused with a message', (await page.textContent('#status')).includes('Not an MSXTRACK'));

  // ===================== piano roll tools =====================
  await page.click('#tab-roll');
  await page.click('.voices [data-voice="0"]');
  await page.click('#pat-new');
  const P = await ev(() => window.msxtrack.app.pat);
  // put notes in: [row, note, len]
  const setNotes = (list) => ev(async ([p, list]) => {
    const core = await import('./js/core.js'), s = window.msxtrack.app.song;
    for (let r = 0; r < 64; r++) s.setCell(p, r, 0, { note: 0, ins: 0, vol: null, fx: null, param: 0 });
    for (const [r, n, l] of list) {
      s.setCell(p, r, 0, { note: n, ins: 1, vol: null, fx: null, param: 0 });
      if (r + l < s.patlen && !s.getCell(p, r + l, 0).note) s.setCell(p, r + l, 0, { note: 97, ins: 0, vol: null, fx: null, param: 0 });
    }
    core.renderAll();
  }, [P, list]);
  const notesNow = () => ev(async (p) => (await import('./js/views/pianoroll.js')).voiceNotes(p, 0).map((n) => [n.row, n.note, n.len]), P);
  const selNow = () => ev(async () => (await import('./js/views/pianoroll.js')).rollSelection());
  const tidy = () => ev((p) => { const s = window.msxtrack.app.song; let last = 97; for (let r = 0; r < s.patlen; r++) { const n = s.getCell(p, r, 0).note; if (n === 97 && last === 97) return `stray note-off at ${r}`; if (n) last = n; } return ''; }, P);
  const at = async (row, note) => {
    await ev(() => { const sc = document.getElementById('pr-scroll'); sc.scrollTop = (96 - 56) * 12; sc.scrollLeft = 0; });
    const b = await page.locator('#pr-grid').boundingBox();
    return { x: b.x + row * 22 + 8, y: b.y + (96 - note) * 12 + 6 };
  };
  const undo0 = async () => ev(() => window.msxtrack.app.undo.length);
  await setNotes([[0, 37, 2], [4, 41, 2], [8, 44, 2], [12, 49, 2]]);
  await page.focus('#pr-grid');
  await page.keyboard.press('Control+a');
  check('Ctrl+A selects every note', JSON.stringify(await selNow()) === '[0,4,8,12]');
  let u = await undo0();
  await page.keyboard.press('ArrowUp');
  check('↑ transposes the selection a semitone, one undo step', JSON.stringify(await notesNow()) === '[[0,38,2],[4,42,2],[8,45,2],[12,50,2]]' && (await undo0()) === u + 1);
  await page.keyboard.press('Shift+ArrowDown');
  check('Shift+↓ goes an octave down', JSON.stringify(await notesNow()) === '[[0,26,2],[4,30,2],[8,33,2],[12,38,2]]');
  await page.keyboard.press('ArrowRight');
  check('→ moves the selection a step later', JSON.stringify(await notesNow()) === '[[1,26,2],[5,30,2],[9,33,2],[13,38,2]]' && JSON.stringify(await selNow()) === '[1,5,9,13]' && !(await tidy()), await tidy());
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  await page.focus('#pr-grid');
  check('undo brings the notes back', JSON.stringify(await notesNow()) === '[[0,37,2],[4,41,2],[8,44,2],[12,49,2]]');
  // Ctrl+drag a box around the first two notes
  let a = await at(0, 42), b2 = await at(6, 36);
  await page.keyboard.down('Control');
  await page.mouse.move(a.x - 4, a.y - 4); await page.mouse.down(); await page.mouse.move(b2.x, b2.y, { steps: 4 }); await page.mouse.up();
  await page.keyboard.up('Control');
  check('Ctrl+drag selects the notes in the box', JSON.stringify(await selNow()) === '[0,4]', JSON.stringify(await selNow()));
  // Shift+click adds a note
  a = await at(8, 44);
  await page.keyboard.down('Shift'); await page.mouse.click(a.x, a.y); await page.keyboard.up('Shift');
  check('Shift+click adds a note to the selection', JSON.stringify(await selNow()) === '[0,4,8]');
  await page.keyboard.down('Shift'); await page.mouse.click(a.x, a.y); await page.keyboard.up('Shift');
  check('... and again takes it away', JSON.stringify(await selNow()) === '[0,4]');
  // drag one of the selected notes: both move
  u = await undo0();
  a = await at(4, 41);
  await page.mouse.move(a.x, a.y); await page.mouse.down();
  const t = await at(6, 43);
  await page.mouse.move(t.x, t.y, { steps: 5 }); await page.mouse.up();
  check('dragging a selected note moves the whole selection', JSON.stringify(await notesNow()) === '[[2,39,2],[6,43,2],[8,44,2],[12,49,2]]' && (await undo0()) === u + 1 && !(await tidy()), JSON.stringify(await notesNow()));
  // copy and paste at the mouse
  await page.keyboard.press('Control+c');
  a = await at(20, 50);
  await page.mouse.move(a.x, a.y);
  await page.keyboard.press('Control+v');
  check('Ctrl+V pastes where the mouse is', JSON.stringify((await notesNow()).filter((n) => n[0] >= 20)) === '[[20,39,2],[24,43,2]]' && JSON.stringify(await selNow()) === '[20,24]');
  await page.keyboard.press('Control+b');
  check('Ctrl+B duplicates the selection right after it', JSON.stringify((await notesNow()).filter((n) => n[0] >= 26)) === '[[26,39,2],[30,43,2]]' && JSON.stringify(await selNow()) === '[26,30]', JSON.stringify(await notesNow()));
  await page.keyboard.press('Delete');
  check('Delete removes the selection', JSON.stringify((await notesNow()).filter((n) => n[0] >= 26)) === '[]' && !(await tidy()));
  // copy into another voice
  await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c');
  await page.click('.voices [data-voice="1"]');
  await page.focus('#pr-grid');
  await page.mouse.move(0, 0);
  await page.keyboard.press('Control+v');
  const vB = await ev(async (p) => (await import('./js/views/pianoroll.js')).voiceNotes(p, 1).map((n) => [n.row, n.note]), P);
  check('paste works across voices', vB.length === 6 && vB[0][0] === 2 && vB[0][1] === 39, JSON.stringify(vB));
  await page.click('.voices [data-voice="0"]');
  await page.focus('#pr-grid');
  // quantize
  await setNotes([[1, 37, 2], [5, 41, 2], [7, 44, 1], [14, 46, 2]]);
  await page.selectOption('#pr-q', '4');
  await page.click('.pr-tools [data-act="quant"]');
  check('Quantize with nothing selected snaps every note to 4 steps, ends stay where they were', JSON.stringify(await notesNow()) === '[[0,37,3],[4,41,3],[8,44,1],[16,46,1]]', JSON.stringify(await notesNow()));
  await setNotes([[5, 37, 1], [6, 41, 2]]);
  await page.selectOption('#pr-q', '8');
  await page.focus('#pr-grid');
  await page.keyboard.press('q');
  check('Quantize: two notes on one row – one stays, and it says so', (await notesNow()).length === 1 && (await page.textContent('#status')).includes('removed'), await page.textContent('#status'));
  // transpose buttons, at the edge
  await setNotes([[0, 90, 2], [4, 37, 2]]);
  await page.click('.pr-tools [data-tr="12"]');
  check('+12 with nothing selected: every note, stopping at the top', JSON.stringify(await notesNow()) === '[[0,96,2],[4,43,2]]' && (await page.textContent('#status')).includes('8 octaves'), JSON.stringify(await notesNow()));
  await page.click('.pr-tools [data-tr="-1"]');
  check('−1 button', JSON.stringify(await notesNow()) === '[[0,95,2],[4,42,2]]');
  check('the piano roll leaves no stray note-offs', !(await tidy()));

  // ===================== sound effect tester =====================
  const songBefore = await songHash();
  await page.click('#btn-sfx');
  check('SFX opens the tester with 8 pads', !(await ev(() => document.getElementById('sfx-panel').hidden)) && (await page.$$('.sfx-pad')).length === 8);
  const state = () => page.textContent('#sfx-state');
  await page.click('[data-fire="0"]');
  await page.waitForFunction(() => document.getElementById('sfx-state').textContent.includes('frames left'), null, { timeout: 2000 }).catch(() => {});
  check('a pad fires its instrument as an effect', /on voice C – \d+ frames left/.test(await state()), await state());
  check('... and shows the replayer call', (await page.textContent('#sfx-code')) === 'ld a,10 : ld b,49 : ld c,2 : call mtk_sfx');
  await page.waitForFunction(() => document.getElementById('sfx-state').textContent === 'No effect playing', null, { timeout: 3000 }).catch(() => {});
  check('a non-looping effect ends by itself', (await state()) === 'No effect playing');
  // pad 5 is the looping siren: it needs Stop
  await page.focus('#sfx-panel');
  await page.keyboard.press('5');
  await page.waitForTimeout(600);
  check('key 5 fires pad 5; a looping effect keeps going', (await state()).includes('loops until'), await state());
  await page.click('#sfx-stop');
  await page.waitForFunction(() => document.getElementById('sfx-state').textContent === 'No effect playing', null, { timeout: 2000 }).catch(() => {});
  check('Stop effect ends it', (await state()) === 'No effect playing');
  // change a pad: instrument, note and voice; kept after a reload
  await page.selectOption('.sfx-pad[data-k="1"] select[data-f="ins"]', '3');
  await page.selectOption('.sfx-pad[data-k="1"] select[data-f="note"]', '25');
  await page.selectOption('.sfx-pad[data-k="1"] select[data-f="ch"]', '0');
  check('a pad shows its new instrument', (await page.textContent('[data-fire="1"]')).includes('BASS'));
  await page.click('[data-fire="1"]');
  check('... and fires it on its voice and note', (await page.textContent('#sfx-code')) === 'ld a,3 : ld b,25 : ld c,0 : call mtk_sfx');
  // over the music: the effect owns its voice in the engine
  await page.click('#sfx-play');
  await page.waitForFunction(() => window.msxtrack.app.playing);
  await page.click('[data-fire="0"]');
  await page.waitForTimeout(60);
  check('fires over the playing song', (await state()).includes('voice C') && (await ev(() => window.msxtrack.app.playing)));
  await page.click('#sfx-play');
  check('the tester never changes the song', (await songHash()) === songBefore);
  await page.keyboard.press('Escape');
  check('Escape closes the tester', await ev(() => document.getElementById('sfx-panel').hidden));
  await page.reload();
  await page.waitForFunction(() => window.msxtrack);
  await page.click('#btn-sfx');
  check('pads are remembered', (await page.textContent('[data-fire="1"]')).includes('BASS') && (await page.inputValue('.sfx-pad[data-k="1"] select[data-f="note"]')) === '25');
  await page.click('#sfx-close');

  // ===================== groove, 2nd effect column, chains, fine pitch =====================
  await page.click('#btn-new');
  await page.waitForFunction(() => window.msxtrack.app.song.name !== 'DEMO TUNE');
  await page.fill('#song-groove', '8 4');
  await page.press('#song-groove', 'Enter');
  check('groove 8 4 is stored', JSON.stringify(await ev(() => window.msxtrack.app.song.groove)) === '[8,4]');
  check('the BPM follows the groove (6 frames a row on average)', (await page.inputValue('#bpm')) === String(Math.round(59.923 * 60 / 24)), await page.inputValue('#bpm'));
  await page.fill('#song-groove', '8 x');
  await page.press('#song-groove', 'Enter');
  check('a bad groove is refused and the old one kept', (await page.inputValue('#song-groove')) === '8 4' && (await page.textContent('#status')).includes('Groove'));
  await page.click('#btn-undo');
  check('undo removes the groove', JSON.stringify(await ev(() => window.msxtrack.app.song.groove)) === '[]');
  await page.click('#btn-redo');
  // the second effect column in the tracker
  await page.click('#tab-tracker');
  const P2 = await ev(() => window.msxtrack.app.pat);
  await page.click('#grid .prow[data-row="0"] .cell[data-ch="1"] .f[data-col="6"]');
  await page.keyboard.type('437');
  const f2 = await ev((p) => window.msxtrack.app.song.getFx2(p, 0, 1), P2);
  check('typing in effect column 2 sets it (437 = vibrato)', f2.fx === 4 && f2.param === 0x37, JSON.stringify(f2));
  check('... and moves down a row', (await ev(() => window.msxtrack.app.row)) === 1);
  check('effect column 2 shows in the grid', (await page.textContent('#grid .prow[data-row="0"] .cell[data-ch="1"] .fx2')).replace(/\s/g, '') === '437');
  check('the hint explains column 2', (await page.textContent('#hint')).includes('column 2'));
  await page.click('#grid .prow[data-row="0"] .cell[data-ch="1"] .f[data-col="3"]');
  await page.keyboard.type('A0F');
  check('column 1 and column 2 are separate', (await ev((p) => window.msxtrack.app.song.getCell(p, 0, 1).fx, P2)) === 10 && (await ev((p) => window.msxtrack.app.song.getFx2(p, 0, 1).fx, P2)) === 4);
  await page.click('#grid .prow[data-row="0"] .cell[data-ch="1"] .f[data-col="0"]');
  await page.keyboard.press('Insert');
  check('Insert moves column 2 down with the notes', (await ev((p) => window.msxtrack.app.song.getFx2(p, 1, 1).fx, P2)) === 4 && (await ev((p) => window.msxtrack.app.song.getFx2(p, 0, 1).fx, P2)) === null);
  await page.click('#pat-clone');
  const P3 = await ev(() => window.msxtrack.app.pat);
  check('copying a pattern copies column 2', P3 !== P2 && (await ev((p) => window.msxtrack.app.song.getFx2(p, 1, 1).param, P3)) === 0x37);
  await page.click('#grid .prow[data-row="1"] .cell[data-ch="1"] .f[data-col="7"]');
  await page.keyboard.press('Delete');
  check('Delete clears column 2', (await ev((p) => window.msxtrack.app.song.getFx2(p, 1, 1).fx, P3)) === null);
  // chained instruments and fine pitch
  await page.locator('#ins-list button[data-i="2"]').click();
  await page.click('.ins-ui [data-ui="classic"]');
  await page.selectOption('#ins-next', '3');
  check('Then play chains instrument 2 to 3', (await ev(() => window.msxtrack.app.song.insByte(2, 7))) === 3);
  check('the chain and its length are shown', /2 → 3: \d+ steps/.test(await page.textContent('#ins-chain')), await page.textContent('#ins-chain'));
  await page.locator('#ins-list button[data-i="3"]').click();
  await page.selectOption('#ins-next', '2');
  check('a circular chain says it goes round', (await page.textContent('#ins-chain')).includes('round again'));
  await page.selectOption('#ins-next', '0');
  await page.click('#steps .tg[data-step="0"][data-bit="8"]');
  check('the F button sets fine pitch on a step', ((await ev(() => window.msxtrack.app.song.stepByte(3, 0, 4))) & 8) === 8);
  await page.selectOption('#ins-shape', '10');
  await ev(() => { const s = window.msxtrack.app.song; s.setInsByte(3, 3, (s.insByte(3, 3) & 15) | 0x50); });
  await page.selectOption('#ins-shape', '12');
  check('changing the envelope shape keeps the sample number', (await ev(() => window.msxtrack.app.song.insByte(3, 3))) === 0x5c);
  await ev(() => { const s = window.msxtrack.app.song; s.setInsByte(3, 3, s.insByte(3, 3) & 15); });
  // it all survives a save and a load
  const rt = await ev(async () => {
    const m = await import('./js/mtk.js'), s = window.msxtrack.app.song;
    const b = m.Song.fromMTK(s.toMTK());
    return b.data.every((x, i) => x === s.data[i]) && s.toMTK().length;
  });
  check('.MTK save and load keep groove, column 2, chains and flags', !!rt, rt);
  await page.reload();
  await page.waitForFunction(() => window.msxtrack);
  check('autosave keeps them too', JSON.stringify(await ev(() => window.msxtrack.app.song.groove)) === '[8,4]' && (await ev(() => window.msxtrack.app.song.insByte(2, 7))) === 3 && (await ev((p) => window.msxtrack.app.song.getFx2(p, 1, 1).param, P2)) === 0x37);

  // ===================== sample drums =====================
  await page.locator('#ins-list button[data-i="4"]').click();
  check('no sample: the sample editor is hidden', await page.isHidden('#smp-edit'));
  await page.selectOption('#ins-smp', '1');
  check('picking sample 1 stores it in the shape byte', ((await ev(() => window.msxtrack.app.song.insByte(4, 3))) >> 4) === 1);
  check('an empty slot says so', (await page.isVisible('#smp-edit')) && (await page.textContent('#smp-info')).includes('Empty'));
  await page.selectOption('#smp-kit', { label: 'KICK' });
  const kick = await ev(() => window.msxtrack.app.song.sampleLength(1));
  check('the kit puts a kick in slot 1', kick > 1000, kick);
  check('the slot list shows its length', (await page.textContent('#ins-smp option[value="1"]')).includes('0.2'));
  await page.click('#btn-undo');
  check('undo takes the kick out again', (await ev(() => window.msxtrack.app.song.sampleLength(1))) === 0);
  await page.click('#btn-redo');
  check('redo puts it back', (await ev(() => window.msxtrack.app.song.sampleLength(1))) === kick);
  // a WAV file: 1 second of a 440 Hz tone, longer than a sample can be
  const rate = 22050, n = rate, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  await page.locator('#ins-list button[data-i="5"]').click();
  await page.selectOption('#ins-smp', '2');
  await page.setInputFiles('#smp-file', { name: 'tone.wav', mimeType: 'audio/wav', buffer: wav });
  await page.waitForFunction(() => window.msxtrack.app.song.sampleLength(2) > 0);
  check('a WAV file becomes sample 2, cut to the longest sample', (await ev(() => window.msxtrack.app.song.sampleLength(2))) === 4096 && (await page.textContent('#status')).includes('cut'));
  await page.setInputFiles('#smp-file', { name: 'junk.wav', mimeType: 'audio/wav', buffer: Buffer.from('not audio at all') });
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('junk.wav'));
  check('a file that is not sound is refused, the sample kept', (await ev(() => window.msxtrack.app.song.sampleLength(2))) === 4096);
  // the web player plays it: the sample's writes land in the frames
  const played = await ev(async () => {
    const { Synth } = await import('./js/synth.js');
    const s = window.msxtrack.app.song, sy = new Synth(44100, s.data.slice());
    let bursts = 0;
    sy.onFrame = (e) => { if (e.burst) bursts++; };
    sy.engine.jam(0, 49, 0x40, 0, 0, 60);
    const out = new Float32Array(44100);
    sy.process(out, out.length);
    return { bursts, finite: out.every(Number.isFinite), peak: Math.max(...out.map(Math.abs)) };
  });
  check('a note on the sample instrument plays the kick in the web player', played.bursts >= 12 && played.finite && played.peak > 0.05, JSON.stringify(played));
  const rom = await ev(async () => {
    const r = await import('./js/rom.js');
    return r.makeRom(await r.loadTemplate(), window.msxtrack.app.song).size;
  });
  check('the song with samples still makes a .ROM', rom === 0x8000 || rom === 0x4000, rom);
  const rt2 = await ev(async () => {
    const m = await import('./js/mtk.js'), s = window.msxtrack.app.song, b = m.Song.fromMTK(s.toMTK());
    return b.getSample(1).join() === s.getSample(1).join() && b.sampleLength(2) === 4096;
  });
  check('.MTK save and load keep the samples', rt2);
  await page.selectOption('#ins-smp', '2');
  await page.click('#smp-clear');
  check('Clear sample empties the slot', (await ev(() => window.msxtrack.app.song.sampleLength(2))) === 0);

  check('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`RESULT fails=${fails}`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
