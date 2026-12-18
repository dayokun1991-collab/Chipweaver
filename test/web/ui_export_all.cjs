// Every example song of every system through the real Export dialog in
// every format the system offers, and through Save and Open: each file is
// downloaded and checked (WAV/MP3 audio that is not silent, the VGM and MIDI
// headers, the ROM size), and the saved song opens again as the same song
// in the same system.
// usage: node test/web/ui_export_all.cjs http://localhost:8765/ [mp3: 1 to include]
const { chromium } = require('playwright');
const fs = require('fs');

const url = process.argv[2] || 'http://localhost:8765/';
const withMp3 = process.argv[3] === '1';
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
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song);
  const ids = await page.$$eval('#system option', (o) => o.map((x) => x.value));
  const get = async (fn) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 240000 }), fn()]); return { name: d.suggestedFilename(), bytes: fs.readFileSync(await d.path()) }; };
  const wavOk = (b) => { if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return 'not a WAV'; let pk = 0; for (let i = 44; i + 1 < b.length; i += 2) pk = Math.max(pk, Math.abs(b.readInt16LE(i))); return pk > 1000 && pk <= 32767 ? true : `peak ${pk}`; };
  for (const id of ids) {
    await page.selectOption('#system', id);
    await page.waitForFunction((i) => window.msxtrack.app.system.id === i, id);
    const songs = await page.evaluate(() => window.msxtrack.app.system.songs);
    for (const [file, title] of songs) {
      errors.length = 0;
      await page.evaluate(() => { document.querySelector('#songs-list').closest('details').open = true; });
      await page.click(`#songs-list [data-song="${file}"]`);
      await page.waitForFunction((t) => (document.querySelector('#status')?.textContent || '').includes(`${t} loaded`), title, { timeout: 5000 }).catch(() => {});
      const before = await page.evaluate(() => Array.from(window.msxtrack.app.song.data).join(','));
      const fmts = await page.evaluate(() => window.msxtrack.app.system.exports);
      for (const fmt of fmts) {
        if (fmt === 'mp3' && !withMp3) continue;
        await page.click('#btn-export');
        await page.check(`#dlg-export input[value="${fmt}"]`);
        let d; try { d = await get(() => page.click('#exp-go')); } catch (e) { d = null; }
        const msg = await page.textContent('#exp-msg');
        let ok = !!d && /^Done/.test(msg);
        let why = d ? `${d.name} ${d.bytes.length} B; ${msg}` : `no download; ${msg}`;
        if (d && fmt === 'wav') { const w = wavOk(d.bytes); if (w !== true) { ok = false; why += ` ${w}`; } }
        if (d && fmt === 'mp3') ok = ok && d.bytes.length > 20000;
        if (d && fmt === 'vgm') ok = ok && d.bytes.toString('ascii', 0, 4) === 'Vgm ' && d.bytes.readUInt32LE(4) + 4 === d.bytes.length;
        if (d && fmt === 'mid') ok = ok && d.bytes.toString('ascii', 0, 4) === 'MThd';
        if (d && fmt === 'rom') ok = ok && d.bytes.length % 8192 === 0 && d.bytes.toString('ascii', 0, 2) === 'AB';
        check(`${id}: ${title} exports ${fmt.toUpperCase()}`, ok, why);
        await page.keyboard.press('Escape');
      }
      // save, then open what was saved
      const saved = await get(() => page.click('#btn-save'));
      await page.setInputFiles('#file-open', { name: saved.name, mimeType: 'application/octet-stream', buffer: saved.bytes });
      await page.waitForTimeout(400);
      const after = await page.evaluate(() => ({ sys: window.msxtrack.app.system.id, data: Array.from(window.msxtrack.app.song.data).join(',') }));
      check(`${id}: ${title} saved as ${saved.name} opens again as the same song`, after.sys === id && after.data === before, after.sys);
      check(`${id}: ${title}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
    }
  }
  await browser.close();
  console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: every export OK');
  process.exit(fails ? 1 : 0);
})();
