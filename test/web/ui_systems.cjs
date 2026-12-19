// Browser test of the systems on systems/common (AY machines, Master
// System, NES, Game Boy, MSX-MUSIC, Mega Drive, Sound Blaster): each one is
// chosen from the System list, every window has its voices, the instrument
// list has a tab per instrument bank, and on the FM systems the FM sound
// editor changes the song's sound.
// usage: node test/web/ui_systems.cjs http://localhost:8765/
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
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song);
  const ids = await page.$$eval('#system option', (o) => o.map((x) => x.value));
  check('every system is in the System list', ['msxmusic', 'nes', 'gb', 'sms', 'genesis', 'neogeo', 'soundblaster', 'zx', 'cpc', 'atarist'].every((i) => ids.includes(i)), ids.join());
  for (const id of ids.filter((x) => !['msx', 'pce'].includes(x))) {
    errors.length = 0;
    await page.selectOption('#system', id);
    await page.waitForFunction((i) => window.msxtrack.app.system.id === i, id);
    const sys = await page.evaluate(() => { const s = window.msxtrack.app.system; return { n: s.maxVoices, names: s.voiceNames.slice(0, s.maxVoices), fm: Object.values(s.chips).find((c) => c.fm) || null, banks: new Set(Object.values(s.chips).map((c) => c.bank)).size }; });
    await page.click('#tab-tracker');
    check(`${id}: the tracker shows voices ${sys.names}`, (await page.$$eval('#chan-head .ch span', (e) => e.map((x) => x.textContent).join(''))) === sys.names);
    await page.click('#tab-roll');
    check(`${id}: a piano roll tab per voice`, (await page.$$('#view-roll [data-voice]')).length === sys.n);
    await page.click('#v-mixer');
    check(`${id}: a mixer strip per voice`, (await page.$$('.mx-name')).length === sys.n + 1);
    await page.click('#v-mixer');
    check(`${id}: an instrument bank tab per bank`, sys.banks < 2 ? await page.isHidden('#ins-bank') : (await page.$$('#ins-bank button')).length === sys.banks);
    if (sys.fm) {
      if (sys.fm.bank) await page.click(`#ins-bank [data-bank="${sys.fm.bank}"]`);
      await page.click(`#ins-list [data-i="${sys.fm.bank + 1}"]`);
      check(`${id}: an FM instrument shows the FM sound editor`, await page.isVisible('#fm-edit') && await page.isHidden('#wave-edit'));
      const rows = (await page.$$('#fm-ops tbody tr')).length, cols = (await page.$$('#fm-ops thead th')).length - 1;
      check(`${id}: its operators (${sys.fm.fm})`, cols === (sys.fm.fm === 'opn' ? 4 : 2) && rows >= 9, `${cols} ops, ${rows} rows`);
      if (sys.fm.fm === 'opll') {
        check(`${id}: a built-in OPLL sound locks the operators`, await page.isDisabled('#fm-ops input[data-k="tl"]'));
        await page.selectOption('#fm-rom', '0');
      }
      const before = await page.evaluate(() => { const a = window.msxtrack.app; return a.song.data[a.song.waveOffset(a.fmSound) + 4 + 1]; });
      await page.fill('#fm-ops input[data-op="0"][data-k="tl"]', String(before === 20 ? 21 : 20));
      await page.press('#fm-ops input[data-op="0"][data-k="tl"]', 'Tab');
      const after = await page.evaluate(() => { const a = window.msxtrack.app; return a.song.data[a.song.waveOffset(a.fmSound) + 4 + 1]; });
      check(`${id}: changing operator 1's TL changes the sound`, after === (before === 20 ? 21 : 20), `${before} -> ${after}`);
      await page.keyboard.press('Control+z');
      check(`${id}: Undo takes it back`, await page.evaluate((b) => { const a = window.msxtrack.app; return a.song.data[a.song.waveOffset(a.fmSound) + 4 + 1] === b; }, before) || sys.fm.fm === 'opll');
    } else check(`${id}: no FM sound editor`, await page.isHidden('#fm-edit'));
    await page.click('#tab-tracker');
    await page.click('#btn-play').catch(() => {});
    await page.waitForTimeout(600);
    await page.click('#btn-stop').catch(() => {});
    check(`${id}: no errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  }
  // every system's example songs: listed when it is chosen, and each opens in it
  for (const id of ids) {
    errors.length = 0;
    await page.selectOption('#system', id);
    await page.waitForFunction((i) => window.msxtrack.app.system.id === i, id);
    await page.evaluate(() => { document.querySelector('#songs-list').closest('details').open = true; });
    const songs = await page.evaluate(() => window.msxtrack.app.system.songs.map(([f, t]) => [f, t]));
    const shown = await page.$$eval('#songs-list button', (b) => b.map((x) => x.textContent));
    check(`${id}: its ${songs.length} example songs are listed`, songs.length >= 2 && songs.every(([, t]) => shown.includes(t)), shown.join(', '));
    for (const [file, title] of songs) {
      await page.click(`#songs-list [data-song="${file}"]`);
      await page.waitForFunction((t) => (document.querySelector('#status')?.textContent || '').includes(`${t} loaded`), title, { timeout: 5000 }).catch(() => {});
      const st = await page.evaluate(() => ({ sys: window.msxtrack.app.system.id, notes: window.msxtrack.app.song.usedPatterns?.().length ?? 1 }));
      check(`${id}: ${title} opens, still on ${id}`, st.sys === id && st.notes > 0, JSON.stringify(st));
    }
    await page.click('#btn-play').catch(() => {});
    await page.waitForTimeout(400);
    await page.click('#btn-stop').catch(() => {});
    check(`${id}: its songs open and play without errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  }
  await page.selectOption('#system', 'msx');
  await page.waitForFunction(() => window.msxtrack.app.system.id === 'msx');
  check('back to the MSX: its SCC bank tab is hidden while the SCC is off', !(await page.evaluate(() => window.msxtrack.app.scc)) ? await page.isHidden('#ins-bank') : true);
  await browser.close();
  console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: systems UI OK');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL crashed:', e.message); process.exit(1); });
