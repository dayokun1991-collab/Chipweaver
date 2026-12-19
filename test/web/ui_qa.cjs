// Browser checks for bugs found by making songs in Chipweaver: names
// from files are shown as text, sound files that cannot make a sample are
// refused, fields show what was kept, keyboard use, the piano roll keeps the
// second effect column.
// usage: node test/web/ui_qa.cjs http://localhost:8765/
const { chromium } = require('playwright');

const url = process.argv[2] || 'http://localhost:8765/';
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`); if (!ok) fails++; };

// a mono 16-bit WAV
function wav(samples, rate = 44100) {
  const n = samples.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}
// a MIDI file with one track named `name`
function midi(name) {
  const vlq = (n) => { const o = [n & 127]; while ((n >>= 7)) o.unshift((n & 127) | 128); return o; };
  const nm = Array.from(Buffer.from(name, 'latin1'));
  const d = [0, 0xff, 0x03, ...vlq(nm.length), ...nm, 0, 0x90, 60, 100, ...vlq(96), 0x80, 60, 0, 0, 0xff, 0x2f, 0];
  return Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, d.length, ...d]);
}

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
  const status = () => page.textContent('#status');

  // ---- a MIDI track name with HTML in it ----
  await page.setInputFiles('#file-open', { name: 'evil.mid', mimeType: 'audio/midi', buffer: midi('<img src=x onerror="window.__xss=1">Evil') });
  await page.waitForSelector('#dlg-midi[open]');
  await page.waitForTimeout(300);
  check('a MIDI track name is shown as text, its HTML does not run', !(await ev(() => window.__xss)) && (await page.textContent('#mi-groups')).includes('<img src=x'));
  check('no <img> was made from it', (await page.$$('#mi-groups img')).length === 0);
  await page.click('#mi-go');
  await page.waitForFunction(() => !document.querySelector('#dlg-midi[open]'));

  // ---- instrument and song names ----
  await page.click('#tab-tracker');
  await page.locator('#ins-list button[data-i="1"]').click();
  await page.fill('#ins-name', '<i>ital');
  await page.press('#ins-name', 'Enter');
  check('an instrument name with HTML stays text in the list', (await page.$$('#ins-list i')).length === 0 && (await page.textContent('#ins-list')).includes('<I>ITAL'));
  await page.fill('#song-name', 'Café Ñoño');
  await page.press('#song-name', 'Tab');
  await page.waitForTimeout(50);
  check('accented letters become plain ones, and the field shows what was kept', (await ev(() => window.msxtrack.app.song.name)) === 'CAFE NONO' && (await page.inputValue('#song-name')) === 'CAFE NONO', await page.inputValue('#song-name'));

  // ---- fields show the value that was kept ----
  await page.fill('#ins-eper', '99999');
  await page.press('#ins-eper', 'Enter');
  await page.waitForTimeout(50);
  check('Period 99999 is kept as 65535 and the field says so', (await page.inputValue('#ins-eper')) === '65535', await page.inputValue('#ins-eper'));
  await page.fill('#song-groove', '5 3');
  await page.press('#song-groove', 'Enter');
  const bpm0 = await page.inputValue('#bpm');
  await page.fill('#bpm', '180');
  await page.press('#bpm', 'Enter');
  await page.waitForTimeout(50);
  check('a tempo refused while a groove is set goes back in the field', (await page.inputValue('#bpm')) === bpm0, `${bpm0} -> ${await page.inputValue('#bpm')}`);
  await page.fill('#song-groove', '');
  await page.press('#song-groove', 'Enter');

  // ---- an instrument that plays itself next ----
  await page.selectOption('#ins-next', '1');
  check('"Then play" itself shows the chain', (await page.textContent('#ins-chain')).includes('1 → 1'), await page.textContent('#ins-chain'));
  await page.selectOption('#ins-next', '0');

  // ---- sound files for sample drums ----
  await page.selectOption('#ins-smp', '5');
  await page.setInputFiles('#smp-file', { name: 'tone.wav', mimeType: 'audio/wav', buffer: wav(Array.from({ length: 11025 }, (_, i) => Math.sin(i / 10) * 0.8)) });
  await page.waitForFunction(() => window.msxtrack.app.song.sampleLength(5) > 0);
  const L5 = await ev(() => window.msxtrack.app.song.sampleLength(5));
  check('a 0.25 s sound file is not reported as cut', !(await status()).includes('cut'), await status());
  check('the slot list shows its length', (await page.textContent('#ins-smp')).includes('5 · 0.25 s'));
  await page.setInputFiles('#smp-file', { name: 'one.wav', mimeType: 'audio/wav', buffer: wav([0.5]) });
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('one.wav'));
  check('a sound file too short for a sample is refused and the sample kept', (await status()).includes('too short') && (await ev(() => window.msxtrack.app.song.sampleLength(5))) === L5, await status());
  await page.setInputFiles('#smp-file', { name: 'quiet.wav', mimeType: 'audio/wav', buffer: wav(new Array(8000).fill(0)) });
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('quiet.wav'));
  check('a silent sound file is refused', (await status()).includes('silent') && (await ev(() => window.msxtrack.app.song.sampleLength(5))) === L5, await status());
  await page.setInputFiles('#smp-file', { name: 'tiny.wav', mimeType: 'audio/wav', buffer: wav(Array.from({ length: 50 }, (_, i) => Math.sin(i))) });
  await page.waitForFunction(() => window.msxtrack.app.song.sampleLength(5) !== 1917 && window.msxtrack.app.song.sampleLength(5) < 100);
  check('a very short sample shows its length in seconds, not 0.00 s', /5 · 0\.00[1-9] s/.test(await page.textContent('#ins-smp')), (await page.textContent('#ins-smp')).match(/5 · [^5]*/)?.[0]);
  await page.selectOption('#ins-smp', '0');

  // ---- keyboard ----
  await page.click('#grid .prow[data-row="0"] .cell[data-ch="2"] .f[data-col="0"]');
  await page.keyboard.press('Tab');
  check('Tab from the last voice leaves the tracker grid', (await ev(() => document.activeElement.id)) !== 'grid');
  await page.click('#grid .prow[data-row="4"] .cell[data-ch="0"] .f[data-col="0"]');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.msxtrack.app.playing);
  check('Enter in the tracker plays', true);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.msxtrack.app.playing);
  check('Enter again stops', true);
  await page.click('#tab-playlist').catch(() => {});
  const blocks = await page.$$('.pl-block[tabindex="0"]');
  check('playlist blocks can get the keyboard focus', blocks.length > 0);

  // ---- export dialog ----
  await page.click('#btn-export');
  await page.check('input[name=fmt][value=wav]');
  check('WAV export: no MP3 quality field', await page.isHidden('#exp-rate'));
  await page.check('input[name=fmt][value=mp3]');
  check('MP3 export: the quality field', await page.isVisible('#exp-rate'));
  await page.keyboard.press('Escape');

  // ---- the piano roll moves the second effect column with its note ----
  const P = await ev(() => window.msxtrack.app.pat);
  await ev((p) => {
    const s = window.msxtrack.app.song;
    for (let r = 0; r < s.patlen; r++) s.setCell(p, r, 0, { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 });
    s.setCell(p, 8, 0, { note: 49, ins: 1, vol: null, fx: 4, param: 0x46, fx2: 10, param2: 1 });
    s.setCell(p, 10, 0, { note: 97, ins: 0, vol: null, fx: null, param: 0 });
    window.msxtrack.app.rollVoice = 0;
  }, P);
  await page.click('#tab-roll');
  await page.click('#pr-grid', { position: { x: 5, y: 5 } }).catch(() => {});
  await page.focus('#pr-grid');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('ArrowRight');
  const moved = await ev((p) => { const s = window.msxtrack.app.song; return [s.getCell(p, 9, 0), s.getFx2(p, 8, 0)]; }, P);
  check('a moved note takes its second effect with it', moved[0].note === 49 && moved[0].fx2 === 10 && moved[0].param2 === 1 && moved[1].fx === null, JSON.stringify(moved));
  await page.keyboard.press('Control+c');
  await ev(() => { window.msxtrack.app.rollVoice = 1; });
  await page.click('#tab-tracker'); await page.click('#tab-roll');
  await page.focus('#pr-grid');
  await page.keyboard.press('Control+v');
  const pasted = await ev((p) => { const s = window.msxtrack.app.song; for (let r = 0; r < s.patlen; r++) { const c = s.getCell(p, r, 1); if (c.note === 49) return c; } return null; }, P);
  check('a pasted note keeps its second effect', pasted && pasted.fx2 === 10, JSON.stringify(pasted));

  // ---- SCC: switching it on is an undo step ----
  await page.click('#tab-tracker');
  await ev(() => { const a = window.msxtrack.app; a.undo.length = 0; });
  const sccOn = await ev(() => window.msxtrack.app.scc);
  if (sccOn) { await page.uncheck('#song-scc').catch(() => {}); }
  await page.check('#song-scc');
  await page.waitForTimeout(100);
  await page.focus('#grid');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(100);
  const afterUndo = await ev(() => ({ scc: window.msxtrack.app.scc, box: document.getElementById('song-scc').checked }));
  check('Undo after switching the SCC on switches it off again', !afterUndo.scc && !afterUndo.box, JSON.stringify(afterUndo));
  await page.check('#song-scc');
  await page.waitForTimeout(100);

  // ---- tracker: the cursor row is in view, also on voice H ----
  await page.setViewportSize({ width: 1000, height: 900 });
  await page.click('#grid .prow[data-row="0"] .rn');
  await page.focus('#grid');
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  const inView = await ev(() => {
    const g = document.getElementById('grid'), r = g.querySelector('.prow.cur').getBoundingClientRect(), gr = g.getBoundingClientRect();
    return r.top >= gr.top && r.bottom <= gr.bottom;
  });
  check('the cursor row stays in view in the tracker', inView);
  await ev(() => { const a = window.msxtrack.app; a.ins = 2; a.ch = 0; a.col = 0; });
  for (let i = 0; i < 7; i++) await page.keyboard.press('Tab');
  await page.waitForTimeout(100);
  const side = await ev(() => {
    const a = window.msxtrack.app, sc = document.getElementById('trk-scroll'), f = document.querySelector('#grid .f.cur').getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const rn = document.querySelector('#grid .prow.cur .rn').getBoundingClientRect();
    return { ch: a.ch, ins: a.ins, inView: f.left >= sr.left && f.right <= sr.right, scrolled: sc.scrollLeft > 0, rnShown: rn.left >= sr.left - 1 };
  });
  check('the tracker scrolls sideways to show voice H', side.ch === 7 && side.inView && side.scrolled, JSON.stringify(side));
  check('the row numbers stay in view when scrolled sideways', side.rnShown);
  check('on an SCC voice the SCC instrument with the same number is selected', side.ins === 16 + 2, side.ins);
  check('... and the status says so', /plays SCC instrument S2/.test(await status()), await status());
  await page.setViewportSize({ width: 1600, height: 1000 });

  // ---- the instrument panel follows a bank change made by the tracker ----
  await page.click('#tab-tracker');
  await page.locator('#ins-bank [data-bank="0"]').click();
  await page.locator('#ins-list button[data-i="3"]').click();
  await ev(() => { const a = window.msxtrack.app; a.ch = 2; a.col = 0; });
  await page.focus('#grid');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(100);
  const panel = await ev(() => ({ ins: window.msxtrack.app.ins, sel: document.querySelector('#ins-list .sel')?.dataset.i, name: document.getElementById('ins-name').value, nameOf: window.msxtrack.app.song.insName(19) }));
  check('moving to voice D shows the SCC instrument in the instrument panel', panel.ins === 19 && panel.sel === '19' && panel.name === panel.nameOf, JSON.stringify(panel));

  // ---- Tab goes through the step boxes, not back to the first one ----
  await page.click('#ins-name');
  const seen = [];
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(30); seen.push(await ev(() => document.activeElement.getAttribute('aria-label') || document.activeElement.id || document.activeElement.tagName)); }
  check('Tab moves on through the instrument steps (no keyboard trap)', !seen.includes('BODY') && seen.includes('ARP step 1') && seen.includes('ARP step 2'), seen.join(' | '));

  // ---- pasting a PSG instrument into the SCC bank drops N and E ----
  await page.locator('#ins-bank [data-bank="0"]').click();
  await page.locator('#ins-list button[data-i="9"]').click();
  await ev(() => window.msxtrack.app.song.setStepByte(9, 0, 4, 5));
  await page.click('#ins-copy');
  await page.locator('#ins-bank [data-bank="16"]').click();
  await page.locator('#ins-list button[data-i="29"]').click();
  await page.click('#ins-paste');
  check('a PSG instrument pasted on the SCC loses the envelope flag', ((await ev(() => window.msxtrack.app.song.stepByte(29, 0, 4))) & 6) === 0);

  // ---- Ctrl+Z with the focus on a checkbox ----
  const u0 = await ev(() => window.msxtrack.app.undo.length);
  await page.focus('#song-scc');
  await page.keyboard.press('Control+z');
  check('Ctrl+Z works with the focus on a checkbox', (await ev(() => window.msxtrack.app.undo.length)) === u0 - 1);

  // ---- SCC sounds without SCC notes are kept on reload; New switches the SCC off ----
  await page.click('#btn-new');
  await page.waitForTimeout(200);
  check('New gives a song without the SCC', !(await ev(() => window.msxtrack.app.scc)));
  await page.check('#song-scc');
  await page.locator('#ins-bank [data-bank="16"]').click();
  await page.locator('#ins-list button[data-i="17"]').click();
  await page.fill('#ins-name', 'MYLEAD');
  await page.press('#ins-name', 'Enter');
  await ev(() => { const s = window.msxtrack.app.song; s.setWave(5, Array.from({ length: 32 }, (_, i) => (i < 16 ? 100 : -100))); });
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song);
  const kept = await ev(() => ({ scc: window.msxtrack.app.scc, name: window.msxtrack.app.song.insName(17), w: window.msxtrack.app.song.data[window.msxtrack.app.song.waveOffset(5)] }));
  check('SCC sounds with no SCC notes yet are kept on reload', kept.scc && kept.name === 'MYLEAD' && kept.w === 100, JSON.stringify(kept));

  // ---- typing in a step box, then Tab: the focus goes to the next box ----
  await page.locator('#ins-bank [data-bank="0"]').click();
  await page.locator('#ins-list button[data-i="2"]').click();
  await page.click('#steps input[aria-label="ARP step 0"]');
  await page.keyboard.press('Control+a');
  await page.keyboard.type('5');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(100);
  const fAfter = await ev(() => document.activeElement.getAttribute('aria-label'));
  check('typing in a step box and Tab moves to the next box', fAfter === 'ARP step 1', fAfter);
  check('... and the value was kept', (await ev(() => window.msxtrack.app.song.stepByte(2, 0, 1))) === 5, await ev(() => [window.msxtrack.app.ins, window.msxtrack.app.song.stepByte(2, 0, 1), document.querySelector('#steps input[aria-label="ARP step 0"]').value].join()));
  await page.keyboard.press('Control+a');
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  check('Enter in a step box keeps the focus there', (await ev(() => document.activeElement.getAttribute('aria-label'))) === 'ARP step 1');
  const tg = page.locator('#steps .tg[data-step="0"][data-bit="1"]');
  await tg.focus();
  await page.keyboard.press('Space');
  check('a flag toggled with Space keeps the focus', (await ev(() => document.activeElement.classList.contains('tg'))));
  await page.keyboard.press('Space');

  // ---- more steps: the new ones copy the last step ----
  await ev(() => { const s = window.msxtrack.app.song; for (let k = 1; k < 16; k++) for (let f = 0; f < 5; f++) s.setStepByte(2, k, f, 0); s.setInsByte(2, 0, 1); s.setStepByte(2, 0, 0, 13); s.setStepByte(2, 0, 4, 1); });
  await page.click('#tab-tracker'); await page.locator('#ins-list button[data-i="1"]').click(); await page.locator('#ins-list button[data-i="2"]').click();
  await page.fill('#ins-len', '3');
  await page.press('#ins-len', 'Enter');
  const st = await ev(() => { const s = window.msxtrack.app.song; return [1, 2].map((k) => [s.stepByte(2, k, 0), s.stepByte(2, k, 4)]); });
  check('steps added with Steps copy the last step (volume and T on)', st.every(([v, f]) => v === 13 && (f & 1)), JSON.stringify(st));

  // ---- fewer steps than the loop point: the loop goes (it would do nothing) ----
  await page.fill('#ins-len', '16'); await page.press('#ins-len', 'Enter');
  await page.selectOption('#ins-loop', '12');
  await page.fill('#ins-len', '4'); await page.press('#ins-len', 'Enter');
  const lp = await ev(() => [window.msxtrack.app.song.insByte(2, 1), document.getElementById('ins-loop').value]);
  check('Steps below the loop point sets the loop to none', lp[0] === 255 && lp[1] === '255', JSON.stringify(lp));
  // the Knobs view adds steps the same way (a copy of the last one)
  const kn = await ev(() => {
    const s = window.msxtrack.app.song;
    for (let k = 1; k < 16; k++) for (let f = 0; f < 5; f++) s.setStepByte(3, k, f, 0);
    s.setInsByte(3, 0, 1); s.setStepByte(3, 0, 0, 11); s.setStepByte(3, 0, 4, 1);
    s.setInsLen(3, 4);
    return [1, 2, 3].map((k) => s.stepByte(3, k, 0));
  });
  check('Song.setInsLen (the Classic and Knobs views) copies the last step', kn.every((v) => v === 11), JSON.stringify(kn));

  // ---- Paste into another song: no chain, and the sample drum comes along ----
  await ev(() => {
    const s = window.msxtrack.app.song;
    s.setSample(3, Array.from({ length: 200 }, (_, i) => (i * 5) & 15));
    s.setInsByte(4, 3, (s.insByte(4, 3) & 15) | (3 << 4)); s.setInsByte(4, 7, 5);
  });
  await page.locator('#ins-list button[data-i="4"]').click();
  await page.click('#ins-copy');
  const cleared = await ev(() => {
    const a = window.msxtrack.app, s = a.song;
    a.clipFrom = {};                         // as if copied in another song
    for (let k = 1; k < 16; k++) s.setSample(k, []);
    return true;
  });
  await page.locator('#ins-list button[data-i="7"]').click();
  await page.click('#ins-paste');
  const pz = await ev(() => { const s = window.msxtrack.app.song, k = s.insByte(7, 3) >> 4; return { next: s.insByte(7, 7), k, len: k ? s.sampleLength(k) : 0, st: document.getElementById('status').textContent }; });
  check('an instrument pasted from another song has no chain', cleared && pz.next === 0, JSON.stringify(pz));
  check('... and brings its sample drum', pz.k > 0 && pz.len === 200, JSON.stringify(pz));
  await page.locator('#ins-list button[data-i="2"]').click();

  // ---- a volume bar click that changes nothing makes no undo step ----
  const u1 = await ev(() => window.msxtrack.app.undo.length);
  const bar = page.locator('#steps .bar[data-step="0"]'), bb = await bar.boundingBox();
  await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height * (1 - 13 / 15));
  check('a volume bar click that changes nothing makes no undo step', (await ev(() => window.msxtrack.app.undo.length)) === u1);

  // ---- a song saved with the SCC switched off opens with it off ----
  await page.click('#btn-new');
  await page.waitForTimeout(200);
  await page.check('#song-scc'); await page.uncheck('#song-scc');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const saved = require('fs').readFileSync(await dl.path());
  check('a song saved with the SCC off has no SCC sounds in it', !saved.includes(Buffer.from('SCCI')), saved.length);

  // ---- WAV export is not clipped ----
  const peak = await ev(async () => {
    const { toWav } = await import('./js/export.js');
    const n = 4410, l = new Float32Array(n).map((_, i) => 1.6 * Math.sin(i / 7)), r = l.slice();
    const b = new Int16Array(await toWav({ left: l, right: r }).arrayBuffer(), 44);
    let m = 0; for (const x of b) m = Math.max(m, Math.abs(x)); return m;
  });
  check('a too loud render is made quieter in the WAV, not clipped', peak < 32767 && peak > 30000, peak);

  // ---- the waveform and the volume bars from the keyboard ----
  await page.check('#song-scc');
  await page.locator('#ins-bank [data-bank="16"]').click();
  await page.locator('#ins-list button[data-i="17"]').click();
  const w0 = await ev(() => window.msxtrack.app.song.getWave(window.msxtrack.app.wave));
  await page.focus('#wave-canvas');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowUp');
  const w1 = await ev(() => window.msxtrack.app.song.getWave(window.msxtrack.app.wave));
  check('the waveform can be changed with the keys', w1[1] === Math.min(127, w0[1] + 16) && w1[0] === w0[0], `${w0[1]} -> ${w1[1]}`);
  await page.keyboard.press('Control+z');
  check('... and undone', (await ev(() => window.msxtrack.app.song.getWave(window.msxtrack.app.wave)))[1] === w0[1]);
  await page.focus('#steps .bar[data-step="0"]');
  const v0 = await ev(() => window.msxtrack.app.song.stepByte(17, 1, 0) & 15);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press(v0 < 15 ? 'ArrowUp' : 'ArrowDown');
  const v1 = await ev(() => window.msxtrack.app.song.stepByte(17, 1, 0) & 15);
  check('a volume bar can be changed with the keys', v1 === (v0 < 15 ? v0 + 1 : v0 - 1) && (await ev(() => document.activeElement.dataset.step)) === '1', `${v0} -> ${v1}`);
  const barTabs = await ev(() => [...document.querySelectorAll('#steps .bar')].filter((b) => b.tabIndex === 0).length);
  check('the volume bars are one Tab stop', barTabs === 1, barTabs);

  // ---- the status line does not cover the editor; Channel settings is near the top at 1000 px ----
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.click('#tab-tracker');
  await ev(() => window.scrollTo(0, 0));
  const lay = await ev(() => {
    const st = document.getElementById('status').getBoundingClientRect(), g = document.getElementById('grid').getBoundingClientRect();
    return { over: st.bottom > g.top && st.top < g.bottom, instr: document.querySelector('.instr').getBoundingClientRect().top, page: document.documentElement.scrollHeight };
  });
  check('the status line does not cover the tracker', !lay.over, JSON.stringify(lay));
  check('at 1000 px Channel settings starts right under the editor', lay.instr < 1000 && lay.page < 1800, JSON.stringify(lay));
  await page.setViewportSize({ width: 1600, height: 1000 });

  // ---- round 6 ----
  // a note moved onto the next note does not delete it
  await page.click('#tab-tracker');
  const P2 = await ev(() => window.msxtrack.app.pat);
  await ev((p) => {
    const s = window.msxtrack.app.song;
    for (let r = 0; r < s.patlen; r++) s.setCell(p, r, 0, { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 });
    s.setCell(p, 0, 0, { note: 49, ins: 1, vol: null, fx: null, param: 0 });
    s.setCell(p, 4, 0, { note: 51, ins: 1, vol: null, fx: 0xa, param: 0x12 });
    s.setCell(p, 8, 0, { note: 97, ins: 0, vol: null, fx: null, param: 0 });
    window.msxtrack.app.rollVoice = 0;
  }, P2);
  await page.click('#tab-roll');
  await page.click('#pr-grid', { position: { x: 0 * 22 + 6, y: (96 - 49) * 12 + 6 } });
  for (let k = 0; k < 6; k++) await page.keyboard.press('ArrowRight');
  const mv = await ev((p) => { const s = window.msxtrack.app.song; return [0, 1, 2, 3, 4].map((r) => s.getCell(p, r, 0).note); }, P2);
  check('a note moved up to the next note stops there and keeps it', mv[4] === 51 && mv[3] === 49 && !mv[0], JSON.stringify(mv));
  check('... and the next note keeps its effect', (await ev((p) => window.msxtrack.app.song.getCell(p, 4, 0).fx, P2)) === 0xa);

  // a note drawn to the end of the pattern ends there: a C on its last row
  await ev((p) => {
    const s = window.msxtrack.app.song;
    for (let r = 0; r < s.patlen; r++) s.setCell(p, r, 0, { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 });
  }, P2);
  await page.click('#tab-tracker'); await page.click('#tab-roll');
  const plen = await ev(() => window.msxtrack.app.song.patlen);
  await ev(() => { document.getElementById('pr-scroll').scrollLeft = 1e6; });
  const gb = await page.locator('#pr-grid').boundingBox();
  await page.mouse.move(gb.x + (plen - 3) * 22 + 6, gb.y + (96 - 49) * 12 + 6);
  await page.mouse.down();
  await page.mouse.move(gb.x + (plen - 1) * 22 + 12, gb.y + (96 - 49) * 12 + 6, { steps: 5 });
  await page.mouse.up();
  const endc = await ev((p) => { const s = window.msxtrack.app.song, r = s.patlen - 1; return { notes: Array.from({ length: s.patlen }, (_, k) => s.getCell(p, k, 0).note).filter(Boolean), last: s.getCell(p, r, 0), speed: s.speed }; }, P2);
  check('a roll note to the end of the pattern gets a cut on its last row', endc.notes.length === 1 && endc.last.fx === 12 && endc.last.param === endc.speed - 1, JSON.stringify(endc));

  // typing an effect is one undo step
  await page.click('#tab-tracker');
  await ev(() => { const a = window.msxtrack.app; a.ch = 1; a.row = 20; a.col = 3; a.rec = true; });
  await page.focus('#grid');
  const uE = await ev(() => window.msxtrack.app.undo.length);
  await page.keyboard.type('4a3');
  check('typing a 3-digit effect is one undo step', (await ev(() => window.msxtrack.app.undo.length)) === uE + 1, (await ev(() => window.msxtrack.app.undo.length)) - uE);

  // step boxes: Tab selects the next box's text, so typing replaces it
  await page.locator('#ins-bank [data-bank="0"]').click();
  await page.locator('#ins-list button[data-i="2"]').click();
  const box = page.locator('#steps input[data-key="3"][data-step="0"]');
  await box.click(); await page.keyboard.press('Control+a');
  await page.keyboard.type('5'); await page.keyboard.press('Tab');
  await page.keyboard.type('6'); await page.keyboard.press('Tab');
  await page.keyboard.type('7'); await page.keyboard.press('Tab');
  const nb = await ev(() => [0, 1, 2].map((k) => window.msxtrack.app.song.stepByte(window.msxtrack.app.ins, k, 3)));
  check('typing in step boxes with Tab between them keeps each number', nb.join() === '5,6,7', nb.join());

  // the waveform keys: a run of keys is one undo step
  await page.check('#song-scc');
  await page.locator('#ins-bank [data-bank="16"]').click();
  await page.locator('#ins-list button[data-i="18"]').click();
  await page.focus('#wave-canvas');
  const uW = await ev(() => window.msxtrack.app.undo.length);
  for (const k of ['ArrowUp', 'ArrowUp', 'ArrowRight', 'ArrowDown']) await page.keyboard.press(k);
  check('a run of waveform keys is one undo step', (await ev(() => window.msxtrack.app.undo.length)) === uW + 1);

  // SCC sounds of your own are kept when the SCC is switched off
  await page.uncheck('#song-scc');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  const saved2 = require('fs').readFileSync(await dl2.path());
  check('custom SCC sounds are saved with the SCC switched off', saved2.includes(Buffer.from('SCCI')));

  // the channel rack from the keyboard
  await page.click('#tab-rack');
  const stops = await ev(() => [...document.querySelectorAll('#rk-rows .st')].filter((b) => b.tabIndex === 0).length);
  check('the rack steps are one Tab stop', stops === 1, stops);
  await page.focus('#rk-rows .st[tabindex="0"]');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  const info = await ev(() => { const b = document.activeElement, i = +b.closest('.rk-row').dataset.i; return { i, r: +b.dataset.r, on: b.getAttribute('aria-pressed') }; });
  await page.keyboard.press('Enter');
  const after = await ev((x) => document.querySelector(`#rk-rows .rk-row[data-i="${x.i}"] .st[data-r="${x.r}"]`).getAttribute('aria-pressed'), info);
  check('Enter toggles a rack step', info.r === 1 && after !== info.on, JSON.stringify({ ...info, after }));
  check('... and the step keeps the focus', (await ev(() => document.activeElement.dataset.r)) === '1');

  // 50/60 Hz is remembered
  await page.selectOption('#hz', '50');
  await page.reload();
  await page.waitForFunction(() => window.msxtrack && window.msxtrack.app.song);
  check('50 Hz is remembered after a reload', (await ev(() => window.msxtrack.app.hz)) === 50 && (await page.inputValue('#hz')) === '50');
  await page.selectOption('#hz', '60');

  // the song length follows the song's speed changes
  const len = await ev(() => {
    const a0 = window.msxtrack.app.song, s = new a0.constructor(a0.data.slice());
    s.patlen = 64;
    for (let r = 0; r < s.patlen; r++) for (let v = 0; v < 8; v++) s.setCell(0, r, v, { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 });
    s.setOrder(0, 0); s.length = 1; s.speed = 6; s.groove = [];
    const a = s.playFrames();
    s.setCell(0, 0, 0, { note: 0, ins: 0, vol: null, fx: 0xf, param: 3 });
    const b = s.playFrames();
    s.setCell(0, 0, 0, { note: 0, ins: 0, vol: null, fx: 0xd, param: 0 });
    return [a, b, s.playFrames()];
  });
  check('the song length counts Fxx and Dxx', len[0] === 64 * 6 && len[1] === 64 * 3 && len[2] === 6, len.join());

  // a .ROM keeps only the sample drums its instruments play
  const romSmp = await ev(async () => {
    const { playedSamples } = await import('./js/rom.js');
    const a0 = window.msxtrack.app.song, s = new a0.constructor(a0.data.slice());
    s.patlen = 64;
    for (let p = 0; p < 4; p++) for (let r = 0; r < 64; r++) for (let v = 0; v < 8; v++) s.setCell(p, r, v, { note: 0, ins: 0, vol: null, fx: null, param: 0, fx2: null, param2: 0 });
    s.setOrder(0, 0); s.length = 1;
    for (let i = 1; i < 16; i++) { s.setInsByte(i, 3, s.insByte(i, 3) & 15); s.setInsByte(i, 7, 0); }
    s.setInsByte(2, 3, 3 << 4); s.setInsByte(2, 7, 4); s.setInsByte(4, 3, 5 << 4); s.setInsByte(9, 3, 7 << 4);
    s.setCell(0, 0, 1, { note: 49, ins: 2, vol: null, fx: null, param: 0 });
    return [...playedSamples(s)].sort().join();
  });
  check('a .ROM keeps the samples of played and chained instruments only', romSmp === '3,5', romSmp);

  // Use from another .MTK: no chain, and its sample comes with it
  const other = await ev(() => {
    const a0 = window.msxtrack.app.song, s = new a0.constructor(a0.data.slice());
    s.setInsName(3, 'CHAINED'); s.setInsByte(3, 7, 4);
    s.setInsByte(3, 3, (s.insByte(3, 3) & 15) | (2 << 4));
    s.setSample(2, Array.from({ length: 300 }, (_, i) => (i * 7) & 15));
    return Array.from(s.toMTK());
  });
  await ev(() => { const a = window.msxtrack.app; for (let k = 1; k < 16; k++) a.song.setSample(k, []); });
  await page.locator('#ins-list button[data-i="6"]').click();
  await page.setInputFiles('#lib-file', { name: 'other.mtk', mimeType: 'application/octet-stream', buffer: Buffer.from(other) });
  await page.waitForFunction(() => document.querySelector('#lib-list .lib-use'));
  const useIdx = await ev(() => [...document.querySelectorAll('#lib-list .lib-item')].findIndex((el) => el.textContent.includes('CHAINED')));
  await page.locator(`#lib-list [data-use="${useIdx}"]`).click();
  const used = await ev(() => { const s = window.msxtrack.app.song, k = s.insByte(6, 3) >> 4; return { next: s.insByte(6, 7), k, len: k ? s.sampleLength(k) : 0, st: document.getElementById('status').textContent }; });
  check('a sound used from another .MTK has no chain', used.next === 0, JSON.stringify(used));
  check('... and brings its sample drum', used.k > 0 && used.len === 300, JSON.stringify(used));

  check('no page errors', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
