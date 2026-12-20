// Drives the desktop app (Electron) with Playwright: the Studio loads and
// plays, and Save, Save As, Open, Export, files opened from outside and
// "save changes?" on close go through the native dialogs (stubbed here).
// usage: cd desktop && npm test   (Linux: under xvfb-run)
//        MSXDESK_EXE=dist/linux-unpacked/msxtrack-studio npm test   (a packaged build)
const { _electron: electron } = require('playwright');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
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
  dialog[n] = async (_w, o) => { globalThis.dialogCalls[n]++; globalThis.dialogLast = o; return r; };
}, [name, result]);
const lastDialog = (app) => app.evaluate(() => globalThis.dialogLast || null);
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

  check('the Studio opens in its own window', (await page.title()).includes('Chipweaver'), await page.title());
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

  // a PC Engine song (.ptk): opened, saved into its file, Save As adds .ptk
  const pce = path.join(tmp, 'pce demo.ptk');
  fs.copyFileSync(path.join(path.dirname(demo), 'demo.ptk'), pce);
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [pce] });
  await menu(app, 'open');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('.ptk'), null, { timeout: 5000 }).catch(() => {});
  check('Open loads a PC Engine song (.ptk) as one', (await ev(() => window.msxtrack.app.system.id)) === 'pce' && (await page.title()).startsWith('pce demo.ptk'), await page.title());
  await ev(() => { window.msxtrack.app.song.name = 'PCE SAVED'; });
  await page.evaluate(() => import('./js/core.js').then((m) => m.songChanged()));
  await stub(app, 'showSaveDialog', { canceled: true });
  await menu(app, 'save');
  await page.waitForFunction(() => window.msxtrack.app.saved, null, { timeout: 5000 }).catch(() => {});
  const pb = fs.readFileSync(pce);
  check('Save writes it back as a .ptk', pb.subarray(0, 6).toString() === 'PCETRK' && pb.includes(Buffer.from('PCE SAVED')) && (await calls(app, 'showSaveDialog')) === 0);
  const pce2 = path.join(tmp, 'pce copy');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: pce2 });
  await menu(app, 'saveAs');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('pce copy.ptk'), null, { timeout: 5000 }).catch(() => {});
  check('Save As gives it the .ptk extension', fs.existsSync(`${pce2}.ptk`) && fs.readFileSync(`${pce2}.ptk`).subarray(0, 6).toString() === 'PCETRK', await ev(() => window.msxtrack.app.filePath));
  // a PC Engine song in a file named .mtk: Save As suggests .ptk
  const inside = path.join(tmp, 'pce inside.mtk');
  fs.copyFileSync(pce, inside);
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [inside] });
  await menu(app, 'open');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('pce inside.mtk'), null, { timeout: 5000 }).catch(() => {});
  await stub(app, 'showSaveDialog', { canceled: true });
  await menu(app, 'saveAs');
  await page.waitForFunction(() => window.msxtrack.app.saving === 0, null, { timeout: 5000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 300));
  const sd = await lastDialog(app);
  check('Save As of a PC Engine song in an .mtk suggests .ptk', sd && path.basename(sd.defaultPath) === 'pce inside.ptk' && sd.filters[0].extensions[0] === 'ptk', JSON.stringify(sd));
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [demo] });
  await menu(app, 'open');
  await page.waitForFunction(() => window.msxtrack.app.system.id === 'msx', null, { timeout: 5000 }).catch(() => {});
  check('... and an .mtk goes back to the MSX', (await ev(() => window.msxtrack.app.system.id)) === 'msx' && (await page.title()).startsWith('demo.mtk'), await page.title());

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
  const step0 = await ev(() => window.msxtrack.app.step);
  const zoomKeys = [];
  for (const key of ['=', '+', '-', '-']) {
    await ev((k) => document.getElementById('grid').dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey: true, bubbles: true, cancelable: true })), key);
    await page.waitForTimeout(150);
    zoomKeys.push(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel()));
  }
  check('Ctrl+-/=/+ in the tracker zoom the window, not the step', (await ev(() => window.msxtrack.app.step)) === step0 && zoomKeys.join() === '0.5,1,0.5,0', JSON.stringify(zoomKeys));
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

  // ---- saving keeps the file what it is; replacing asks ----
  const cur = path.join(sub, 'dropped.mtk');
  const edit = (name) => ev((n) => import('./js/core.js').then((m) => { window.msxtrack.app.song.name = n; m.songChanged(); }), name);
  const saveNow = async () => { await menu(app, 'save'); await page.waitForFunction(() => window.msxtrack.app.saved, null, { timeout: 5000 }).catch(() => {}); };
  // a symlink stays a symlink (the target gets the song), the mode and hard links stay
  const real = path.join(sub, 'real.mtk');
  fs.renameSync(cur, real);
  fs.symlinkSync(real, cur);
  fs.chmodSync(real, 0o600);
  fs.linkSync(real, path.join(sub, 'hard.mtk'));
  await edit('LINKED');
  await saveNow();
  check('Save through a symlink keeps the link and writes its target', fs.lstatSync(cur).isSymbolicLink() && fs.readFileSync(real).includes(Buffer.from('LINKED')));
  check('... keeps the file mode (0600)', (fs.statSync(real).mode & 0o777) === 0o600, (fs.statSync(real).mode & 0o777).toString(8));
  check('... and hard links', fs.statSync(real).nlink === 2 && fs.readFileSync(path.join(sub, 'hard.mtk')).includes(Buffer.from('LINKED')));
  // a read-only file is not replaced
  fs.chmodSync(real, 0o444);
  await edit('READONLY');
  await menu(app, 'save');
  await page.waitForFunction(() => /Not saved/.test(document.getElementById('status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('a read-only file is not replaced', !fs.readFileSync(real).includes(Buffer.from('READONLY')) && /read-only/.test(await status(page)), await status(page));
  fs.chmodSync(real, 0o644);
  await saveNow();
  // two saves at once: both fine
  await edit('TWICE');
  await Promise.all([menu(app, 'save'), menu(app, 'save')]);
  await page.waitForTimeout(800);
  check('two saves at once do not fail', !/Not saved/.test(await status(page)) && fs.readFileSync(real).includes(Buffer.from('TWICE')), await status(page));
  // changed by another program while open here: Save asks (Cancel keeps it)
  fs.writeFileSync(real, Buffer.concat([fs.readFileSync(real), Buffer.from('OTHER PROGRAM')]));
  await edit('MINE');
  await stub(app, 'showMessageBox', { response: 2 });
  await menu(app, 'save');
  await page.waitForTimeout(800);
  check('a file changed by another program is not replaced without asking', (await calls(app, 'showMessageBox')) === 1 && !fs.readFileSync(real).includes(Buffer.from('MINE')));
  await stub(app, 'showMessageBox', { response: 0 });               // Replace
  await saveNow();
  check('... Replace writes it', fs.readFileSync(real).includes(Buffer.from('MINE')));

  // Save As over an existing file asks first (also when the extension was added)
  const exists = path.join(sub, 'taken.mtk');
  fs.writeFileSync(exists, 'KEEP');
  await app.evaluate(({ dialog }, [a, b]) => {
    globalThis.saves = [];
    const answers = [{ canceled: false, filePath: a }, { canceled: true }];
    dialog.showSaveDialog = async (_w, o) => { globalThis.saves.push(o.defaultPath); return answers.shift() || { canceled: true }; };
  }, [path.join(sub, 'taken'), null]);
  await stub(app, 'showMessageBox', { response: 1 });               // Cancel: back to the dialog
  await menu(app, 'saveAs');
  await page.waitForTimeout(800);
  check('Save As "taken" over taken.mtk asks, and Cancel writes nothing', fs.readFileSync(exists, 'utf8') === 'KEEP' && (await calls(app, 'showMessageBox')) === 1
    && (await app.evaluate(() => globalThis.saves.length)) === 2, JSON.stringify(await app.evaluate(() => globalThis.saves)));
  // a name with a dot gets the extension
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(sub, 'Mr. Blue') });
  await menu(app, 'saveAs');
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('Mr. Blue.mtk'), null, { timeout: 5000 }).catch(() => {});
  check('"Mr. Blue" is saved as Mr. Blue.mtk', fs.existsSync(path.join(sub, 'Mr. Blue.mtk')));
  // a long name (the old temporary file name was too long for it)
  const long = path.join(sub, `${'x'.repeat(250)}.mtk`);
  await stub(app, 'showSaveDialog', { canceled: false, filePath: long });
  await menu(app, 'saveAs');
  await page.waitForTimeout(800);
  check('a 254-character name can be saved', fs.existsSync(long), await status(page));
  // the page can't pick a filter by naming an Object property
  await stub(app, 'showSaveDialog', { canceled: true });
  await ev(() => window.msxdesk.saveFile({ name: 'evil', data: new Uint8Array(3), kind: 'toString' }).catch(() => {}));
  const flt = await app.evaluate(() => globalThis.dialogArgs);
  await app.evaluate(({ dialog }) => { const f = dialog.showSaveDialog; dialog.showSaveDialog = async (w, o) => { globalThis.lastSave = o; return f(w, o); }; });
  await ev(() => window.msxdesk.saveFile({ name: 'evil', data: new Uint8Array(3), kind: 'toString' }).catch(() => {}));
  const lastSave = await app.evaluate(() => globalThis.lastSave);
  check('kind "toString" falls back to .mtk', lastSave?.defaultPath.endsWith('evil.mtk') && lastSave.filters[0].extensions[0] === 'mtk', JSON.stringify(lastSave?.filters ?? flt));

  // a song opened from outside while the Save dialog is up waits for it, and
  // the saved file keeps the song that was saved
  await page.click('#btn-new');
  await page.waitForTimeout(300);
  await edit('SAVED SONG');
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = () => new Promise((r) => { globalThis.saveAnswer = r; }); });
  await menu(app, 'save');
  await page.waitForTimeout(300);
  fs.copyFileSync(demo, path.join(sub, 'other.mtk'));
  await second(path.join(sub, 'other.mtk'), sub);
  await page.waitForTimeout(600);
  check('a song from outside waits for the Save dialog', (await ev(() => window.msxtrack.app.song.name)) === 'SAVED SONG');
  const target = path.join(sub, 'saved song.mtk');
  await app.evaluate((_e, f) => globalThis.saveAnswer({ canceled: false, filePath: f }), target);
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('other.mtk'), null, { timeout: 8000 }).catch(() => {});
  check('... then opens, and the saved file has the saved song', fs.existsSync(target) && fs.readFileSync(target).includes(Buffer.from('SAVED SONG'))
    && (await page.title()).startsWith('other.mtk'), await page.title());

  // a file handed over while a question is up opens after it
  await holdBoxes(app);
  await ev(() => import('./js/core.js').then((m) => { m.ask('Hold on?'); }));
  await page.waitForTimeout(300);
  await second(path.join(sub, 'relative.mtk'), sub);
  await page.waitForTimeout(600);
  await answer(app, 1);
  await page.waitForFunction(() => window.msxtrack.app.filePath?.endsWith('relative.mtk'), null, { timeout: 8000 }).catch(() => {});
  check('a file handed over during a question opens after it', (await page.title()).startsWith('relative.mtk'), await page.title());
  // a file that is not a song: a message, not silence
  fs.writeFileSync(path.join(sub, 'notes.txt'), 'hello');
  await second('notes.txt', sub);
  await page.waitForFunction(() => /not a song/.test(document.getElementById('status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('a file that is not a song gets a message', /not a song/.test(await status(page)), await status(page));
  // ... also handed over by macOS (open-file: a double-click or a drop on the icon)
  const titleBefore = await page.title();
  await ev(() => { document.getElementById('status').textContent = ''; });
  await app.evaluate(({ app: a }, p) => a.emit('open-file', { preventDefault() {} }, p), path.join(sub, 'notes.txt'));
  await page.waitForFunction(() => /not a song/.test(document.getElementById('status').textContent), null, { timeout: 5000 }).catch(() => {});
  check('macOS open-file with a file that is not a song: the same message, the song stays', /notes\.txt is not a song/.test(await status(page)) && (await page.title()) === titleBefore, `${await status(page)} | ${await page.title()}`);
  // .rmi (RIFF MIDI) files are taken too
  const midiData = await ev(() => import('./js/midifile.js').then((m) => Array.from(m.songToMidi(window.msxtrack.app.song))).catch(() => []));
  if (midiData.length) {
    const mid = Buffer.from(midiData);
    const riff = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('RMIDdata'), Buffer.alloc(4), mid]);
    riff.writeUInt32LE(riff.length - 8, 4); riff.writeUInt32LE(mid.length, 16);
    fs.writeFileSync(path.join(sub, 'song.rmi'), riff);
    await second(path.join(sub, 'song.rmi'), sub);
    await page.waitForTimeout(1500);
    check('an .rmi file from outside opens the MIDI import', await ev(() => !!document.querySelector('dialog[open]')), await status(page));
    await page.keyboard.press('Escape');
  }

  // keys: Ctrl+= and the keypad zoom; Ctrl+Z undoes a dropdown change
  const zoom = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomLevel());
  const z0 = await zoom();
  await app.evaluate(({ BrowserWindow }) => { const wc = BrowserWindow.getAllWindows()[0].webContents; wc.sendInputEvent({ type: 'keyDown', keyCode: '=', modifiers: ['control'] }); wc.sendInputEvent({ type: 'keyUp', keyCode: '=', modifiers: ['control'] }); });
  await page.waitForTimeout(300);
  const z1 = await zoom();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomLevel(0));
  check('Ctrl+= zooms in', z1 > z0, `${z0} → ${z1}`);
  const shape = await ev(() => document.getElementById('ins-shape').value);
  await page.focus('#ins-shape');
  await page.keyboard.press('ArrowDown');
  await page.waitForTimeout(200);
  const changed = await ev(() => document.getElementById('ins-shape').value);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  check('Ctrl+Z in a dropdown undoes its change', changed !== shape && (await ev(() => document.getElementById('ins-shape').value)) === shape, `${shape} → ${changed} → ${await ev(() => document.getElementById('ins-shape').value)}`);
  // Edit → Copy copies text selected on the page
  await ev(() => { document.activeElement?.blur(); const el = document.getElementById('song-info'); el.textContent ||= 'song info'; window.getSelection().selectAllChildren(el); });
  await app.evaluate(({ clipboard }) => clipboard.writeText('BEFORE'));
  await menu(app, 'copy');
  await page.waitForTimeout(400);
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  check('Edit → Copy copies text selected on the page', copied !== 'BEFORE' && copied.length > 0, copied.slice(0, 40));

  // ---- round 3 ----
  const wcDo = (fn) => app.evaluate(({ BrowserWindow }, f) => { const wc = BrowserWindow.getAllWindows()[0].webContents; return eval(f)(wc); }, fn.toString());
  const key = (type, keyCode, modifiers = []) => wcDo(`(wc) => wc.sendInputEvent(${JSON.stringify({ type, keyCode, modifiers })})`);
  // a note held through a zoom key still gets its key-up (no stuck note)
  await page.click('#tab-rack').catch(() => {});
  await ev(() => { window.ups = []; document.addEventListener('keyup', (e) => window.ups.push(e.code)); document.activeElement?.blur(); });
  await key('keyDown', 'Q');
  await key('keyDown', '=', ['control']); await key('keyUp', '=', ['control']);
  await key('keyDown', 'Plus', ['control']); await key('keyUp', 'Plus', ['control']);     // the + key (German layout)
  await key('keyUp', 'Q');
  await page.waitForTimeout(300);
  const ups = await ev(() => window.ups);
  check('a note held through Ctrl+= still gets its key-up', ups.includes('KeyQ'), JSON.stringify(ups));
  check('... and Ctrl++ zooms too', (await zoom()) >= 1, await zoom());
  await key('keyDown', '0', ['control']); await key('keyUp', '0', ['control']);
  await page.waitForTimeout(200);
  check('Ctrl+0 zooms back to 100 %', (await zoom()) === 0, await zoom());
  // a native popup while a note is held: the page lets go of it
  await ev(() => { window.offs = 0; const a = window.msxtrack.audio, s = a.send.bind(a); a.send = (m) => { if (m.type === 'jamoff') window.offs++; return s(m); }; });
  await key('keyDown', 'W');
  await page.waitForTimeout(200);
  await stub(app, 'showMessageBox', { response: 0 });
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((m) => /Help/.test(m.label)).submenu.items.find((i) => /About/.test(i.label)).click());
  await page.waitForTimeout(300);
  check('a dialog opening while a note is held lets go of it', (await ev(() => window.offs)) > 0, await ev(() => window.offs));
  await key('keyUp', 'W');
  // Ctrl+C on a Russian keyboard (the key gives "с") copies in the tracker
  await page.click('#tab-tracker').catch(() => {});
  await ev(() => import('./js/views/tracker.js').then(({ grid }) => {
    window.msxtrack.app.clipTrack = null;
    grid.focus();
    grid.dispatchEvent(new KeyboardEvent('keydown', { key: 'с', code: 'KeyC', ctrlKey: true, bubbles: true, cancelable: true }));
  }));
  check('Ctrl+C on a Russian layout copies the track', await ev(() => !!window.msxtrack.app.clipTrack));
  // Edit → Copy with the tracker in use copies its notes, not old page text
  await ev(() => { const el = document.getElementById('song-info'); el.textContent ||= 'song info'; window.getSelection().selectAllChildren(el); window.msxtrack.app.clipTrack = null; });
  await ev(() => import('./js/views/tracker.js').then(({ grid }) => grid.focus()));
  await app.evaluate(({ clipboard }) => clipboard.writeText('BEFORE'));
  await menu(app, 'copy');
  await page.waitForTimeout(300);
  check('Edit → Copy in the tracker copies notes, not old page text', (await ev(() => !!window.msxtrack.app.clipTrack)) && (await app.evaluate(({ clipboard }) => clipboard.readText())) === 'BEFORE');

  // reading: a device or pipe named like a song is refused, at once
  fs.symlinkSync('/dev/zero', path.join(sub, 'zero.mtk'));
  await second(path.join(sub, 'zero.mtk'), sub);
  await page.waitForFunction(() => /not a file/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
  check('a .mtk that is a device is refused', /not a file/.test(await status(page)), await status(page));
  if (process.platform !== 'win32' && spawnSync('mkfifo', [path.join(sub, 'pipe.mtk')]).status === 0) {
    await second(path.join(sub, 'pipe.mtk'), sub);
    await page.waitForFunction(() => /pipe\.mtk[^]*not a file|not a file[^]*pipe\.mtk/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
    check('... and a pipe, without hanging', /not a file/.test(await status(page)), await status(page));
  }
  // saving: names and links
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(sub, '.mtk') });
  await menu(app, 'saveAs');
  await page.waitForTimeout(800);
  check('a name of just ".mtk" is saved as song.mtk', fs.existsSync(path.join(sub, 'song.mtk')) && !fs.existsSync(path.join(sub, '.mtk')));
  fs.symlinkSync(path.join(sub, 'made.mtk'), path.join(sub, 'dangling.mtk'));
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(sub, 'dangling.mtk') });
  await menu(app, 'saveAs');
  await page.waitForTimeout(800);
  check('Save onto a link to a file not there yet makes the file', fs.existsSync(path.join(sub, 'made.mtk')) && fs.lstatSync(path.join(sub, 'dangling.mtk')).isSymbolicLink(), await status(page));
  check('... and leaves no temporary file', !fs.readdirSync(sub).some((f) => f.endsWith('.tmp')), fs.readdirSync(sub).join(','));
  await app.evaluate(({ dialog }) => { const f = dialog.showSaveDialog; dialog.showSaveDialog = async (w, o) => { globalThis.lastSave = o; return { canceled: true }; }; });
  await ev(() => window.msxdesk.saveFile({ name: 'a​b؜c﻿ d\u0085', data: new Uint8Array(3), kind: 'mtk' }).catch(() => {}));
  check('invisible characters leave suggested names', path.basename((await app.evaluate(() => globalThis.lastSave))?.defaultPath || '') === 'abcd.mtk', (await app.evaluate(() => globalThis.lastSave))?.defaultPath);
  // a file changed elsewhere with the same time on disk (coarse file times) is noticed
  const coarse = path.join(sub, 'dangling.mtk');         // (the song's file now, through its link)
  await edit('COARSE');
  await saveNow();
  await page.waitForTimeout(300);
  const t = fs.statSync(coarse).mtime;
  fs.writeFileSync(coarse, Buffer.concat([fs.readFileSync(coarse), Buffer.from('ELSEWHERE')]));
  fs.utimesSync(coarse, t, t);
  await edit('COARSE2');
  await stub(app, 'showMessageBox', { response: 2 });
  await menu(app, 'save');
  for (let i = 0; i < 50 && !(await calls(app, 'showMessageBox')); i++) await page.waitForTimeout(100);
  await page.waitForTimeout(300);
  check('a change elsewhere is noticed with the same file time', (await calls(app, 'showMessageBox')) === 1 && fs.readFileSync(coarse).includes(Buffer.from('ELSEWHERE')),
    `${await calls(app, 'showMessageBox')} ${await status(page)} ${await ev(() => window.msxtrack.app.filePath)}`);
  // an edit made while a save is under way stays to be saved
  await app.evaluate(({ dialog }) => { dialog.showSaveDialog = () => new Promise((r) => { globalThis.saveAnswer = r; }); });
  await menu(app, 'saveAs');
  await page.waitForTimeout(300);
  await edit('DURING');
  await app.evaluate((_e, f) => globalThis.saveAnswer({ canceled: false, filePath: f }), path.join(sub, 'during.mtk'));
  await page.waitForTimeout(800);
  check('an edit made during a save keeps the song unsaved', fs.existsSync(path.join(sub, 'during.mtk')) && (await ev(() => window.msxtrack.app.saved)) === false, await status(page));
  // a full disk: the old file stays as it was, and the save says so (root: a small tmpfs)
  const small = path.join(tmp, 'small');
  fs.mkdirSync(small);
  if (process.getuid?.() === 0 && spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=64k', 'tmpfs', small]).status === 0) {
    const full = path.join(small, 'full.mtk');
    fs.writeFileSync(full, 'OLD SONG');
    fs.writeFileSync(path.join(small, 'filler'), Buffer.alloc(56 * 1024));
    await stub(app, 'showMessageBox', { response: 0 });
    await stub(app, 'showSaveDialog', { canceled: false, filePath: full });
    await ev(() => import('./js/core.js').then((m) => { const s = window.msxtrack.app.song; for (let p = 0; p < 40; p++) s.setCell(p, 0, 0, { note: 1, ins: 1 }); s.name = 'BIG'; m.songChanged(); }));
    await menu(app, 'saveAs');
    await page.waitForFunction(() => /Not saved/.test(document.getElementById('status').textContent), null, { timeout: 8000 }).catch(() => {});
    check('a full disk: the save fails and says so', /full/.test(await status(page)), await status(page));
    check('... the old file is as it was', fs.readFileSync(full, 'utf8') === 'OLD SONG');
    await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(small, 'new.mtk') });
    await menu(app, 'saveAs');
    await page.waitForTimeout(1000);
    check('... and a new file is not left half written', !fs.existsSync(path.join(small, 'new.mtk')) && fs.readdirSync(small).length === 2, fs.readdirSync(small).join(','));
    spawnSync('umount', [small]);
  } else console.log('(full disk: needs root for a small tmpfs, not checked)');

  // ---- round 4 ----
  // Export: closing the dialog (Escape) stops an MP3 being made
  await stub(app, 'showSaveDialog', { canceled: true });
  await page.click('#btn-export');
  await page.check('input[name=fmt][value=mp3]');
  await page.selectOption('#exp-loops', '3');
  await page.click('#exp-go');
  await page.waitForFunction(() => window.msxtrack.app.exporting, null, { timeout: 3000 }).catch(() => {});
  globalThis.wasExporting = await ev(() => !!window.msxtrack.app.exporting);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !window.msxtrack.app.exporting, null, { timeout: 8000 }).catch(() => {});
  check('Escape during an export stops it', (await calls(app, 'showSaveDialog')) === 0 && /stopped/i.test(await status(page)) && !(await ev(() => window.msxtrack.app.exporting)),
    `${globalThis.wasExporting} ${await calls(app, 'showSaveDialog')} ${await status(page)}`);
  // saving: the dialog answers the name it suggests, in this folder
  await stub(app, 'showMessageBox', { response: 0 });
  const r4 = path.join(tmp, 'r4');
  fs.mkdirSync(r4);
  await app.evaluate(({ dialog }, d) => { dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: `${d}/${o.defaultPath.split('/').pop()}` }); }, r4);
  const saveAs = (name, text = 'R4 SONG') => ev(([n, t]) => window.msxdesk.saveFile({ name: n, data: new TextEncoder().encode(t), kind: 'mtk' }).then(() => 'ok', (e) => e.message), [name, text]);
  const longName = `${'é'.repeat(124)}.mtk`;                    // 252 bytes
  fs.writeFileSync(path.join(r4, longName), 'OLD');
  // temporary files: one left by a crash two hours ago, and one of a save
  // under way (another computer's, say: its process number means nothing here)
  const dead = path.join(r4, '.msxtrack-4194399-1a2b3c.tmp'), live = path.join(r4, '.msxtrack-4194398-4d5e6f.tmp');
  fs.writeFileSync(dead, 'LEFT BY A CRASH');
  const old = new Date(Date.now() - 2 * 3600 * 1000);
  fs.utimesSync(dead, old, old);
  fs.writeFileSync(live, 'BUSY');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(r4, longName) });
  const longR = await saveAs('long');
  await app.evaluate(({ dialog }, d) => { dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: `${d}/${o.defaultPath.split('/').pop()}` }); }, r4);
  check('a file with a 252-byte name can be saved again', longR === 'ok' && fs.readFileSync(path.join(r4, longName), 'utf8') === 'R4 SONG', longR);
  check("... a temporary file left long ago is removed, a fresh one kept", !fs.existsSync(dead) && fs.existsSync(live), fs.readdirSync(r4).join(','));
  fs.rmSync(live);
  // a chain of links to a file not there yet
  fs.symlinkSync('l2.mtk', path.join(r4, 'l1.mtk'));
  fs.symlinkSync('chained.mtk', path.join(r4, 'l2.mtk'));
  const chainR = await saveAs('l1.mtk', 'CHAINED');
  check('Save onto a chain of links makes the file at its end', chainR === 'ok' && fs.lstatSync(path.join(r4, 'l2.mtk')).isSymbolicLink() && fs.readFileSync(path.join(r4, 'chained.mtk'), 'utf8') === 'CHAINED', chainR);
  // a link and its target saved at once
  fs.writeFileSync(path.join(r4, 'pair.mtk'), 'OLD');
  fs.symlinkSync('pair.mtk', path.join(r4, 'pair-link.mtk'));
  const both = await Promise.all([saveAs('pair.mtk', 'ONE'), saveAs('pair-link.mtk', 'TWO')]);
  // a relative link in a folder reached through a link: ".." goes up from
  // the real folder, as the system does
  fs.mkdirSync(path.join(r4, 'data', 'sub'), { recursive: true });
  fs.mkdirSync(path.join(r4, 'data', 'other'));
  fs.writeFileSync(path.join(r4, 'data', 'other', 'x.mtk'), 'REAL SONG');
  fs.symlinkSync('../other/x.mtk', path.join(r4, 'data', 'sub', 'x.mtk'));
  fs.symlinkSync(path.join(r4, 'data', 'sub'), path.join(r4, 'music'));
  fs.mkdirSync(path.join(r4, 'other'));
  fs.writeFileSync(path.join(r4, 'other', 'x.mtk'), 'UNRELATED');
  await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(r4, 'music', 'x.mtk') });
  const relR = await saveAs('x', 'THROUGH LINKS');
  check('Save through a relative link in a linked folder writes the song, not a file beside it',
    relR === 'ok' && fs.readFileSync(path.join(r4, 'data', 'other', 'x.mtk'), 'utf8') === 'THROUGH LINKS' && fs.readFileSync(path.join(r4, 'other', 'x.mtk'), 'utf8') === 'UNRELATED', relR);
  await app.evaluate(({ dialog }, d) => { dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: `${d}/${o.defaultPath.split('/').pop()}` }); }, r4);
  check('a link and its target saved at once both save', both.every((x) => x === 'ok') && fs.lstatSync(path.join(r4, 'pair-link.mtk')).isSymbolicLink(), both.join(' / '));
  check('... and leave no temporary file', !fs.readdirSync(r4).some((n) => n.endsWith('.tmp')), fs.readdirSync(r4).join(','));
  // extended attributes (tags, ACLs) stay on the file
  const xa = (op) => spawnSync('python3', ['-c', `import os,sys\nf=sys.argv[1]\n${op}`, path.join(r4, 'pair.mtk')], { encoding: 'utf8' });
  if (xa("os.setxattr(f,'user.msxtest',b'kept')").status === 0) {
    const xr = await saveAs('pair.mtk', 'THREE');
    const got = xa("print(os.getxattr(f,'user.msxtest').decode())").stdout.trim();
    check('a save keeps the extended attributes', xr === 'ok' && got === 'kept' && fs.readFileSync(path.join(r4, 'pair.mtk'), 'utf8') === 'THREE', `${xr} ${got}`);
  } else console.log('(extended attributes: not available here, not checked)');
  // the macOS way (the new file starts as a copy of the old one): a shorter
  // song leaves nothing of the longer one behind, and the mode stays
  await app.evaluate(() => { globalThis.cloneSaveForTest = true; });
  fs.writeFileSync(path.join(r4, 'pair.mtk'), 'A MUCH LONGER OLD SONG');
  fs.chmodSync(path.join(r4, 'pair.mtk'), 0o640);
  const cr = await saveAs('pair.mtk', 'SHORT');
  await app.evaluate(() => { globalThis.cloneSaveForTest = false; });
  check('a save over a copy of the old file (macOS) writes just the new song and keeps the mode',
    cr === 'ok' && fs.readFileSync(path.join(r4, 'pair.mtk'), 'utf8') === 'SHORT' && (fs.statSync(path.join(r4, 'pair.mtk')).mode & 0o777) === 0o640
    && !fs.readdirSync(r4).some((n) => n.endsWith('.tmp')), `${cr} ${fs.readFileSync(path.join(r4, 'pair.mtk'), 'utf8')}`);
  // a very long name from the page is trimmed at once
  await stub(app, 'showSaveDialog', { canceled: true });
  const t0 = Date.now();
  await ev(() => window.msxdesk.saveFile({ name: 'é'.repeat(200000), data: new Uint8Array(3), kind: 'mtk' }).catch(() => {}));
  check('a very long suggested name does not hold the program up', Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  // a song over 64 MB is not saved (it could not be opened again)
  const bigR = await ev(() => window.msxdesk.writeFile('/nowhere/big.mtk', new Uint8Array(64 * 1024 * 1024 + 1)).then(() => 'saved', (e) => e.message));
  check('a song over 64 MB is refused', /too big/.test(bigR), bigR);
  // links from the page open in the browser only after a click or a key
  await app.evaluate(() => { globalThis.opened = []; globalThis.openOutsideHook = (u) => { globalThis.opened.push(u); }; });
  // started by Steam: links go out without Steam's overlay and runtime libraries
  const steamEnv = await app.evaluate(() => {
    const keep = { ...process.env };
    Object.assign(process.env, { SteamAppId: '480', LD_PRELOAD: '/steam/gameoverlayrenderer.so', LD_LIBRARY_PATH: '/steam/runtime/lib', SYSTEM_LD_LIBRARY_PATH: '', PATH: '/steam/runtime/bin:/usr/bin', SYSTEM_PATH: '/usr/bin:/bin' });
    const e = globalThis.outsideEnv();
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
    return { pre: e.LD_PRELOAD ?? null, lib: e.LD_LIBRARY_PATH ?? null, path: e.PATH };
  });
  check('started by Steam, links open with the system\'s own environment', steamEnv.pre === null && steamEnv.lib === null && steamEnv.path === '/usr/bin:/bin', JSON.stringify(steamEnv));
  const steam2 = await app.evaluate(() => {
    const keep = { ...process.env };
    // the container runtime: no SYSTEM_* (PATH stays), and a preload of the user's own
    Object.assign(process.env, { SteamAppId: '480', LD_PRELOAD: '/home/me/libmine.so:/steam/ubuntu12_64/gameoverlayrenderer.so', PATH: '/usr/bin:/bin' });
    delete process.env.SYSTEM_PATH; delete process.env.SYSTEM_LD_LIBRARY_PATH;
    const e = globalThis.outsideEnv();
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k];
    Object.assign(process.env, keep);
    return { pre: e.LD_PRELOAD ?? null, path: e.PATH, portal: globalThis.portalArgs("https://example.org/a'b\\c"), folder: globalThis.fileManagerArgs("/tmp/it's here") };
  });
  check('... only Steam\'s overlay is taken out of LD_PRELOAD, and PATH stays without SYSTEM_PATH', steam2.pre === '/home/me/libmine.so' && steam2.path === '/usr/bin:/bin', JSON.stringify(steam2));
  check('... links go to the desktop portal as a quoted string', steam2.portal.at(-2) === "'https://example.org/a\\'b\\\\c'" && steam2.portal.at(-1) === '{}', JSON.stringify(steam2.portal));
  check('... folders go to the file manager\'s D-Bus service as a file: URL', steam2.folder.includes('org.freedesktop.FileManager1.ShowFolders') && steam2.folder.at(-2) === "['file:///tmp/it\\'s%20here']" && steam2.folder.at(-1) === "''", JSON.stringify(steam2.folder));
  await page.waitForTimeout(1200);
  await ev(() => { window.open('https://example.com/none'); });
  await page.mouse.click(5, 890);
  await ev(() => { window.open('https://example.com/clicked'); window.open('https://example.com/again'); });
  await page.waitForTimeout(1100);
  await page.mouse.click(5, 890);
  await ev(() => { for (const u of ['http://127.0.0.1:8080/', 'https://user:pw@example.com/', 'http://localhost./', 'http://router/', 'http://nas.lan/', 'http://printer.local./', 'http://100.64.0.1/']) window.open(u); });
  await page.waitForTimeout(300);
  const opened = await app.evaluate(() => globalThis.opened);
  check('the page opens a web link only after a click, one at a time, not local or with a password', JSON.stringify(opened) === '["https://example.com/clicked"]', JSON.stringify(opened));

  // (from here: "Save the changes?" is answered Don't Save)
  await stub(app, 'showMessageBox', { response: 1 });
  await ev(() => { window.msxtrack.app.saved = true; });

  // the window stays on its own address (not a look-alike such as
  // msxtrack://studio.evil). Last: Playwright keeps waiting for the blocked
  // navigation, so this asks the main process.
  await ev(() => { location.href = 'msxtrack://studio.evil/index.html'; }).catch(() => {});
  await page.waitForTimeout(800);
  const where = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript('location.href + " " + typeof window.msxdesk.saveFile'));
  check('the window cannot go to a look-alike address', where === 'msxtrack://studio/index.html function', where);
  // ... and after that refused navigation it still opens songs from outside
  // and asks before closing with changes
  await second(path.join(sub, 'other.mtk'), sub);
  await new Promise((r) => setTimeout(r, 1500));
  const after = await inPage('document.title');
  check('... and still opens songs from outside', after.startsWith('other.mtk'), after);
  await inPage(`import('./js/core.js').then((m) => { window.msxtrack.app.song.name = 'AT THE END'; m.songChanged(); })`);
  await app.evaluate(({ dialog }) => { globalThis.asked = 0; dialog.showMessageBox = async () => { globalThis.asked++; return { response: 2 }; }; });
  await closeWin(app);
  await new Promise((r) => setTimeout(r, 1000));
  check('... and asks before closing with changes', (await app.evaluate(() => globalThis.asked)) === 1 && (await windows(app)) === 1);
  // the system ends the program (SIGTERM, logging out): no question; the
  // changes come back at the next start
  const proc = app.process();
  const ended = new Promise((r) => proc.once('exit', () => r(true)));
  proc.kill('SIGTERM');
  check('SIGTERM ends the program without a question', await Promise.race([ended, new Promise((r) => setTimeout(() => r(false), 8000))]));
  await app.close().catch(() => {});
  ({ app, page, errors } = await launch());
  await page.waitForTimeout(800);
  check('... and the changes come back at the next start', (await page.title()).startsWith('• other.mtk') && (await ev(() => window.msxtrack.app.song.name)) === 'AT THE END', await page.title());
  await app.evaluate(({ dialog, BrowserWindow }) => {
    dialog.showMessageBox = async () => ({ response: 1 });
    BrowserWindow.getAllWindows()[0].setBounds({ x: 40, y: 30, width: 1100, height: 700 });
  });
  await page.waitForTimeout(300);
  await app.close().catch(() => {});
  // the next start: the window's size is kept; the state file may not make
  // the page open anything but songs
  const stateFile = path.join(tmp, 'profile', 'desktop-state.json');
  const secret = path.join(tmp, 'secret.txt');
  fs.writeFileSync(secret, 'SECRET');
  const st = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  st.files[secret] = { mtimeMs: fs.statSync(secret).mtimeMs, hash: null };
  fs.writeFileSync(stateFile, JSON.stringify(st));
  ({ app, page, errors } = await launch());
  await page.waitForTimeout(800);
  const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds());
  check('the window keeps its size between runs', bounds.width === 1100 && bounds.height === 700, JSON.stringify(bounds));
  check('the state file cannot hand the page another file', (await ev((p) => window.msxdesk.lastFile(p, false).then((f) => f, (e) => e.message), secret)) === null);
  // a hung page does not keep the program running when the system ends it (SIGHUP)
  await ev(() => { setTimeout(() => { for (;;); }, 50); });
  await page.waitForTimeout(500);
  const proc2 = app.process();
  const t1 = Date.now();
  const gone2 = new Promise((r) => proc2.once('exit', () => r(true)));
  proc2.kill('SIGHUP');
  check('SIGHUP with a hung page still ends the program', await Promise.race([gone2, new Promise((r) => setTimeout(() => r(false), 20000))]), `${Date.now() - t1} ms`);
  await app.close().catch(() => {});

  // Linux: an XDG_CONFIG_HOME that can't be used (relative, under /proc, not
  // writable) falls back to ~/.config instead of stopping or hanging; a good
  // one is kept
  if (process.platform === 'linux') {
    const good = path.join(tmp, 'xdg');
    for (const [x, want] of [['rel/config', null], ['/proc/nope/config', null], [good, good]]) {
      const t0 = Date.now();
      const a = await Promise.race([
        electron.launch({ executablePath: exe ? path.resolve(exe) : require('electron'), args: baseArgs(), cwd: __dirname, env: { ...process.env, XDG_CONFIG_HOME: x } }),
        new Promise((r) => setTimeout(() => r(null), 30000)),
      ]);
      if (!a) { check(`XDG_CONFIG_HOME=${x}: the program starts`, false, 'no start in 30 s'); continue; }
      const got = await a.evaluate(({ app: ap }) => ({ env: process.env.XDG_CONFIG_HOME ?? null, appData: ap.getPath('appData'), userData: ap.getPath('userData') }));
      const ok = want ? got.env === want && got.appData === want : got.env === null && got.appData === path.join(os.homedir(), '.config');
      check(`XDG_CONFIG_HOME=${x}: ${want ? 'kept' : 'the program starts with ~/.config'}, the --user-data-dir profile stays`, ok && got.userData === path.join(tmp, 'profile'), `${JSON.stringify(got)} ${Date.now() - t0} ms`);
      await a.close().catch(() => {});
    }
    // the program was called Polychip: an existing Polychip settings folder
    // (settings, autosave, recent song) stays in use; a new user gets Chipweaver
    for (const [dir, had, want] of [['xdg-old', 'Polychip', 'Polychip'], ['xdg-new', null, 'Chipweaver']]) {
      const x = path.join(tmp, dir);
      fs.mkdirSync(had ? path.join(x, had) : x, { recursive: true });
      const a = await Promise.race([
        electron.launch({ executablePath: exe ? path.resolve(exe) : require('electron'), args: baseArgs().filter((s) => !s.startsWith('--user-data-dir')), cwd: __dirname, env: { ...process.env, XDG_CONFIG_HOME: x } }),
        new Promise((r) => setTimeout(() => r(null), 30000)),
      ]);
      if (!a) { check(`settings folder ${want}: the program starts`, false, 'no start in 30 s'); continue; }
      const got = await a.evaluate(({ app: ap }) => ap.getPath('userData'));
      check(`settings folder: ${had ? 'an existing Polychip folder stays in use' : 'a new user gets the Chipweaver folder'}`, got === path.join(x, want), got);
      await a.close().catch(() => {});
    }
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
