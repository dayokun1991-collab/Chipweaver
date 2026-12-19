// Browser test of the Konami SCC voices D-H in Chipweaver: switching
// them on, the tracker, SCC instruments and waveforms, rack, piano roll,
// mixer, playback and the exports.
// usage: node test/web/ui_scc.cjs http://localhost:8765/
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://localhost:8765/';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`); if (!ok) fails++; };

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song.name === 'DEMO TUNE');
  const ev = (f, a) => page.evaluate(f, a);
  const song = (f, a) => ev(([src, x]) => new Function('s', 'a', `return (${src})(s, a)`)(window.msxtrack.app.song, x), [f.toString(), a]);
  const status = () => page.textContent('#status');

  // ---- off by default ----
  await page.click('#tab-tracker');
  check('a PSG song: 3 voices in the tracker, no SCC tab', (await page.$$('#chan-head .ch')).length === 3 && await page.isHidden('#ins-bank'),
    `${(await page.$$('#chan-head .ch')).length} ${await page.isHidden('#ins-bank')}`);

  // ---- switch on ----
  await page.check('#song-scc');
  check('SCC on: the song gets SCC instruments and waveforms', await song((s) => s.insName(17) === 'SINE' && s.getWave(3)[0] === 127));
  check('the tracker shows voices A-H', (await page.$$eval('#chan-head .ch span', (e) => e.map((x) => x.textContent).join(''))) === 'ABCDEFGH');
  check('the instrument list has PSG and SCC tabs', await page.isVisible('#ins-bank'));
  const P = await ev(() => window.msxtrack.app.pat);
  await page.click('#grid .prow[data-row="2"] .cell[data-ch="5"] .f[data-col="0"]');
  await page.keyboard.press('KeyQ');
  const c = await song((s, p) => s.getCell(p, 2, 5), P);
  check('a note typed on voice F goes in the SCC pattern with an SCC instrument', c.note === 49 && c.ins > 16 && await song((s) => s.usesScc()), JSON.stringify(c));
  await page.click('#grid .prow[data-row="2"] .cell[data-ch="5"] .f[data-col="1"]');
  await page.keyboard.press('3');
  check('typing instrument 3 on an SCC voice selects SCC instrument 3', (await song((s, p) => s.getCell(p, 2, 5).ins, P)) === 19 && (await ev(() => window.msxtrack.app.ins)) === 19);
  await page.click('#grid .prow[data-row="2"] .cell[data-ch="5"] .f[data-col="5"]');
  await page.keyboard.press('ArrowRight');
  check('→ from the last column of an SCC voice goes to the next voice (one effect column)', (await ev(() => [window.msxtrack.app.ch, window.msxtrack.app.col].join())) === '6,0');
  await page.keyboard.press('Tab');
  check('Tab goes on to H', (await ev(() => window.msxtrack.app.ch)) === 7);
  await page.keyboard.press('Tab');
  check('Tab from H leaves the grid (no keyboard trap)', (await ev(() => [window.msxtrack.app.ch, document.activeElement.id].join())) !== '7,grid');
  await page.click('#grid .prow[data-row="2"] .cell[data-ch="0"] .f[data-col="0"]');
  await page.click('#song-scc');
  check('the SCC cannot be switched off while voices D-H have notes', (await page.isChecked('#song-scc')) && (await status()).includes('D–H'));

  // ---- SCC instruments and waveforms ----
  await page.click('#ins-bank [data-bank="16"]');
  await page.locator('#ins-list button[data-i="18"]').click();
  check('SCC instrument 2 in the channel settings: no envelope, a waveform editor', (await page.textContent('#ins-title')).startsWith('SCC') && await page.isHidden('#ins-shape') && await page.isVisible('#wave-canvas') && await page.isHidden('#ins-smp'));
  check('the step rows show WAV, no N or E flags', (await page.$$eval('#steps .lab', (e) => e.map((x) => x.textContent).join(','))) === ',VOL,ARP,SWP,WAV,T,F');
  const w = await ev(() => window.msxtrack.app.wave);
  check('the waveform shown is the one step 0 uses', w === 2, w);
  const box = await page.locator('#wave-canvas').boundingBox();
  const before = await song((s, k) => s.getWave(k), w);
  await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.9, { steps: 8 });
  await page.mouse.up();
  const after = await song((s, k) => s.getWave(k), w);
  const changed = after.filter((v, k) => v !== before[k]).length;
  check('drawing changes the waveform along the stroke, with no gaps', changed >= 9 && after[3] > 50 && after[12] < -50, `${changed} changed`);
  await page.click('#btn-undo');
  check('one undo takes the whole stroke back', (await song((s, k) => s.getWave(k).join(), w)) === before.join());
  await page.selectOption('#wave-num', '20');
  await page.selectOption('#wave-preset', { label: 'SQUARE' });
  check('a shape loads into the chosen waveform', (await song((s) => s.getWave(20).join())) === (await song((s) => s.getWave(3).join())));
  await page.fill('#steps input[data-step="0"][data-key="3"]', '20');
  await page.press('#steps input[data-step="0"][data-key="3"]', 'Enter');
  check('the WAV row picks waveform 20 for step 0', ((await song((s) => s.stepByte(18, 0, 3))) & 31) === 20);
  await page.selectOption('#ins-next', '3');
  check('then-play chains SCC instruments in the SCC bank', (await page.textContent('#ins-chain')).startsWith('2 → 3'));
  await page.selectOption('#ins-next', '0');
  await page.click('#ins-bank [data-bank="0"]');
  check('the PSG tab goes back to PSG instrument 2', (await ev(() => window.msxtrack.app.ins)) === 2 && await page.isVisible('#ins-shape'));

  // ---- rack, piano roll, mixer ----
  await page.click('#tab-rack');
  await page.click('#ins-bank [data-bank="16"]');
  await page.locator('#ins-list button[data-i="21"]').click();
  const n0 = await ev(() => window.msxtrack.app.rack.length);
  await page.click('#rk-add');
  const line = await ev(() => window.msxtrack.app.rack.at(-1));
  check('+ Add channel puts an SCC instrument on an SCC voice', (await ev(() => window.msxtrack.app.rack.length)) === n0 + 1 && line.voice >= 3 && line.ins === 21, JSON.stringify(line));
  const opts = await page.$$eval('.rk-row:last-child .rk-voice option', (e) => e.map((x) => x.textContent).join(''));
  check('an SCC line can move to the SCC voices only', opts === 'DEFGH', opts);
  await page.click('.rk-row:last-child .st[data-r="4"]');
  check('a step on the SCC line writes an SCC note', (await song((s, a) => s.getCell(a[0], 4, a[1]).ins, [P, line.voice])) === 21);
  await page.click('#tab-roll');
  check('the piano roll offers voices A-H', (await page.$$('.pr-bar [data-voice]')).length === 8);
  await page.click('.pr-bar [data-voice="6"]');
  check('choosing voice G in the piano roll', (await ev(() => window.msxtrack.app.rollVoice)) === 6 && (await status()).includes('SCC'));
  await page.click('#v-mixer');
  check('the mixer has 8 voices and a master', (await page.$$('#mx-strips .mx-strip[data-v]')).length === 8 && (await page.$$('#mx-strips .mx-strip.master')).length === 1);
  await page.click('#mx-strips .mx-strip[data-v="5"] .mx-solo');
  check('solo on voice F mutes the 7 others', (await ev(() => window.msxtrack.app.mute.slice(0, 8).filter(Boolean).length)) === 7 && !(await ev(() => window.msxtrack.app.mute[5])));
  await page.click('#mx-strips .mx-strip[data-v="5"] .mx-solo');
  check('solo again unmutes all', (await ev(() => window.msxtrack.app.mute.some(Boolean))) === false);
  await page.click('#v-mixer');

  // ---- the sound ----
  const snd = await ev(async () => {
    const { Synth } = await import('./js/synth.js');
    const s = window.msxtrack.app.song;
    const run = (data, muteScc) => {
      const sy = new Synth(44100, data.slice());
      sy.engine.playStart(1, 0, 0);
      if (muteScc) sy.engine.scc.forEach((c) => { c.mute = 1; });
      const out = new Float32Array(44100 * 2);
      sy.process(out, out.length);
      return out;
    };
    const a = run(s.data, false), b = run(s.data, true);
    let diff = 0, fin = true;
    for (let i = 0; i < a.length; i++) { diff = Math.max(diff, Math.abs(a[i] - b[i])); if (!Number.isFinite(a[i])) fin = false; }
    return { diff, fin };
  });
  check('the SCC voices are heard in the web player', snd.fin && snd.diff > 0.05, JSON.stringify(snd));
  const ex = await ev(async () => {
    const [{ makeVgm }, r, m] = await Promise.all([import('./js/vgm.js'), import('./js/rom.js'), import('./js/mtk.js')]);
    const s = window.msxtrack.app.song;
    const vgm = makeVgm(s.data, { hz: 60 }).vgm;
    const rom = r.makeRom(await r.loadTemplate(), s);
    const back = m.Song.fromMTK(s.toMTK());
    return { clock: new DataView(vgm.buffer).getUint32(0x9c, true), rom: rom.size, same: back.data.every((x, i) => x === s.data[i]) };
  });
  check('VGM export carries the SCC (K051649)', ex.clock === 1789772, ex.clock);
  check('the SCC song makes a .ROM', ex.rom === 0x4000 || ex.rom === 0x8000, ex.rom);
  check('.MTK save and load keep the SCC voices, instruments and waveforms', ex.same);
  await page.reload();
  await page.waitForFunction(() => window.msxtrack);
  check('after a reload the SCC voices are still on', (await ev(() => window.msxtrack.app.scc)) && await page.isChecked('#song-scc'));

  // ---- switch off ----
  await ev(() => {
    const a = window.msxtrack.app, s = a.song;
    for (let p = 0; p < 256; p++) for (let r = 0; r < 64; r++) for (let v = 3; v < 8; v++) s.setCell(p, r, v, { note: 0, ins: 0, vol: null, fx: null, param: 0 });
  });
  await page.uncheck('#song-scc');
  check('with D-H empty the SCC switches off: 3 voices again', !(await ev(() => window.msxtrack.app.scc)) && await page.isHidden('#ins-bank'));
  check('the selected instrument is a PSG one again', (await ev(() => window.msxtrack.app.ins)) < 16);
  await page.click('#tab-tracker');
  check('the tracker is back to A-C', (await page.$$('#chan-head .ch')).length === 3);

  check('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`RESULT fails=${fails}`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
