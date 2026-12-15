// Browser test of the PC Engine system in MSXTRACK Studio: choosing it, its
// six voices in every window, its instruments (wavetable, noise on E and F),
// playback, saving and opening .PTK files, reloads, the exports, and going
// back to the MSX.
// usage: node test/web/ui_pce.cjs http://localhost:8765/
const { chromium } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const url = process.argv[2] || 'http://localhost:8765/';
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
  const app = (f) => ev(new Function(`const a = window.msxtrack.app; return (${f})(a);`));
  const status = () => page.textContent('#status');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-pce-'));

  // ---- the picker ----
  check('the System list has the MSX and the PC Engine', /^msx,.*pce/.test(await page.$$eval('#system option', (o) => o.map((x) => x.value).join())) && !(await page.isDisabled('#system')));
  await page.evaluate(() => window.msxtrack.app.song.name = 'CHANGED');   // (unsaved: it asks first)
  await page.selectOption('#system', 'pce');
  await page.waitForFunction(() => window.msxtrack.app.system.id === 'pce');
  check('choosing the PC Engine starts a new song for it', /New PC Engine song/.test(await status()) && await app((a) => a.song.constructor.name === 'PceSong'));
  check('its starting sounds: wavetable instruments and drums', await app((a) => a.song.insName(17) === 'SINE' && a.song.insName(29) === 'KICK' && a.song.insName(31) === 'HIHAT'));
  check('the MSX-only tools are hidden', await page.isHidden('#btn-sfx') && await page.isHidden('#song-scc') && await page.isHidden('#lib-list'));
  check('only its exports and one frame rate', (await page.$$eval('#hz option', (o) => o.length)) === 1);

  // ---- the windows ----
  await page.click('#tab-tracker');
  check('the tracker shows voices A-F', (await page.$$eval('#chan-head .ch span', (e) => e.map((x) => x.textContent).join(''))) === 'ABCDEF');
  await page.click('#grid .prow[data-row="0"] .cell[data-ch="4"] .f[data-col="0"]');
  await page.keyboard.press('KeyQ');
  const c = await app((a) => a.song.getCell(a.pat, 0, 4));
  check('a note typed on voice E gets a wavetable instrument', c.note === 49 && c.ins > 16, JSON.stringify(c));
  check('the cursor stays on the one effect column', await app((a) => a.system.lastColumn(4) === 5));
  await page.click('#tab-roll');
  check('the piano roll has a tab per voice', (await page.$$('#view-roll [data-voice]')).length === 6);
  await page.click('#v-mixer');
  check('the mixer has six voices', (await page.$$eval('.mx-name', (e) => e.map((x) => x.textContent).join('|'))) === 'Voice A|Voice B|Voice C|Voice D|Voice E|Voice F|Master');
  check('the mixer says what the PC Engine keeps', /\.PTK/.test(await page.textContent('#mx-note')));
  await page.click('#v-mixer');
  await page.click('#tab-rack');
  check('the rack: the starting lines are on their voices', await app((a) => a.rack.every((r) => r.voice < 6 && r.ins > 16)));

  // ---- instruments ----
  await page.click('#ins-list [data-i="31"]');
  check('a noise drum: the editor has the N flag', await page.isVisible('.tg[data-bit="2"]') && await page.isHidden('.tg[data-bit="4"]'));
  check('the waveform editor is there', await page.isVisible('#wave-canvas') && /5-bit/.test(await page.textContent('#wave-note')));
  check('the instrument title has no chip name', !/SCC/.test(await page.textContent('#ins-title')));

  // ---- playing ----
  await page.setInputFiles('#file-open', path.join(__dirname, '../../web/songs/demo.ptk'));
  await page.waitForFunction(() => window.msxtrack.app.song.name === 'PCE DEMO');
  check('the PC Engine demo opens (.PTK)', /Opened demo\.ptk/.test(await status()));
  await page.click('#btn-play');
  await page.waitForFunction(() => window.msxtrack.app.playRow > 4, null, { timeout: 5000 }).catch(() => {});
  check('it plays: the position moves', await app((a) => a.playing > 0 && a.playRow > 4));
  const lv = await app((a) => [...document.querySelectorAll('#chan-head meter')].map((m) => +m.value));
  check('the voice meters move', lv.some((v) => v > 0), lv.join());
  await page.click('#btn-stop');

  // ---- save, reload, export ----
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-save')]);
  const saved = path.join(tmp, dl.suggestedFilename());
  await dl.saveAs(saved);
  const head = fs.readFileSync(saved).subarray(0, 6).toString();
  check('Save writes a .PTK file', dl.suggestedFilename().endsWith('.ptk') && head === 'PCETRK', `${dl.suggestedFilename()} ${head}`);
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && !window.msxtrack.app.starting);
  check('a reload brings the PC Engine song back', await app((a) => a.system.id === 'pce' && a.song.name === 'PCE DEMO') && (await page.inputValue('#system')) === 'pce');
  await page.click('#btn-export');
  check('the export formats: MP3, WAV, VGM', (await page.$$eval('input[name=fmt]', (e) => e.filter((x) => !x.closest('label').hidden).map((x) => x.value).join())) === 'mp3,wav,vgm');
  await page.check('input[name=fmt][value=vgm]');
  const [v] = await Promise.all([page.waitForEvent('download'), page.click('#exp-go')]);
  const vf = path.join(tmp, 'x.vgm');
  await v.saveAs(vf);
  const vb = fs.readFileSync(vf);
  check('VGM: a HuC6280 file', vb.subarray(0, 4).toString() === 'Vgm ' && vb.readUInt32LE(0xa4) === 3579545);
  await page.check('input[name=fmt][value=wav]');
  const [w] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('#exp-go')]);
  const wf = path.join(tmp, 'x.wav');
  await w.saveAs(wf);
  const wb = fs.readFileSync(wf);
  let peak = 0;
  for (let i = 44; i + 1 < wb.length; i += 2) peak = Math.max(peak, Math.abs(wb.readInt16LE(i)));
  check('WAV: the song, with sound', wb.subarray(0, 4).toString() === 'RIFF' && wb.length > 44100 * 20 && peak > 3000, `${wb.length} ${peak}`);
  await page.keyboard.press('Escape');

  // ---- back to the MSX ----
  await page.setInputFiles('#file-open', path.join(__dirname, '../../web/songs/demo.mtk'));
  await page.waitForFunction(() => window.msxtrack.app.system.id === 'msx');
  check('opening an .MTK song goes back to the MSX', await app((a) => a.song.name === 'DEMO TUNE') && (await page.inputValue('#system')) === 'msx');
  check('and its tools are back', await page.isVisible('#btn-sfx') && (await page.$$eval('#hz option', (o) => o.length)) === 2);
  await page.setInputFiles('#file-open', saved);
  await page.waitForFunction(() => window.msxtrack.app.system.id === 'pce');
  check('opening the saved .PTK goes to the PC Engine again', await app((a) => a.song.name === 'PCE DEMO'));
  await page.evaluate(() => { document.querySelector('.songs-list').closest('details').open = true; });
  check('the MSX example songs are hidden on the PC Engine', await page.isHidden('.songs-list [data-song="neon_run.mtk"]'));
  await page.click('.songs-list button');
  await page.waitForTimeout(800);
  check('Demo tune: the PC Engine demo, still on the PC Engine', await app((a) => a.system.id === 'pce' && a.song.name === 'PCE DEMO'));

  check('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`RESULT fails=${fails}`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
