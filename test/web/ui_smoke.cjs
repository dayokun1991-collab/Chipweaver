// End-to-end test of Chipweaver (the web version) in headless Chromium.
// usage: node test/web/ui_smoke.cjs http://localhost:8765/ <download dir>
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const url = process.argv[2] || 'http://localhost:8765/';
const outDir = process.argv[3] || '/tmp';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); if (!ok) fails++; };

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song.name === 'DEMO TUNE');
  const ev = (f, ...a) => page.evaluate(f, ...a);
  const cell = (p, r, v) => ev(([p, r, v]) => window.msxtrack.app.song.getCell(p, r, v), [p, r, v]);
  const S = () => window.msxtrack.app;

  check('demo loaded into the rack', (await page.locator('.rk-row').count()) >= 5);
  check('playlist shows 5 blocks', (await page.locator('.pl-block').count()) === 5);

  // ---- playback: pattern mode loops the selected pattern, song mode plays the playlist ----
  await page.click('#btn-play');
  await page.waitForTimeout(1200);
  let st = await ev(() => ({ p: window.msxtrack.app.playing, row: window.msxtrack.app.playRow, pp: window.msxtrack.app.playPat }));
  check('PAT mode loops the selected pattern', st.p === 2 && st.row > 0 && st.pp === 0, JSON.stringify(st));
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  check('Space stops', (await ev(() => window.msxtrack.app.playing)) === 0);
  await page.click('#mode-song');
  await page.click('#btn-play');
  await page.waitForTimeout(1200);
  st = await ev(() => ({ p: window.msxtrack.app.playing, ord: window.msxtrack.app.playOrd }));
  check('SONG mode plays the playlist', st.p === 1 && st.ord >= 0, JSON.stringify(st));
  check('LCD clock runs', !(await page.textContent('#lcd-time')).startsWith('001:1:1'));
  await page.click('#btn-stop');
  await page.click('#mode-pat');

  // ---- drag an instrument from the browser onto the channel rack ----
  const dragIns = async (ins, to, shift = false) => {
    await page.locator(`#ins-list button[data-i="${ins}"]`).scrollIntoViewIfNeeded();
    const from = await page.locator(`#ins-list button[data-i="${ins}"]`).boundingBox();
    await page.mouse.move(from.x + 30, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };
  const pluckRow = await page.locator('.rk-row', { has: page.locator('.rk-name', { hasText: 'PLUCK' }) }).boundingBox();
  const rackLen = await ev(() => window.msxtrack.app.rack.length);
  await dragIns(10, { x: pluckRow.x + 60, y: pluckRow.y + pluckRow.height / 2 }, true);
  const melody = await cell(1, 0, 0);   // the demo's melody: pattern 1, voice A
  check('Shift+dropping LASER on the PLUCK line swaps its instrument', await page.locator('.rk-name', { hasText: 'LASER' }).count() === 1
    && await page.locator('.rk-name', { hasText: 'PLUCK' }).count() === 0, `rack: ${await ev(() => window.msxtrack.app.rack.map((c) => c.ins).join(','))}`);
  check('... and its notes in every pattern play LASER', melody.note && melody.ins === 10, JSON.stringify(melody));
  await page.keyboard.press('Control+z');
  check('Ctrl+Z gives the line and its notes PLUCK back', (await cell(1, 0, 0)).ins === 2 && await page.locator('.rk-name', { hasText: 'PLUCK' }).count() === 1);
  // a plain drop changes the open pattern only
  await ev(() => { window.msxtrack.app.pat = 1; });
  await page.click('#pat-clone');
  const copy = await ev(() => window.msxtrack.app.pat);
  const pr = await page.locator('.rk-row', { has: page.locator('.rk-name', { hasText: 'PLUCK' }) }).boundingBox();
  await dragIns(10, { x: pr.x + 60, y: pr.y + pr.height / 2 });
  check('dropping LASER changes the open pattern only', (await cell(copy, 0, 0)).ins === 10 && (await cell(1, 0, 0)).ins === 2,
    `${(await cell(copy, 0, 0)).ins} / ${(await cell(1, 0, 0)).ins}`);
  check('... and the rack keeps a PLUCK line for the other pattern', await page.locator('.rk-name', { hasText: 'PLUCK' }).count() === 1
    && await page.locator('.rk-name', { hasText: 'LASER' }).count() === 1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await ev(() => { window.msxtrack.app.pat = 0; });
  check('Ctrl+Z undoes it and the copy', (await ev((p) => window.msxtrack.app.song.patternEmpty(p), copy))
    && await page.locator('.rk-name', { hasText: 'LASER' }).count() === 0);
  const foot = await page.locator('.rk-foot .note').boundingBox();
  await dragIns(12, { x: foot.x + 40, y: foot.y - 6 });
  check('dropping on empty rack space adds a line', (await ev(() => window.msxtrack.app.rack.length)) === rackLen + 1
    && (await ev(() => window.msxtrack.app.rack.at(-1).ins)) === 12);
  await page.keyboard.press('Control+z');
  await page.locator('#ins-list button[data-i="4"]').click();
  check('clicking an instrument still selects it', (await ev(() => window.msxtrack.app.ins)) === 4 && (await ev(() => window.msxtrack.app.rack.length)) === rackLen);

  // ---- a new empty pattern to work on ----
  await page.click('#pat-new');
  const pat = await ev(() => window.msxtrack.app.pat);
  check('+ makes an empty pattern', pat >= 3 && (await ev((p) => window.msxtrack.app.song.patternEmpty(p), pat)));

  // ---- channel rack ----
  const plucks = page.locator('.rk-row', { has: page.locator('.rk-name', { hasText: 'PLUCK' }) });
  await plucks.locator('.st[data-r="2"]').click();
  let c = await cell(pat, 2, 0);
  check('a step writes the channel\'s note on its voice', c.note === 49 && c.ins === 2, JSON.stringify(c));
  const kick = page.locator('.rk-row', { has: page.locator('.rk-name', { hasText: 'KICK' }) });
  const a = await kick.locator('.st[data-r="4"]').boundingBox();
  const b = await kick.locator('.st[data-r="7"]').boundingBox();
  await page.mouse.move(a.x + 5, a.y + 5);
  await page.mouse.down();
  await page.mouse.move(b.x + 5, b.y + 5, { steps: 6 });
  await page.mouse.up();
  const kicks = [];
  for (let r = 4; r <= 7; r++) kicks.push((await cell(pat, r, 2)).ins);
  check('dragging paints steps', kicks.every((i) => i === 6), kicks.join(','));
  await page.keyboard.press('Control+z');
  check('one Ctrl+Z undoes the whole paint stroke', (await cell(pat, 5, 2)).note === 0 && (await cell(pat, 2, 0)).note === 49);
  await plucks.locator('.st[data-r="2"]').click();
  check('clicking a lit step clears it', (await cell(pat, 2, 0)).note === 0);

  // ---- piano roll ----
  await page.click('#tab-roll');
  await page.click('.voices [data-voice="0"]');
  await ev(() => { document.getElementById('pr-scroll').scrollTop = (96 - 60) * 12; });
  const grid = await page.locator('#pr-grid').boundingBox();
  const at = (row, note) => ({ x: grid.x + row * 22 + 6, y: grid.y + (96 - note) * 12 + 6 });
  const g = () => page.locator('#pr-grid').boundingBox();
  let p0 = at(0, 52);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  let p1 = at(3, 52);
  await page.mouse.move(p1.x, p1.y, { steps: 4 });
  await page.mouse.up();
  c = await cell(pat, 0, 0);
  let off = await cell(pat, 4, 0);
  check('drawing a note: start and length', c.note === 52 && off.note === 97, `${c.note} / off ${off.note}`);
  // resize from its end
  p0 = at(3, 52); p0.x = grid.x + 4 * 22 - 3;
  p1 = at(7, 52);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 4 });
  await page.mouse.up();
  check('dragging the end resizes it', (await cell(pat, 4, 0)).note === 0 && (await cell(pat, 8, 0)).note === 97);
  // move it
  p0 = at(1, 52); p1 = at(9, 54);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 6 });
  await page.mouse.up();
  c = await cell(pat, 8, 0);
  check('dragging moves it in time and pitch', (await cell(pat, 0, 0)).note === 0 && c.note === 54 && (await cell(pat, 16, 0)).note === 97, JSON.stringify(c));
  // delete with a right-click
  p0 = at(10, 54);
  await page.mouse.click(p0.x, p0.y, { button: 'right' });
  check('right-click deletes it', (await cell(pat, 8, 0)).note === 0 && (await cell(pat, 16, 0)).note === 0);

  // ---- playlist ----
  const len0 = await ev(() => window.msxtrack.app.song.length);
  await page.locator('.pl-empty').first().click();
  check('clicking after the end adds the selected pattern', (await ev(() => window.msxtrack.app.song.length)) === len0 + 1
    && (await ev((n) => window.msxtrack.app.song.order(n), len0)) === pat);
  await page.locator(`.pl-block[data-i="${len0}"]`).click({ button: 'right' });
  check('right-click removes a block', (await ev(() => window.msxtrack.app.song.length)) === len0);
  const orders = () => ev(() => Array.from({ length: window.msxtrack.app.song.length }, (_, i) => window.msxtrack.app.song.order(i)).join(','));
  const before = await orders();
  const b0 = await page.locator('.pl-block[data-i="0"]').boundingBox();
  await page.mouse.move(b0.x + 20, b0.y + 40);
  await page.mouse.down();
  await page.mouse.move(b0.x + 20 + 128, b0.y + 40, { steps: 8 });
  await page.mouse.up();
  check('dragging a block moves it', (await orders()) === '1,1,0,2,2', `${before} -> ${await orders()}`);
  const b4 = await page.locator('.pl-block[data-i="4"]').boundingBox();
  await page.keyboard.down('Shift');
  await page.mouse.move(b4.x + 20, b4.y + 40);
  await page.mouse.down();
  await page.mouse.move(b4.x + 20 - 256, b4.y + 40, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  check('Shift+drag copies a block', (await orders()) === '2,1,1,0,2,2', await orders());
  await page.locator('.pl-tick[data-i="3"]').click();
  check('clicking the ruler sets the loop point', (await ev(() => window.msxtrack.app.song.loop)) === 3);
  await page.locator('.pl-block[data-i="1"]').click();
  check('clicking a block selects its pattern', (await ev(() => window.msxtrack.app.pat)) === 1);

  // ---- tracker still works ----
  await page.click('#tab-tracker');
  await page.click('#grid .prow[data-row="1"] .cell[data-ch="0"] .f[data-col="0"]');
  await page.keyboard.press('KeyQ');
  check('tracker: Q types C-5', (await cell(1, 1, 0)).note === 49);

  // ---- save and open ----
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save')]);
  const mtk = path.join(outDir, 'ui_test.mtk');
  await dl.saveAs(mtk);
  check('saved .MTK', fs.readFileSync(mtk).subarray(0, 6).toString() === 'MSXTRK');
  await page.click('#btn-new');
  await page.waitForFunction(() => window.msxtrack.app.song.name === 'SONG');
  await page.setInputFiles('#file-open', mtk);
  await page.waitForFunction(() => window.msxtrack.app.song.name === 'DEMO TUNE');
  check('reopened song keeps the playlist and edits', (await orders()) === '2,1,1,0,2,2' && (await cell(1, 1, 0)).note === 49);
  // a file that is not a song: said so, and the song stays; a damaged song file: what is wrong with it
  await page.setInputFiles('#file-open', { name: 'readme.txt', mimeType: 'text/plain', buffer: Buffer.from('hello, not a song') });
  await page.waitForFunction(() => /readme/.test(document.getElementById('status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('Open of a file that is not a song: "not a song", the song stays', /readme\.txt is not a song \(\.mtk, .*\) or MIDI file/.test(await page.textContent('#status'))
    && (await page.evaluate(() => window.msxtrack.app.song.name)) === 'DEMO TUNE', await page.textContent('#status'));
  await page.setInputFiles('#file-open', { name: 'broken.mtk', mimeType: 'application/octet-stream', buffer: Buffer.from('nonsense') });
  await page.waitForFunction(() => /broken/.test(document.getElementById('status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('Open of a damaged .mtk: the MSX song file\'s own message', /Could not open broken\.mtk: Not an MSXTRACK song/.test(await page.textContent('#status')), await page.textContent('#status'));

  // ---- export: mono MP3, then stereo WAV with the mixer ----
  const exportAs = async (fmt) => {
    await page.click('#btn-export');
    await page.check(`input[name=fmt][value=${fmt}]`);
    const [d] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#exp-go')]);
    const p = path.join(outDir, `ui_test.${fmt}`);
    await d.saveAs(p);
    await page.click('#dlg-export button[data-close]');
    return p;
  };
  const romf = await exportAs('rom');
  const rom = fs.readFileSync(romf);
  const ref = await ev(() => Array.from(window.msxtrack.app.song.compacted().toMTK()));
  check('export .ROM: a cartridge with the song in it', rom.length % 16384 === 0 && rom[0] === 0x41 && rom[1] === 0x42
    && rom.indexOf(Buffer.from(ref)) > 0, `${rom.length} bytes`);
  check('... the audio options are hidden for a ROM', await ev(() => { document.querySelector('input[name=fmt][value=rom]').click(); return document.getElementById('exp-audio').hidden; }));
  await page.keyboard.press('Escape').catch(() => {});
  const vgmf = await exportAs('vgm');
  const vg = fs.readFileSync(vgmf);
  check('export VGM: a VGM 1.61 file for the AY-3-8910', vg.toString('latin1', 0, 4) === 'Vgm ' && vg.readUInt32LE(8) === 0x161 && vg.readUInt32LE(0x74) === 1789773, `${vg.length} bytes`);
  const mp3 = await exportAs('mp3');
  check('export MP3', fs.statSync(mp3).size > 50000, `${fs.statSync(mp3).size} bytes`);
  await page.click('#v-mixer');
  await ev(() => {
    const pan = document.querySelector('.mx-strip[data-v="0"] .mx-pan');
    pan.value = -100; pan.dispatchEvent(new Event('input', { bubbles: true }));
  });
  check('mixer pans voice A left', (await ev(() => window.msxtrack.app.mixer.pan[0])) === -1);
  const wav = await exportAs('wav');
  const w = fs.readFileSync(wav);
  check('mixer gives a stereo WAV', w.readUInt16LE(22) === 2, `${w.readUInt16LE(22)} channels`);
  let diff = 0;
  for (let i = 44; i < w.length - 4; i += 4) diff += Math.abs(w.readInt16LE(i) - w.readInt16LE(i + 2));
  check('left and right differ', diff > 1e6, `${diff}`);
  await page.click('.mx-strip[data-v="1"] .mx-solo');
  check('solo mutes the other voices (and leaves the hidden SCC voices alone)', JSON.stringify(await ev(() => window.msxtrack.app.mute)) === '[true,false,true,false,false,false,false,false]');

  // ---- channel settings: the knobs style ----
  await page.locator('#ins-list button[data-i="2"]').click();
  await page.click('.ins-ui [data-ui="knobs"]');
  check('Knobs switches the channel settings to knobs and sliders', await page.isVisible('#ins-knobs') && !(await page.isVisible('#ins-classic')));
  const insB = (k) => ev((k) => window.msxtrack.app.song.insByte(2, k), k);
  const sp0 = await insB(2), uK = await ev(() => window.msxtrack.app.undo.length);
  const kb = await page.locator('.knob[data-k="speed"]').boundingBox();
  await page.mouse.move(kb.x + 32, kb.y + 30); await page.mouse.down();
  await page.mouse.move(kb.x + 32, kb.y - 10, { steps: 8 }); await page.mouse.up();
  check('dragging a knob up turns the value up, as one undo step', (await insB(2)) > sp0 && (await ev(() => window.msxtrack.app.undo.length)) === uK + 1, `${sp0} -> ${await insB(2)}`);
  await page.locator('#kn-lanes [data-lane="0"]').click();
  const k0 = await page.locator('#kn-lane .ks[data-step="0"]').boundingBox();
  const k3 = await page.locator('#kn-lane .ks[data-step="3"]').boundingBox();
  await page.mouse.move(k0.x + 5, k0.y + k0.height - 3); await page.mouse.down();
  await page.mouse.move(k3.x + 5, k3.y + k3.height - 3, { steps: 6 }); await page.mouse.up();
  const vols = await ev(() => [0, 1, 2, 3].map((k) => window.msxtrack.app.song.stepByte(2, k, 0) & 15));
  check('dragging across the volume sliders draws the steps', vols.every((v) => v === 0), vols.join(','));
  await page.locator('#kn-leds .led[data-step="1"][data-bit="2"]').click();
  check('an LED toggles noise on a step', ((await ev(() => window.msxtrack.app.song.stepByte(2, 1, 4))) & 2) === 2);
  await page.click('.ins-ui [data-ui="classic"]');
  check('Classic shows the same instrument', +(await page.inputValue('#ins-speed')) === (await insB(2)));
  for (let i = 0; i < 4; i++) await page.click('#btn-undo');
  check('undo puts the instrument back', (await insB(2)) === sp0);
  await page.click('.ins-ui [data-ui="knobs"]');

  check('no errors in the page', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: path.join(outDir, 'ui_test.png') });
  await browser.close();
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})();
