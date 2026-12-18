// Randomised "monkey" run on every system: each one opens its first example
// song, then random actions in every window (tracker keys, channel rack,
// piano roll, playlist, instrument and wave/FM editors, mixer, undo/redo,
// playback) while invariants are checked: the song stays in range, saving
// and opening it again gives the same song, the page has no errors, its
// player renders valid audio, and undoing everything gives the song back.
// usage: node test/web/ui_monkey_systems.cjs http://localhost:8765/ [seed] [actions]
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://localhost:8765/';
const seed0 = +(process.argv[3] || 777);
const N = +(process.argv[4] || 150);
const which = +(process.argv[5] || 0);   // which example song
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
  await page.evaluate(async () => { window.T = { core: await import('./js/core.js'), audio: await import('./js/systems/audio.js') }; });
  const ev = (f, a) => page.evaluate(f, a);
  const data = () => ev(() => Array.from(window.msxtrack.app.song.data).join(','));
  const ids = await page.$$eval('#system option', (o) => o.map((x) => x.value));
  let rnd;
  const R = (n) => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd % n; };
  const keys = ['q', 'w', 'e', 'r', 't', 'y', 'u', 'z', 's', 'x', '1', '5', 'a', 'Delete', 'Insert', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageDown', 'Tab', '[', ']', '.', '`', 'Enter', '0', 'F', '8', 'c'];
  const vis = async (sel) => { const l = page.locator(sel); const n = await l.count(); const out = []; for (let i = 0; i < n; i++) if (await l.nth(i).isVisible()) out.push(l.nth(i)); return out; };
  const actions = [
    async () => { await page.click(`#tab-${['rack', 'roll', 'tracker'][R(3)]}`); },
    async () => { await page.click('#v-playlist'); },
    async () => { await page.click('#v-mixer'); },
    async () => { const s = await vis('.rk-row .st'); if (s.length) await s[R(s.length)].click({ force: true }); },
    async () => { const g = await page.locator('#pr-grid').boundingBox(); if (g && g.width > 0) { const x = g.x + 4 + R(Math.min(g.width - 8, 1400)), y = g.y + 4 + R(600); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + R(80) - 20, y + R(40) - 20, { steps: 3 }); await page.mouse.up(); } },
    async () => { const g = await page.locator('#pr-grid').boundingBox(); if (g && g.width > 0) await page.mouse.click(g.x + 4 + R(Math.min(g.width - 8, 1400)), g.y + 4 + R(600), { button: 'right' }); },
    async () => { const t = await vis('#view-roll [data-voice]'); if (t.length) await t[R(t.length)].click(); },
    async () => { if (await page.locator('#grid').isVisible()) { await page.click('#grid'); for (let i = 0; i < 8; i++) await page.keyboard.press(keys[R(keys.length)]); } },
    async () => { const c = await vis('#grid .cell .f'); if (c.length) await c[R(c.length)].click(); },
    async () => { const bl = await vis('.pl-block'); if (bl.length) { const bb = await bl[R(bl.length)].boundingBox(); if (bb) { await page.mouse.move(bb.x + 8, bb.y + 8); await page.mouse.down(); await page.mouse.move(bb.x + 8 + R(300) - 150, bb.y + 8, { steps: 5 }); await page.mouse.up(); } } },
    async () => { const e = page.locator('.pl-empty').first(); if (await e.count()) await e.click({ force: true }); },
    async () => { const b = await vis('#ins-bank button'); if (b.length) await b[R(b.length)].click(); },
    async () => { const b = await vis('#ins-list button[data-i]'); if (b.length) await b[R(b.length)].click(); },
    async () => { await page.click(['#pat-prev', '#pat-next', '#pat-new', '#pat-clone'][R(4)]); },
    async () => { await page.click(R(2) ? '#btn-undo' : '#btn-redo'); },
    async () => { await page.click(R(3) ? '#btn-play' : '#btn-stop'); },
    async () => { await page.fill('#song-rows', String(1 + R(64))); await page.press('#song-rows', 'Enter'); },
    async () => { await page.fill('#song-speed', String(1 + R(12))); await page.press('#song-speed', 'Enter'); },
    async () => { const s = await vis('#steps input, #steps button, #steps .bar, #steps select'); if (s.length) { const el = s[R(s.length)]; const tag = await el.evaluate((e) => e.tagName + ':' + (e.type || '')); if (tag.startsWith('SELECT')) { const o = await el.evaluate((e) => [...e.options].map((x) => x.value)); await el.selectOption(o[R(o.length)]); } else if (tag === 'INPUT:number' || tag === 'INPUT:text') { await el.fill(String(R(40) - 8)); await el.press('Enter'); } else await el.click({ force: true }); } },
    // the FM sound editor / the wave editor / any instrument header field
    async () => { const s = await vis('#fm-edit input, #fm-edit select, .ins-head input, .ins-head select, #ins-props input, #ins-props select'); if (s.length) { const el = s[R(s.length)]; const t = await el.evaluate((e) => e.tagName + ':' + (e.type || '')); if (t.startsWith('SELECT')) { const o = await el.evaluate((e) => [...e.options].map((x) => x.value)); await el.selectOption(o[R(o.length)]); } else if (t === 'INPUT:checkbox') await el.click(); else { await el.fill(String(R(300) - 20)); await el.press('Enter'); } } },
    async () => { const w = await vis('#wave-edit canvas, #wave-canvas'); if (w.length) { const bb = await w[0].boundingBox(); await page.mouse.move(bb.x + R(bb.width), bb.y + R(bb.height)); await page.mouse.down(); await page.mouse.move(bb.x + R(bb.width), bb.y + R(bb.height), { steps: 6 }); await page.mouse.up(); } },
    async () => { const b = await vis('#wave-edit button, #wave-edit select'); if (b.length) { const el = b[R(b.length)]; if ((await el.evaluate((e) => e.tagName)) === 'SELECT') { const o = await el.evaluate((e) => [...e.options].map((x) => x.value)); await el.selectOption(o[R(o.length)]); } else await el.click(); } },
    async () => { const m = await vis('.mx-mute, .mx-solo'); if (m.length) await m[R(m.length)].click(); },
    async () => { const m = await vis('.mx-pan, .mx-vol'); if (m.length) { const bb = await m[R(m.length)].boundingBox(); await page.mouse.click(bb.x + R(Math.max(1, bb.width)), bb.y + bb.height / 2); } },
  ];
  const invariants = (label) => ev((label) => {
    const { app } = window.msxtrack, sys = app.system, s = app.song, bad = [];
    if (s.length < 1 || s.length > 256) bad.push('length ' + s.length);
    if (s.loop >= s.length) bad.push('loop ' + s.loop);
    if (s.patlen < 1 || s.patlen > 64) bad.push('patlen ' + s.patlen);
    if (app.ord < 0 || app.ord >= s.length) bad.push('ord ' + app.ord);
    if (app.row < 0 || app.row >= s.patlen) bad.push('row ' + app.row);
    if (app.pat < 0 || app.pat > 63) bad.push('pat ' + app.pat);
    for (let p = 0; p < 64; p++) for (let r = 0; r < 64; r++) for (let v = 0; v < sys.maxVoices; v++) { const n = s.getCell(p, r, v).note; if (n > 97) { bad.push(`note ${p}:${r}:${v}=${n}`); break; } }
    try {
      const f1 = sys.songToFile(s, app), back = sys.songFromFile(f1), f2 = sys.songToFile(back, app);
      if (f1.length !== f2.length || f1.some((x, i) => x !== f2[i])) bad.push('save/open/save differs');
      const used = new Set(); for (let i = 0; i < s.length; i++) used.add(s.order(i));
      outer: for (const p of used) for (let r = 0; r < s.patlen; r++) for (let v = 0; v < sys.maxVoices; v++) {
        const a = s.getCell(p, r, v), b = back.getCell(p, r, v);
        for (const k of Object.keys(a)) if (a[k] !== b[k]) { bad.push(`cell ${p}:${r}:${v}.${k} ${a[k]}->${b[k]}`); break outer; }
      }
      if (back.length !== s.length || back.loop !== s.loop || back.patlen !== s.patlen) bad.push('header changed by save');
    } catch (e) { bad.push('save threw: ' + e.message); }
    return bad.length ? `${label}: ${bad.slice(0, 4).join('; ')}` : '';
  }, label);

  for (const id of ids) {
    errors.length = 0;
    rnd = seed0 + ids.indexOf(id) * 97;
    await page.selectOption('#system', id);
    await page.waitForFunction((i) => window.msxtrack.app.system.id === i, id);
    const [file, title] = await ev((k) => window.msxtrack.app.system.songs[k], which);
    await ev(() => { document.querySelector('#songs-list').closest('details').open = true; });
    await page.click(`#songs-list [data-song="${file}"]`);
    await page.waitForFunction((t) => (document.querySelector('#status')?.textContent || '').includes(`${t} loaded`), title, { timeout: 5000 }).catch(() => {});
    await ev(() => { window.msxtrack.app.undo.length = 0; window.msxtrack.app.redo.length = 0; });
    const origin = await data();
    let broke = await invariants(`${id} as opened`);
    for (let i = 0; i < N && !broke; i++) {
      const a = R(actions.length);
      try { await actions[a](); } catch (e) { /* an element went away mid-action: fine */ }
      if (i % 15 === 14) {
        broke = await invariants(`after action ${i + 1} (#${a})`);
        if (!broke && errors.length) broke = `page error after action ${i + 1} (#${a}): ${errors[0]}`;
      }
    }
    await page.click('#btn-stop').catch(() => {});
    check(`${id}: ${N} random actions on ${title} keep the song valid, with no page errors`, !broke, broke);
    const audio = await ev(() => {
      const { app } = window.msxtrack, sys = app.system;
      const p = window.T.audio.createPlayer(sys.id, 32000, app.song.data.slice(), sys.rates[0].hz);
      p.playSong(0, 0);
      const L = new Float32Array(128), Rr = new Float32Array(128); let ok = true;
      for (let i = 0; i < 32000 * 8 / 128 && ok === true; i++) { L.fill(0); Rr.fill(0); p.process(L, 128, Rr); for (let j = 0; j < 128; j++) if (!Number.isFinite(L[j]) || !Number.isFinite(Rr[j]) || Math.abs(L[j]) > 4 || Math.abs(Rr[j]) > 4) { ok = `bad sample ${L[j]} ${Rr[j]} at block ${i}`; break; } }
      return ok;   // (some players add into the buffer: cleared for each block; before the limiter, loud chords can pass 1)
    });
    check(`${id}: the edited song renders to valid audio`, audio === true, audio);
    await ev(() => { const c = window.T.core; let k = 0; while (window.msxtrack.app.undo.length && k++ < 5000) c.undoRedo(false); });
    const after = await data();
    let at = -1; if (after !== origin) { const a = after.split(','), o = origin.split(','); for (let i = 0; i < Math.max(a.length, o.length); i++) if (a[i] !== o[i]) { at = i; break; } }
    check(`${id}: undoing everything gives ${title} back`, after === origin, at >= 0 ? `first difference at byte ${at}` : '');
  }
  check('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(fails ? `RESULT: ${fails} failed` : 'RESULT: monkey on every system OK');
  process.exit(fails ? 1 : 0);
})();
