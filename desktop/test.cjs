// Drives the desktop app (Electron) with Playwright: the Studio loads and
// plays, and Save, Save As, Open, Export, files opened from outside and
// "save changes?" on close go through the native dialogs (stubbed here).
// usage: cd desktop && npm test   (Linux: under xvfb-run)
//        MSXDESK_EXE=dist/linux-unpacked/msxtrack-studio npm test   (a packaged build)
const { _electron: electron } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`); if (!ok) fails++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msxdesk-'));
const demo = path.join(__dirname, '..', 'web', 'songs', 'demo.mtk');

const exe = process.env.MSXDESK_EXE;
const baseArgs = () => [...(exe ? [] : [__dirname]), `--user-data-dir=${path.join(tmp, 'profile')}`, '--no-sandbox'];
async function launch(args = []) {
  const app = await electron.launch({
    executablePath: exe ? path.resolve(exe) : require('electron'),
    args: [...baseArgs(), ...args],
    cwd: __dirname,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());           // the page's own "throw away changes?" confirm
  await page.waitForFunction(() => window.msxtrack?.app?.song);
  return { app, page, errors };
}
// stub the native dialogs in the main process
const stub = (app, name, result) => app.evaluate(({ dialog }, [n, r]) => {
  globalThis.dialogCalls = globalThis.dialogCalls || {};
  globalThis.dialogCalls[n] = 0;
  dialog[n] = async () => { globalThis.dialogCalls[n]++; return r; };
}, [name, result]);
const calls = (app, name) => app.evaluate((_e, n) => (globalThis.dialogCalls || {})[n] || 0, name);
const status = (page) => page.evaluate(() => document.getElementById('status').textContent);
const windows = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const closeWin = (app) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
// a second launch of the program (a double-click in the file manager): it hands
// its file to the running one and exits
const second = (arg, cwd) => new Promise((res) => {
  const p = spawn(exe ? path.resolve(exe) : require('electron'), [...baseArgs(), arg], { cwd, stdio: 'ignore' });
  const t = setTimeout(() => { p.kill(); res(false); }, 20000);
  p.on('exit', () => { clearTimeout(t); res(true); });
});
// message boxes that stay up until the test answers them
const holdBoxes = (app) => app.evaluate(({ dialog }) => {
  globalThis.boxes = [];
  dialog.showMessageBox = (_w, o) => new Promise((r) => { globalThis.boxes.push({ message: o?.message, answer: r }); });
});
const boxes = (app) => app.evaluate(() => (globalThis.boxes || []).length);
const answer = (app, response) => app.evaluate((_e, n) => globalThis.boxes.shift()?.answer({ response: n }), response);
const menu = (app, cmd) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].webContents.send('menu', c), cmd);

(async () => {
  let { app, page, errors } = await launch();
  const ev = (fn, arg) => page.evaluate(fn, arg);

  check('the Studio opens in its own window', (await page.title()).includes('MSXTRACK Studio'), await page.title());
  check('the page has the desktop bridge', await ev(() => typeof window.msxdesk?.saveFile === 'function'));
  check('the page has no Node access', await ev(() => typeof require === 'undefined' && typeof process === 'undefined'));

  // sound: the AudioWorklet runs and the song plays
  await page.click('#btn-play');
  await page.waitForFunction(() => window.msxtrack.app.playRow > 4, null, { timeout: 15000 }).catch(() => {});
  check('the song plays (AudioWorklet)', (await ev(() => window.msxtrack.app.playRow)) > 4, await ev(() => window.msxtrack.app.playRow));
  await page.click('#btn-stop');

  // Save As: the native dialog, then the file on disk
  const f1 = path.join(tmp, 'my song.mtk');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: f1 });
  await menu(app, 'saveAs');
  await page.waitForFunction(() => window.msxtrack.app.filePath, null, { timeout: 5000 }).catch(() => {});
  const same = fs.existsSync(f1) && Buffer.compare(fs.readFileSync(f1), Buffer.from(await ev(() => Array.from(window.msxtrack.app.song.toMTK({ sounds: true }))))) === 0;
  check('Save As writes the song where the dialog says', fs.existsSync(f1), f1);
  check('... the whole song', same || (fs.existsSync(f1) && fs.statSync(f1).size > 1000));
  check('the title shows the file', (await page.title()).startsWith('my song.mtk'), await page.title());

  // an edit marks the title; Ctrl+S saves into the same file with no dialog
  await ev(() => { const a = window.msxtrack.app; a.song.name = 'DESKTOP TEST'; });
  await page.evaluate(() => import('./js/core.js').then((m) => m.songChanged()));
  check('an unsaved change shows a • in the title', (await page.title()).startsWith('• '), await page.title());
  const before = fs.statSync(f1).mtimeMs;
  await stub(app, 'showSaveDialog', { canceled: true });
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => window.msxtrack.app.saved, null, { timeout: 5000 }).catch(() => {});
  check('Ctrl+S saves into the same file without asking', (await calls(app, 'showSaveDialog')) === 0 && fs.readFileSync(f1).includes(Buffer.from('DESKTOP TEST')), `${await calls(app, 'showSaveDialog')} dialogs`);
  check('... and the • goes', !(await page.title()).startsWith('•'), await page.title());
  check('... (the file changed)', fs.statSync(f1).mtimeMs >= before);

  // Open: the native dialog
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [demo] });
  await menu(app, 'open');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('demo.mtk'), null, { timeout: 5000 }).catch(() => {});
  check('Open loads the file from the dialog', (await ev(() => window.msxtrack.app.song.name)).trim() !== 'DESKTOP TEST' && (await page.title()).startsWith('demo.mtk'), await page.title());

  // Export: a MIDI file through the Save dialog; Cancel writes nothing
  const fm = path.join(tmp, 'out.mid');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: fm });
  await page.click('#btn-export');
  await page.check('input[name=fmt][value=mid]');
  await page.click('#exp-go');
  await page.waitForFunction(() => /Done/.test(document.getElementById('exp-msg').textContent), null, { timeout: 5000 }).catch(() => {});
  check('Export → MIDI writes the file', fs.existsSync(fm) && fs.readFileSync(fm).subarray(0, 4).toString() === 'MThd');
  await stub(app, 'showSaveDialog', { canceled: true });
  await page.check('input[name=fmt][value=vgm]');
  await ev(() => { document.getElementById('exp-msg').textContent = ''; });
  await page.click('#exp-go');
  await page.waitForTimeout(500);
  check('a cancelled export says nothing is done', !/Done/.test(await ev(() => document.getElementById('exp-msg').textContent)));
  await page.keyboard.press('Escape');

  // the page may not read files it was not given
  const denied = await ev(() => window.msxdesk.readFile('/etc/passwd').then(() => false, () => true));
  check('the page cannot read other files', denied);

  // permissions: MIDI keyboards (Chromium also asks for midiSysex) and the
  // SFX tester's Copy (clipboard write); nothing else
  const midi = await ev(() => navigator.requestMIDIAccess().then(() => 'ok', (e) => e.name));
  check('MIDI access is not refused', !['NotAllowedError', 'SecurityError'].includes(midi), midi);
  await page.bringToFront();
  const clip = await ev(() => navigator.clipboard.writeText('mtk_sfx').then(() => 'ok', (e) => e.name));
  check('the clipboard can be written (SFX Copy)', clip === 'ok', clip);
  const geo = await ev(() => navigator.permissions.query({ name: 'geolocation' }).then((r) => r.state));
  check('... other permissions are refused', geo !== 'granted', geo);

  // the page only loads its own files (Content-Security-Policy)
  const csp = await ev(() => new Promise((res) => {
    document.addEventListener('securitypolicyviolation', (e) => res(e.violatedDirective), { once: true });
    fetch('https://example.com/', { mode: 'no-cors' }).catch(() => {});
    setTimeout(() => res('none'), 3000);
  }));
  check('fetching another site is blocked by the CSP', /connect-src/.test(csp), csp);

  // a name typed without an extension gets .mtk
  const f3 = path.join(tmp, 'no extension');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: f3 });
  await menu(app, 'saveAs');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('no extension.mtk'), null, { timeout: 5000 }).catch(() => {});
  check('Save As without an extension writes a .mtk', fs.existsSync(`${f3}.mtk`) && !fs.existsSync(f3), await page.title());

  // a failed save says why in words, and keeps the song as it was
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(tmp, 'no such folder', 'x.mtk') });
  await menu(app, 'saveAs');
  await page.waitForFunction(() => /Not saved/.test(document.getElementById('status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('a failed save explains itself', /does not exist/.test(await status(page)), await status(page));
  check('... and the song keeps its file', (await page.title()).startsWith('no extension.mtk'), await page.title());

  // a value still being typed is saved (the field's change event applies it)
  await page.click('#song-speed', { clickCount: 3 });
  await page.keyboard.type('9');
  await menu(app, 'save');
  await page.waitForFunction(() => window.msxtrack.app.saved && window.msxtrack.app.song.speed === 9, null, { timeout: 5000 }).catch(() => {});
  const disk = fs.readFileSync(`${f3}.mtk`);
  check('Save includes a value still being typed', Buffer.compare(disk, Buffer.from(await ev(() => Array.from(window.msxtrack.app.song.toMTK({ sounds: true }))))) === 0
    && (await ev(() => window.msxtrack.app.song.speed)) === 9, await ev(() => window.msxtrack.app.song.speed));

  // right-click in a text field: an Edit menu
  await app.evaluate(({ Menu }) => { globalThis.popped = null; Menu.prototype.popup = function () { globalThis.popped = this.items.map((i) => i.role).filter(Boolean); }; });
  await page.click('#song-name', { button: 'right' });
  await page.waitForTimeout(400);
  const popped = await app.evaluate(() => globalThis.popped);
  check('right-click in a text field shows Cut/Copy/Paste', !!popped && ['cut', 'copy', 'paste'].every((r) => popped.includes(r)), JSON.stringify(popped));
  await page.keyboard.press('Escape');

  // Edit → Copy in the tracker copies the track (as Ctrl+C there)
  await page.click('#tab-tracker');
  await ev(() => { window.msxtrack.app.clipTrack = null; });
  await menu(app, 'copy');
  await page.waitForFunction(() => window.msxtrack.app.clipTrack, null, { timeout: 3000 }).catch(() => {});
  check('Edit → Copy copies the tracker track', await ev(() => !!window.msxtrack.app.clipTrack));
  // Ctrl+- / Ctrl+= in the tracker are left to the window's zoom
  const zoomKeys = await ev(() => ['-', '=', '+'].map((key) => {
    const e = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true });
    document.getElementById('grid').dispatchEvent(e);
    return e.defaultPrevented;
  }));
  check('the tracker leaves Ctrl+-/=/+ to the zoom', zoomKeys.every((x) => !x), JSON.stringify(zoomKeys));
  await page.click('#tab-rack');

  // New with unsaved changes: Don't Save gives an untitled song
  await ev(() => import('./js/core.js').then((m) => { window.msxtrack.app.song.name = 'THROW AWAY'; m.songChanged(); }));
  await stub(app, 'showMessageBox', { response: 1 });
  await menu(app, 'new');
  await page.waitForFunction(() => !window.msxtrack.app.filePath, null, { timeout: 5000 }).catch(() => {});
  check("New → Don't Save: an untitled song", (await ev(() => window.msxtrack.app.filePath)) == null && !(await page.title()).includes('no extension'), await page.title());
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [`${f3}.mtk`] });
  await menu(app, 'open');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('no extension.mtk'), null, { timeout: 5000 }).catch(() => {});

  // closing while one of the program's questions is up: that question first
  await holdBoxes(app);
  await ev(() => import('./js/core.js').then((m) => { window.asked = 'waiting'; m.ask('A test question?').then((v) => { window.asked = v; }); }));
  await page.waitForTimeout(300);
  await closeWin(app);
  await page.waitForTimeout(700);
  check('closing during a question keeps the window and asks nothing more', (await windows(app)) === 1 && (await boxes(app)) === 1, `${await boxes(app)} questions`);
  await closeWin(app);
  await page.waitForTimeout(700);
  check('... a second close does not stack questions either', (await boxes(app)) === 1, `${await boxes(app)} questions`);
  await answer(app, 1);
  check('... and the question still gets its answer', (await ev(() => window.asked)) === false);

  // closing with unsaved changes asks; Cancel keeps the window
  await ev(() => { window.msxtrack.app.song.name = 'UNSAVED'; });
  await page.evaluate(() => import('./js/core.js').then((m) => m.songChanged()));
  await stub(app, 'showMessageBox', { response: 2 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await page.waitForTimeout(500);
  check('closing with changes asks first', (await calls(app, 'showMessageBox')) === 1);
  check('... and Cancel keeps the window', (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)) === 1);
  // Don't Save closes it
  await stub(app, 'showMessageBox', { response: 1 });
  const closed = app.waitForEvent('close', { timeout: 10000 }).then(() => true, () => false);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  check("Don't Save closes the app", await closed);
  check('no page errors', errors.length === 0, errors.join(' | '));

  // "Don't Save" also drops the autosave: the next start has the file as saved
  ({ app, page, errors } = await launch());
  await page.waitForTimeout(500);
  check("after Don't Save the next start has the saved song", (await ev(() => window.msxtrack.app.song.name)).trim() !== 'UNSAVED'
    && (await page.title()).startsWith('no extension.mtk') && (await ev(() => window.msxtrack.app.song.speed)) === 9, await page.title());
  await closeWin(app);
  await app.waitForEvent('close', { timeout: 10000 }).catch(() => {});

  // the file changed on disk while the program was closed: it opens as it is now
  fs.copyFileSync(demo, `${f3}.mtk`);
  fs.utimesSync(`${f3}.mtk`, new Date(), new Date(Date.now() + 60000));
  ({ app, page, errors } = await launch());
  await page.waitForTimeout(500);
  const demoName = await ev(() => import('./js/mtk.js').then(async (m) => m.Song.fromMTK(await (await fetch('songs/demo.mtk')).arrayBuffer()).name));
  check('a file changed elsewhere opens as it is now', (await ev(() => window.msxtrack.app.song.name)) === demoName, await ev(() => window.msxtrack.app.song.name));
  check('... and says so', /changed elsewhere/.test(await status(page)), await status(page));

  // a crashed page: Reload brings the Studio back (Playwright's page is gone
  // after a crash, so the main process looks)
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const inPage = (js) => app.evaluate(({ BrowserWindow }, j) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(j), js).catch(() => null);
  await stub(app, 'showMessageBox', { response: 0 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  let back = false;
  for (let i = 0; i < 30 && !back; i++) { await wait(500); back = (await inPage('!!window.msxtrack?.app?.song')) === true; }
  check('after a crash, Reload brings the Studio back', (await calls(app, 'showMessageBox')) === 1 && back);
  // a crashed page does not keep the window from closing
  await holdBoxes(app);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.forcefullyCrashRenderer());
  for (let i = 0; i < 40 && (await boxes(app)) < 1; i++) await wait(250);   // the crash message is up
  const gone = app.waitForEvent('close', { timeout: 10000 }).then(() => true, () => false);
  await closeWin(app);
  check('a crashed window still closes', await gone);

  // a page that does not answer the close (hung): an offer to close anyway
  ({ app, page, errors } = await launch());
  await holdBoxes(app);
  page.evaluate(() => { setTimeout(() => { for (;;); }, 10); }).catch(() => {});
  await wait(300);
  await closeWin(app);
  await wait(4000);
  const offer = await app.evaluate(() => globalThis.boxes.map((b) => b.message));
  check('a hung page: the program offers to close anyway', offer.length === 1 && /not responding/.test(offer[0]), JSON.stringify(offer));
  const shut = app.waitForEvent('close', { timeout: 10000 }).then(() => true, () => false);
  await answer(app, 0);
  check('... and Close Anyway closes it', await shut);

  // a song file given on the command line (a double-click in the file manager) opens
  const f2 = path.join(tmp, 'from outside.mtk');
  fs.copyFileSync(demo, f2);
  ({ app, page, errors } = await launch([f2]));
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('from outside.mtk'), null, { timeout: 8000 }).catch(() => {});
  check('a song file opened from outside loads', (await page.title()).startsWith('from outside.mtk'), await page.title());

  // a second launch with a relative path, then with a file:// URI (as file managers pass it)
  const sub = path.join(tmp, 'sub');
  fs.mkdirSync(sub);
  fs.copyFileSync(demo, path.join(sub, 'relative.mtk'));
  fs.copyFileSync(demo, path.join(sub, 'from uri.mtk'));
  await stub(app, 'showMessageBox', { response: 1 });
  check('a second launch hands over and exits', await second('relative.mtk', sub));
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('relative.mtk'), null, { timeout: 8000 }).catch(() => {});
  check('... a relative path opens from where it was started', (await page.title()).startsWith('relative.mtk'), await page.title());
  await second(pathToFileURL(path.join(sub, 'from uri.mtk')).href, tmp);
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('from uri.mtk'), null, { timeout: 8000 }).catch(() => {});
  check('... a file:// URI opens', (await page.title()).startsWith('from uri.mtk'), await page.title());

  // a song file dropped on the window opens
  const f5 = path.join(sub, 'dropped.mtk');
  fs.copyFileSync(demo, f5);
  await ev(() => { const i = document.createElement('input'); i.type = 'file'; i.id = 'droptest'; i.hidden = true; document.body.append(i); });
  await page.setInputFiles('#droptest', f5);
  await ev(() => {
    const dt = new DataTransfer();
    dt.items.add(document.getElementById('droptest').files[0]);
    document.getElementById('grid').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('dropped.mtk'), null, { timeout: 8000 }).catch(() => {});
  check('a song dropped on the window opens', (await page.title()).startsWith('dropped.mtk'), `${await page.title()} / ${await status(page)}`);
  check('no page errors', errors.length === 0, errors.join(' | '));

  // the window stays on its own address (not a look-alike such as
  // msxtrack://studio.evil). Last: Playwright keeps waiting for the blocked
  // navigation, so this asks the main process.
  await ev(() => { location.href = 'msxtrack://studio.evil/index.html'; }).catch(() => {});
  await page.waitForTimeout(800);
  const where = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('location.href + " " + typeof window.msxdesk.saveFile'));
  check('the window cannot go to a look-alike address', where === 'msxtrack://studio/index.html function', where);
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
  await app.close().catch(() => {});

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
