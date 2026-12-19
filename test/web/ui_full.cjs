// Combination test of Chipweaver: every window edits the same song, so
// this checks edits across windows, playback during edits, undo/redo across
// windows, limits, keyboard contexts, reload, every export option, and ends
// with a randomised "monkey" run that checks invariants as it goes.
// usage: node test/web/ui_full.cjs http://localhost:8765/ [seed]
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://localhost:8765/';
const seed = +(process.argv[3] || 12345);
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); if (!ok) fails++; };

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
  // the app's own modules (same instances as the page uses)
  await page.evaluate(async () => {
    window.T = { core: await import('./js/core.js'), mtk: await import('./js/mtk.js'), exp: await import('./js/export.js') };
  });
  const ev = (f, a) => page.evaluate(f, a);
  const cell = (p, r, v) => ev(([p, r, v]) => window.msxtrack.app.song.getCell(p, r, v), [p, r, v]);
  const data = () => ev(() => Array.from(window.msxtrack.app.song.data).join(','));
  const app = (k) => ev((k) => window.msxtrack.app[k], k);
  const set = (o) => ev((o) => { Object.assign(window.msxtrack.app, o); window.T.core.renderAll(); }, o);
  const showPlaylist = () => ev(() => { if (document.getElementById('w-playlist').hidden) document.getElementById('v-playlist').click(); });
  const typeAt = async (row, ch) => { await page.click(`#grid .prow[data-row="${row}"] .cell[data-ch="${ch}"] .f[data-col="0"]`); };
  const view = async (v) => { await page.click(`#tab-${v}`); await page.waitForTimeout(50); };

  // ===== Song: playlist positions keep the loop on its pattern =====
  const loopT = await ev(() => {
    const { Song } = window.T.mtk;
    const s = new Song();
    s.length = 0;
    const r = [];
    s.insertOrder(0, 1); s.insertOrder(1, 2); s.insertOrder(2, 3); s.loop = 1;      // 1 [2] 3
    s.insertOrder(0, 9); r.push(s.loop === 2 && s.order(s.loop) === 2);              // 9 1 [2] 3
    s.insertOrder(4, 8); r.push(s.loop === 2);                                       // appended: no change
    s.deleteOrder(0); r.push(s.loop === 1 && s.order(s.loop) === 2);
    s.deleteOrder(3); r.push(s.loop === 1);
    s.deleteOrder(1); r.push(s.loop < s.length);                                     // the loop block itself
    return r;
  });
  check('Song: inserting/removing positions keeps the loop on its pattern', loopT.every(Boolean), loopT.join(','));

  // ===== cross-window: an edit in one window shows in all the others =====
  await page.click('#pat-new');
  const pat = await app('pat');
  await set({ ins: 2 });
  await view('tracker');
  await typeAt(0, 0);
  await page.keyboard.press('q');                 // C-5 on voice A, row 0
  let c = await cell(pat, 0, 0);
  check('tracker writes a note', c.note === 49, JSON.stringify(c));
  await view('rack');
  const lit = await page.locator('.rk-row .st.on[data-r="0"]').count();
  check('... the channel rack shows it as a lit step', lit >= 1, `lit ${lit}`);
  check('... the pattern list marks the pattern as not empty', !(await page.getAttribute(`#pat-list [data-p="${pat}"]`, 'title')).includes('empty'));
  await view('roll');
  await page.click('.voices [data-voice="0"]');

  // ===== piano roll: a note ending on a volume-only cell keeps the volume =====
  await ev((p) => window.T.core.edit(() => window.msxtrack.app.song.setCell(p, 8, 1, { note: 0, ins: 0, vol: 5, fx: null, param: 0 })), pat);
  await page.click('.voices [data-voice="1"]');
  await ev(() => { document.getElementById('pr-scroll').scrollTop = (96 - 60) * 12; });
  let grid = await page.locator('#pr-grid').boundingBox();
  const at = (row, note) => ({ x: grid.x + row * 22 + 6, y: grid.y + (96 - note) * 12 + 6 });
  let p0 = at(4, 55), p1 = at(7, 55);
  await page.mouse.move(p0.x, p0.y); await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 4 }); await page.mouse.up();
  c = await cell(pat, 8, 1);
  check('piano roll: a note-off on a volume cell keeps its volume', c.note === 97 && c.vol === 5, JSON.stringify(c));

  // ===== piano roll: a moved note keeps its (inherited) instrument =====
  await ev((p) => window.T.core.edit(() => {
    const s = window.msxtrack.app.song;
    s.setCell(p, 20, 1, { note: 50, ins: 7, vol: null, fx: null, param: 0 });
    s.setCell(p, 22, 1, { note: 97, ins: 0, vol: null, fx: null, param: 0 });
    s.setCell(p, 24, 1, { note: 52, ins: 0, vol: null, fx: null, param: 0 });   // inherits 7
    s.setCell(p, 26, 1, { note: 97, ins: 0, vol: null, fx: null, param: 0 });
  }), pat);
  await set({ ins: 3 });
  await ev(() => { document.getElementById('pr-scroll').scrollTop = (96 - 60) * 12; });
  grid = await page.locator('#pr-grid').boundingBox();
  p0 = at(24, 52); p1 = at(30, 52);
  await page.mouse.move(p0.x, p0.y); await page.mouse.down();
  await page.mouse.move(p1.x, p1.y, { steps: 6 }); await page.mouse.up();
  c = await cell(pat, 30, 1);
  check('piano roll: a moved note keeps the instrument it played with', c.note === 52 && c.ins === 7, JSON.stringify(c));

  // ===== piano roll: the selected note is still the right one after other edits =====
  await ev((p) => window.T.core.edit(() => window.msxtrack.app.song.setCell(p, 2, 1, { note: 40, ins: 2, vol: null, fx: null, param: 0 })), pat);
  await page.focus('#pr-grid');
  await page.keyboard.press('Delete');
  c = await cell(pat, 30, 1);
  const c2 = await cell(pat, 2, 1);
  check('piano roll: Delete removes the selected note after an edit elsewhere', c.note === 0 && c2.note === 40, `${c.note} / ${c2.note}`);
  await page.keyboard.press('Control+z');
  check('... and Ctrl+Z brings it back', (await cell(pat, 30, 1)).note === 52);

  // ===== velocity lane: a click without change adds no undo step =====
  const u0 = await ev(() => window.msxtrack.app.undo.length);
  const vel = await page.locator('#pr-vel').boundingBox();
  await page.mouse.click(vel.x + 50 * 22 + 6, vel.y + 2);   // row 50: no note there
  check('velocity lane: no change, no undo step', (await ev(() => window.msxtrack.app.undo.length)) === u0);

  // ===== rack: removing a line and retuning at the limits =====
  await view('rack');
  const r0 = await ev(() => window.msxtrack.app.rack.length);
  await page.locator('.rk-row').last().locator('.rk-del').click();
  check('rack: a line can be removed', (await ev(() => window.msxtrack.app.rack.length)) === r0 - 1);
  await page.click('#btn-undo');
  check('... and the removal can be undone', (await ev(() => window.msxtrack.app.rack.length)) === r0);
  // tune a line to the top note, then press "up" again: nothing to undo
  await ev(() => window.T.core.edit(() => { window.msxtrack.app.rack[0].note = 95; }));
  const row0 = page.locator('.rk-row').first();
  await row0.locator('.rk-up').click();
  const u1 = await ev(() => window.msxtrack.app.undo.length);
  await row0.locator('.rk-up').click();
  check('rack: retuning past the top note adds no undo step', (await ev(() => window.msxtrack.app.undo.length)) === u1
    && (await ev(() => window.msxtrack.app.rack[0].note)) === 96);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');

  // ===== playlist: removing a block before the selection keeps the selection =====
  await showPlaylist();
  await page.locator('.pl-block').nth(3).click();
  const selPat = await app('pat');
  const ord0 = await app('ord');
  await page.locator('.pl-block').nth(0).click({ button: 'right' });
  const ord1 = await app('ord');
  check('playlist: deleting an earlier block keeps the selected position', ord1 === ord0 - 1
    && (await ev((o) => window.msxtrack.app.song.order(o), ord1)) === selPat, `${ord0} -> ${ord1}`);
  await page.keyboard.press('Control+z');

  // ===== playback combined with edits =====
  await page.click('#mode-pat');
  await set({ pat: 0 });
  await page.click('#btn-play');
  await page.waitForTimeout(600);
  await page.click('#pat-next');
  await page.waitForTimeout(600);
  let st = await ev(() => ({ pat: window.msxtrack.app.pat, pp: window.msxtrack.app.playPat, p: window.msxtrack.app.playing }));
  check('PAT mode: choosing another pattern while playing loops the new one', st.p === 2 && st.pp === st.pat, JSON.stringify(st));
  for (const id of ['#pat-next', '#pat-next', '#pat-prev', '#pat-next']) await page.click(id);
  await page.waitForTimeout(500);
  st = await ev(() => ({ pat: window.msxtrack.app.pat, pp: window.msxtrack.app.playPat }));
  check('... also after hopping quickly between patterns', st.pp === st.pat, JSON.stringify(st));
  // edits while playing are heard at once and don't stop playback
  await view('tracker');
  await typeAt(0, 1);
  for (const k of ['q', 'w', 'e', 'r']) await page.keyboard.press(k);
  await page.waitForTimeout(300);
  check('typing notes while it plays keeps playing', (await app('playing')) === 2);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  await page.click('#mode-song');
  await page.waitForTimeout(300);
  await page.click('#btn-stop');
  await page.click('#mode-song');
  await page.click('#btn-play');
  await page.waitForTimeout(500);
  await page.click('#hz'); await page.selectOption('#hz', '50');
  await page.waitForTimeout(300);
  check('switching to 50 Hz while it plays keeps playing', (await app('playing')) === 1);
  await page.selectOption('#hz', '60');
  await page.fill('#bpm', '180'); await page.press('#bpm', 'Enter');
  await page.waitForTimeout(300);
  check('changing the tempo while it plays keeps playing', (await app('playing')) === 1);
  await page.click('#btn-stop');
  await page.keyboard.press('Control+z');
  await page.click('#mode-pat');

  // ===== keyboard contexts =====
  await page.click('#song-name');
  const dl = page.waitForEvent('download', { timeout: 3000 }).catch(() => null);
  await page.keyboard.press('Control+s');
  check('Ctrl+S in a text field saves the song (not the web page)', !!(await dl));
  await page.keyboard.type('X');
  check('typing in a text field doesn\'t enter notes', (await ev(() => document.getElementById('song-name').value)).endsWith('X'));
  await page.keyboard.press('Control+a'); await page.keyboard.type('DEMO TUNE'); await page.keyboard.press('Tab');
  await showPlaylist();
  for (const [k, v] of [['F6', 'rack'], ['F7', 'roll'], ['F8', 'tracker']]) {
    await page.keyboard.press(k);
    check(`${k} opens the ${v}`, !(await page.locator(`#view-${v}`).getAttribute('hidden') !== null));
  }
  await page.click('#grid');
  const oct = async () => +(await page.textContent('#oct'));
  for (let i = 0; i < 12; i++) await page.keyboard.press(']');
  const octHi = await oct();
  for (let i = 0; i < 12; i++) await page.keyboard.press('[');
  check('octave stops at its limits', octHi <= 8 && (await oct()) >= 0, `${octHi} / ${await oct()}`);
  for (let i = 0; i < 4; i++) await page.keyboard.press(']');

  // ===== limits =====
  const lim = await ev(() => {
    const { app } = window.msxtrack, { edit, renderAll } = window.T.core;
    const r = {};
    edit(() => { app.song.patlen = 1; }); renderAll();
    r.rows1 = app.song.patlen;
    edit(() => { app.song.patlen = 64; }); renderAll();
    r.rows64 = app.song.patlen;
    return r;
  });
  check('pattern length 1 and 64 render', lim.rows1 === 1 && lim.rows64 === 64);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  const uR = await ev(() => window.msxtrack.app.undo.length);
  const rows0 = await ev(() => window.msxtrack.app.song.patlen);
  await page.fill('#song-rows', '99'); await page.press('#song-rows', 'Enter');
  check('typing 99 steps keeps 64 and the field shows it', (await ev(() => window.msxtrack.app.song.patlen)) === 64
    && (await page.inputValue('#song-rows')) === '64');
  check('... with one undo step only if it changed', (await ev(() => window.msxtrack.app.undo.length)) - uR === (rows0 === 64 ? 0 : 1));
  await page.fill('#song-rows', '64'); await page.press('#song-rows', 'Enter');
  check('entering the same value again adds no undo step', (await ev(() => window.msxtrack.app.undo.length)) - uR === (rows0 === 64 ? 0 : 1));
  await page.click('#pat-sel');
  await page.keyboard.press('Escape');
  if (rows0 !== 64) await page.click('#btn-undo');
  // typing a name is one undo step
  const uN = await ev(() => window.msxtrack.app.undo.length);
  await page.fill('#ins-name', ''); await page.click('#ins-name'); await page.keyboard.type('ABC');
  await page.click('#btn-undo');
  check('typing an instrument name is one undo step', (await ev(() => window.msxtrack.app.undo.length)) === uN);
  const before = await data();
  await ev(() => {   // fill all 64 patterns
    const { app } = window.msxtrack;
    window.T.core.edit(() => { for (let p = 0; p < 64; p++) app.song.setCell(p, 63, 2, { note: 1, ins: 1, vol: null, fx: null, param: 0 }); });
  });
  const full = await data();
  const uL = await ev(() => window.msxtrack.app.undo.length);
  await page.click('#pat-new');
  check('+ with all 64 patterns used says so', (await page.textContent('#status')).includes('64'));
  await page.click('#pat-clone');
  check('copy with all 64 patterns used changes nothing', (await data()) === full);
  await showPlaylist();
  await ev(() => window.T.core.edit(() => { const s = window.msxtrack.app.song; while (s.length < 128) s.insertOrder(s.length, 0); }));
  await page.locator('.pl-empty').first().click();
  check('a full playlist (128) refuses another block', (await ev(() => window.msxtrack.app.song.length)) === 128);
  await page.locator('.pl-block').first().click();
  await page.mouse.move(0, 0);
  const extra = (await ev(() => window.msxtrack.app.undo.length)) - uL;
  check('refused actions add no undo steps (only the 128-fill)', extra === 1, `extra ${extra}`);
  await page.click('#btn-undo'); await page.click('#btn-undo');
  check('undo gets back to before the limits test', (await data()) === before);

  // ===== undo/redo across every window =====
  const start = await data();
  const u2 = await ev(() => window.msxtrack.app.undo.length);
  await view('rack');
  await page.locator('.rk-row').first().locator('.st[data-r="1"]').click();
  await view('roll');
  await ev(() => { document.getElementById('pr-scroll').scrollTop = (96 - 60) * 12; });
  grid = await page.locator('#pr-grid').boundingBox();
  p0 = at(10, 50); await page.mouse.click(p0.x, p0.y);
  await view('tracker');
  await typeAt(12, 0); await page.keyboard.press('t');
  await showPlaylist();
  const b = await page.locator('.pl-block').nth(1).boundingBox();
  await page.mouse.move(b.x + 10, b.y + 10); await page.mouse.down();
  await page.mouse.move(b.x + 200, b.y + 10, { steps: 8 }); await page.mouse.up();
  await page.locator('#ins-list button[data-i="3"]').click();
  await page.fill('#ins-speed', '5'); await page.press('#ins-speed', 'Enter');
  await page.fill('#song-speed', '4'); await page.press('#song-speed', 'Enter');
  const after = await data();
  const steps = (await ev(() => window.msxtrack.app.undo.length)) - u2;
  check('six edits in six windows give six undo steps', steps === 6, `got ${steps}`);
  for (let i = 0; i < steps; i++) await page.click('#btn-undo');
  check('undoing them all restores the song', (await data()) === start);
  for (let i = 0; i < steps; i++) await page.click('#btn-redo');
  check('redoing them all gives the edited song back', (await data()) === after);

  // ===== reload keeps the song and the windows =====
  await page.keyboard.press('F7');
  await page.waitForTimeout(600);
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song);
  await page.waitForTimeout(300);
  check('reload restores the song exactly', (await data()) === after);
  check('reload restores the open window', (await page.locator('#view-roll').getAttribute('hidden')) === null);
  await page.evaluate(async () => {
    window.T = { core: await import('./js/core.js'), mtk: await import('./js/mtk.js'), exp: await import('./js/export.js') };
  });

  // ===== every export option =====
  const ex = await ev(async () => {
    const { app } = window.msxtrack, { renderSong, toWav, toMp3 } = window.T.exp;
    const out = [];
    const one = app.song.data.slice(); one[2] = 1; one[3] = 0;   // the first position only: quicker
    for (const hz of [60, 50]) for (const loops of [1, 2]) for (const fade of [false, true]) for (const mix of [null, app.mixer]) {
      const r = await renderSong(one, { hz, loops, fade, mix });
      let finite = true, peak = 0;
      for (const ch of [r.left, r.right || r.left]) for (let i = 0; i < ch.length; i += 7) { const v = ch[i]; if (!Number.isFinite(v)) finite = false; peak = Math.max(peak, Math.abs(v)); }
      out.push({ hz, loops, fade, mix: !!mix, n: r.left.length, finite, peak, clip: peak > 1.0001 });
    }
    const short = await renderSong(app.song.data, { hz: 60, loops: 1, fade: false });
    const wav = toWav(short);
    const mp3s = [];
    for (const kbps of [128, 192, 320]) mp3s.push((await toMp3(short, { kbps })).size || (await toMp3(short, { kbps })).length);
    return { out, wav: wav.size || wav.byteLength, mp3s };
  });
  check('every hz/loops/fade/mixer export renders finite, unclipped, audible audio', ex.out.every((o) => o.finite && !o.clip && o.peak > 0.01), JSON.stringify(ex.out.filter((o) => !o.finite || o.clip || o.peak <= 0.01)));
  const n = (hz, loops) => ex.out.find((o) => o.hz === hz && o.loops === loops && !o.fade && !o.mix).n;
  check('two loops are longer than one; 50 Hz is longer than 60 Hz', n(60, 2) > n(60, 1) && n(50, 1) > n(60, 1), `${n(60, 1)} ${n(60, 2)} ${n(50, 1)}`);
  check('MP3 128 < 192 < 320 kbps in size', ex.mp3s[0] < ex.mp3s[1] && ex.mp3s[1] < ex.mp3s[2], ex.mp3s.join(' '));
  // the dialog itself, WAV and MP3, with a muted voice
  await page.click('#btn-stop');
  for (const fmt of ['wav', 'mp3']) {
    await page.click('#btn-export');
    await page.check(`input[name="fmt"][value="${fmt}"]`);
    await page.selectOption('#exp-loops', '1');
    const d = page.waitForEvent('download', { timeout: 60000 });
    await page.click('#exp-go');
    const f = await d;
    check(`export dialog makes a .${fmt}`, f.suggestedFilename().toLowerCase().endsWith(`.${fmt}`), f.suggestedFilename());
    await page.keyboard.press('Escape');
  }
  const mutedMix = await ev(async () => {
    const { app } = window.msxtrack, { renderSong } = window.T.exp;
    const mix = { gain: app.mixer.gain.map((g, v) => (v === 0 ? 0 : g)), pan: [-1, 1, 1] };
    const r = await renderSong(app.song.data, { hz: 60, loops: 1, fade: false, mix });
    let l = 0; for (let i = 0; i < r.left.length; i++) l = Math.max(l, Math.abs(r.left[i]));
    return l;
  });
  check('a silent voice panned hard left leaves the left channel silent', mutedMix < 1e-6, mutedMix);

  // ===== monkey: random actions in every window, invariants checked =====
  await ev(() => { window.msxtrack.app.undo.length = 0; window.msxtrack.app.redo.length = 0; });
  const origin = await data();
  let rnd = seed;
  const R = (n) => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd % n; };
  const keys = ['q', 'w', 'e', 'r', 't', 'y', 'u', 'z', 's', 'x', '1', '5', 'a', 'Delete', 'Insert', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageDown', 'Tab', '[', ']', '.', '`', 'Enter', '0', 'F'];
  const actions = [
    async () => { await page.click(`.ins-ui [data-ui="${R(3) ? 'knobs' : 'classic'}"]`); },
    async () => { const kn = page.locator('.knob'); const n = await kn.count(); if (n && await kn.first().isVisible()) { const bb = await kn.nth(R(n)).boundingBox(); await page.mouse.move(bb.x + 30, bb.y + 30); await page.mouse.down(); await page.mouse.move(bb.x + 30, bb.y + 30 - (R(200) - 100), { steps: 4 }); await page.mouse.up(); } },
    async () => { const ks = page.locator('#kn-lane .ks'); const n = await ks.count(); if (n && await ks.first().isVisible()) { await page.locator(`#kn-lanes [data-lane="${R(4)}"]`).click(); const a = await ks.nth(R(n)).boundingBox(); const z = await ks.nth(R(n)).boundingBox(); await page.mouse.move(a.x + 4, a.y + R(100)); await page.mouse.down(); await page.mouse.move(z.x + 4, z.y + R(100), { steps: 5 }); await page.mouse.up(); } },
    async () => { const l = page.locator('#kn-leds .led'); const n = await l.count(); if (n && await l.first().isVisible()) await l.nth(R(n)).click(); },
    async () => { await view(['rack', 'roll', 'tracker'][R(3)]); },
    async () => { await page.click('#v-playlist'); },
    async () => { const s = page.locator('.rk-row .st'); const n = await s.count(); if (n) await s.nth(R(n)).click({ force: true }); },
    async () => { const g = await page.locator('#pr-grid').boundingBox(); if (g && g.width > 0) { const x = g.x + 4 + R(Math.min(g.width - 8, 1400)), y = g.y + 4 + R(600); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + R(80) - 20, y + R(40) - 20, { steps: 3 }); await page.mouse.up(); } },
    async () => { const g = await page.locator('#pr-grid').boundingBox(); if (g && g.width > 0) await page.mouse.click(g.x + 4 + R(Math.min(g.width - 8, 1400)), g.y + 4 + R(600), { button: 'right' }); },
    async () => { if (await page.locator('#grid').isVisible()) { await page.click('#grid'); for (let i = 0; i < 6; i++) await page.keyboard.press(keys[R(keys.length)]); } },
    async () => { const bl = page.locator('.pl-block'); const n = await bl.count(); if (n) { const bb = await bl.nth(R(n)).boundingBox(); if (bb) { await page.mouse.move(bb.x + 8, bb.y + 8); await page.mouse.down(); await page.mouse.move(bb.x + 8 + R(300) - 150, bb.y + 8, { steps: 5 }); if (R(2)) await page.keyboard.down('Shift'); await page.mouse.up(); await page.keyboard.up('Shift'); } } },
    async () => { const bl = page.locator('.pl-block'); const n = await bl.count(); if (n > 1) await bl.nth(R(n)).click({ button: 'right', force: true }); },
    async () => { const e = page.locator('.pl-empty').first(); if (await e.count()) await e.click({ force: true }); },
    async () => { await page.locator(`#ins-list button[data-i="${1 + R(15)}"]`).click({ force: true }); },
    async () => { await page.click(['#pat-prev', '#pat-next', '#pat-new', '#pat-clone'][R(4)]); },
    async () => { await page.click(R(2) ? '#btn-undo' : '#btn-redo'); },
    async () => { await page.click('#btn-play'); },
    async () => { await page.click(R(2) ? '#mode-pat' : '#mode-song'); },
    async () => { await page.fill('#song-rows', String(1 + R(64))); await page.press('#song-rows', 'Enter'); },
    async () => { await page.fill('#song-speed', String(1 + R(12))); await page.press('#song-speed', 'Enter'); },
    async () => { const s = page.locator('#steps input, #steps button, #steps .bar'); const n = await s.count(); if (n) await s.nth(R(n)).click({ force: true }); },
    async () => { const s = page.locator('.rk-row .rk-name'); const n = await s.count(); if (n) await s.nth(R(n)).click(); },
    async () => { const ins = 1 + R(15); const rows = page.locator('.rk-row'); const n = await rows.count(); const from = await page.locator(`#ins-list button[data-i="${ins}"]`); await from.scrollIntoViewIfNeeded(); const fb = await from.boundingBox(); const tb = n ? await rows.nth(R(n)).boundingBox() : null; if (fb && tb && await page.locator('#view-rack').isVisible()) { await page.mouse.move(fb.x + 20, fb.y + 5); await page.mouse.down(); await page.mouse.move(tb.x + 50, tb.y + 10, { steps: 8 }); await page.mouse.up(); } },
  ];
  const invariants = async (label) => ev((label) => {
    const { app } = window.msxtrack, { Song } = window.T.mtk;
    const s = app.song, bad = [];
    if (s.length < 1 || s.length > 128) bad.push('length ' + s.length);
    if (s.loop >= s.length) bad.push('loop ' + s.loop);
    if (s.patlen < 1 || s.patlen > 64) bad.push('patlen ' + s.patlen);
    for (let i = 0; i < s.length; i++) if (s.order(i) > 63) bad.push('order ' + i);
    for (let p = 0; p < 64; p++) for (let r = 0; r < 64; r++) for (let v = 0; v < 3; v++) { const n = s.getCell(p, r, v).note; if (n > 97) bad.push(`note ${p}:${r}:${v}=${n}`); }
    if (app.pat < 0 || app.pat > 63) bad.push('pat ' + app.pat);
    if (app.ord < 0 || app.ord >= s.length) bad.push('ord ' + app.ord);
    if (app.row < 0 || app.row >= s.patlen) bad.push('row ' + app.row);
    const back = Song.fromMTK(s.toMTK());
    const n = s.usedPatterns();
    for (let i = 0; i < 1696 + n * 768; i++) if (back.data[i] !== s.data[i]) { bad.push('MTK round trip @' + i); break; }
    return bad.length ? `${label}: ${bad.slice(0, 4).join('; ')}` : '';
  }, label);
  let broke = '';
  const N = 400;
  for (let i = 0; i < N && !broke; i++) {
    const a = R(actions.length);
    try { await actions[a](); } catch (e) { /* an element went away mid-action: fine */ }
    if (i % 25 === 24) {
      broke = await invariants(`after action ${i + 1} (#${a})`);
      if (!broke && errors.length) broke = `page error after action ${i + 1} (#${a}): ${errors[0]}`;
    }
  }
  await page.click('#btn-stop');
  check(`monkey: ${N} random actions keep the song valid, with no page errors`, !broke, broke);
  const audible = await ev(async () => {
    const r = await window.T.exp.renderSong(window.msxtrack.app.song.data, { hz: 60, loops: 1, fade: false });
    for (let i = 0; i < r.left.length; i++) if (!Number.isFinite(r.left[i]) || Math.abs(r.left[i]) > 1.0001) return false;
    return true;
  });
  check('monkey: the song still renders to valid audio', audible);
  await ev(() => { const c = window.T.core; while (window.msxtrack.app.undo.length) c.undoRedo(false); });
  check('monkey: undoing everything gives the starting song back', (await data()) === origin);

  check('no errors in the page', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`RESULT fails=${fails}`);
  await browser.close();
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
