// MSXTRACK Studio as a desktop program: the web Studio (../web) in an
// Electron window, with native file dialogs, a menu and "save changes?" on
// close. The page talks to this file only through preload.cjs.
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const IS_MAC = process.platform === 'darwin';

const SCHEME = 'msxtrack';
const ORIGIN = `${SCHEME}://studio`;
// the packaged app has a copy of web/ next to this file; when run from the
// repository, it uses ../web directly (not a copy left by a build)
const WEB = app.isPackaged || !fs.existsSync(path.join(__dirname, '..', 'web', 'index.html'))
  ? path.join(__dirname, 'web') : path.join(__dirname, '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wav': 'audio/wav', '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};
// the page only loads its own files: no other sites, frames or plugins
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
  + "media-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; "
  + "frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

// the export formats the page may save, and their dialog filters
const KINDS = Object.freeze(Object.assign(Object.create(null), {
  mtk: 'MSXTRACK song', mid: 'MIDI file', vgm: 'VGM file', rom: 'MSX cartridge', wav: 'WAV audio', mp3: 'MP3 audio',
}));
const isKind = (k) => typeof k === 'string' && Object.hasOwn(KINDS, k);

// a packaged build does not take debugging switches (Node's are off by fuses).
// Chromium takes them with one dash or two, so both spellings are checked,
// and Chromium's own list too. The test build (npm run dist:test) is driven
// by Playwright through them.
const TEST_BUILD = (() => { try { return require('./package.json').testBuild === true; } catch { return false; } })();
const DEBUG_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-debugging-io-pipes',
  'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-port', 'inspect-publish-uid', 'js-flags', 'auto-open-devtools-for-tabs'];
const debugSwitch = () => process.argv.slice(1).some((a) => {
  const m = /^--?([a-z0-9-]+)/i.exec(a);
  return m && DEBUG_SWITCHES.includes(m[1].toLowerCase());
}) || DEBUG_SWITCHES.some((s) => app.commandLine.hasSwitch(s));
if (app.isPackaged && !TEST_BUILD && debugSwitch()) {
  process.stderr.write('MSXTRACK Studio: debugging switches are not available in this build\n');
  app.exit(1);
  process.exit(1);
}

// a secure, standard scheme: ES modules, fetch() and the AudioWorklet work
// as on a web server, and localStorage (the autosave) is kept between runs
protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
}]);

// only one copy runs: opening another song file hands it to the open window
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null;
let pageReady = false;
let allowClose = false;
let closing = false;                 // a close request is with the page
let closeTimer = 0;
let hung = false;
const pending = [];                 // files to open once the page is ready
const notices = [];                 // messages for the page once it is ready
const known = new Map();            // file → its time on disk when last opened or saved here
const allowed = new Set();          // files the user chose: the only ones the page may read or overwrite

// ---- what is kept between runs: the folder of the dialogs, and the song file
// the window had (with its time on disk, to notice changes made elsewhere) ----
const STATE = path.join(app.getPath('userData'), 'desktop-state.json');
let state = { lastDir: null, current: null };
try { state = { ...state, ...JSON.parse(fs.readFileSync(STATE, 'utf8')) }; } catch { /* first run */ }
const saveState = () => { try { fs.writeFileSync(STATE, JSON.stringify(state)); } catch { /* not important */ } };
const startDir = () => {
  for (const d of [state.lastDir, app.getPath('documents'), app.getPath('home')]) if (d && fs.existsSync(d)) return d;
  return process.cwd();
};
const remember = (p) => { state.lastDir = path.dirname(p); saveState(); };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };

// ---- song files given on the command line: paths (relative to where the
// program was started) or file:// URIs, as file managers pass them ----
const SONG_EXT = /\.(mtk|mid|midi|rmi)$/i;
// returns the song files, and messages for what can't be opened
function songArgs(argv, cwd) {
  const out = [], bad = [];
  // (run from the repository, the program's folder is one of them: folders are skipped)
  for (const a of argv.slice(1)) {
    if (!a || a.startsWith('-')) continue;
    let p = a;
    if (/^file:/i.test(a)) {
      try { p = fileURLToPath(a); } catch { bad.push(`${a} is not a file on this computer`); continue; }
    } else if (/^[a-z][a-z0-9+.-]+:\/\//i.test(a)) { bad.push(`Only files on this computer can be opened (${a.slice(0, 80)})`); continue; }
    p = path.resolve(cwd || process.cwd(), p);
    if (SONG_EXT.test(p)) out.push(p);
    else if (fs.existsSync(p) && !fs.statSync(p).isDirectory()) bad.push(`${path.basename(p)} is not a song (.mtk) or MIDI file`);
  }
  return { out, bad };
}

function raise() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function notice(text) {
  if (pageReady && win) win.webContents.send('notice', text); else notices.push(text);
}

function openPaths({ out: list, bad }) {
  if (!list.length && bad.length) notice(bad[0]);
  if (list.length) {
    const p = list[0];
    allowed.add(p);
    if (pageReady && win) win.webContents.send('open-path', p, list.length - 1);
    else pending.push([p, list.length - 1]);
  }
  raise();
}

app.on('second-instance', (_e, argv, workingDirectory) => openPaths(songArgs(argv, workingDirectory)));
app.on('open-file', (e, p) => { e.preventDefault(); openPaths({ out: [p], bad: [] }); });     // macOS: double-click or drop on the icon

function serve() {
  protocol.handle(SCHEME, async (req) => {
    const url = new URL(req.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(WEB, rel));
    if (url.host !== 'studio' || (file !== WEB && !file.startsWith(WEB + path.sep))) return new Response('Not found', { status: 404 });
    try {
      const data = await fs.promises.readFile(file);
      const ext = path.extname(file).toLowerCase();
      const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
      if (ext === '.html') headers['content-security-policy'] = CSP;
      return new Response(data, { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

// the page's own address: exactly msxtrack://studio (not a look-alike such as
// msxtrack://studio.example)
// (URL.origin is "null" for schemes Node does not know, so compare the parts)
const ours = (url) => {
  try { const u = new URL(url); return u.protocol === `${SCHEME}:` && u.host === 'studio' && !u.username && !u.password; } catch { return false; }
};

function permissions() {
  // nothing is downloaded (the page saves through the Save dialog)
  session.defaultSession.on('will-download', (e) => e.preventDefault());
  // MIDI keyboards (Chromium asks for "midiSysex" too, even without sysex)
  // and writing the clipboard (the SFX tester's Copy); nothing else
  const OK = new Set(['midi', 'midiSysex', 'clipboard-sanitized-write']);
  const ok = (wc, p, url) => OK.has(p) && (!url || ours(url));
  session.defaultSession.setPermissionRequestHandler((wc, p, cb, details) => cb(ok(wc, p, details?.requestingUrl)));
  session.defaultSession.setPermissionCheckHandler((wc, p, origin) => ok(wc, p, origin));
  // no spell checker: it would download a dictionary from the internet
  session.defaultSession.setSpellCheckerEnabled(false);
  session.defaultSession.setSpellCheckerLanguages?.([]);
}

const send = (cmd) => () => win?.webContents.send('menu', cmd);
function menu() {
  const mac = process.platform === 'darwin';
  const template = [
    ...(mac ? [{ role: 'appMenu' }] : []),
    {
      label: '&File',
      submenu: [
        { label: 'New', accelerator: 'CmdOrCtrl+N', click: send('new') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: send('open') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: send('saveAs') },
        { label: 'Export…', accelerator: 'CmdOrCtrl+E', click: send('export') },
        { type: 'separator' },
        mac ? { role: 'close' } : { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: '&Edit',
      // the page decides: a text field's own command, or the tracker's and
      // the piano roll's (their notes)
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: send('undo') },
        { label: 'Redo', accelerator: mac ? 'Cmd+Shift+Z' : 'Ctrl+Y', click: send('redo') },
        { type: 'separator' },
        { label: 'Cut', accelerator: 'CmdOrCtrl+X', click: send('cut') },
        { label: 'Copy', accelerator: 'CmdOrCtrl+C', click: send('copy') },
        { label: 'Paste', accelerator: 'CmdOrCtrl+V', click: send('paste') },
        { label: 'Select All', accelerator: 'CmdOrCtrl+A', click: send('selectAll') },
      ],
    },
    {
      label: '&View',
      submenu: [
        // (Ctrl+= and the keypad's + and − also zoom: see keyGuard)
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]),
      ],
    },
    {
      label: '&Help',
      submenu: [
        { label: 'MSXTRACK Help', accelerator: 'F1', click: send('help') },
        { label: 'Project page', click: () => shell.openExternal('https://github.com/dayokun1991-collab/msxtrack') },
        { type: 'separator' },
        { label: 'About MSXTRACK Studio', click: about },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function about() {
  dialog.showMessageBox(win, {
    type: 'info', title: 'About MSXTRACK Studio', message: `MSXTRACK Studio ${app.getVersion()}`,
    detail: 'A music tracker for the MSX sound chips (AY-3-8910 PSG and Konami SCC).\n\n'
      + `Electron ${process.versions.electron}, Chromium ${process.versions.chrome}.\n`
      + 'MP3 export: lamejs 1.2.1, under the GNU LGPL.\n'
      + 'The licenses are in the "licenses" folder of the program.',
    buttons: ['OK', 'Licenses'],
  }).then((r) => {
    if (r.response !== 1) return;
    const dir = app.isPackaged ? path.join(process.resourcesPath, 'licenses') : path.join(__dirname, 'licenses');
    shell.openPath(dir);
  });
}

// Alt+key combinations (Alt+↑ transposes in the tracker) must not leave the
// keyboard on the menu bar, as a lone Alt does; nor a tap of Alt while a note
// key is held (its key-up would go to the menu bar: a stuck note). Keys
// pressed with Alt (Alt+F opens the File menu, which takes their key-up) are
// not counted as held. Also: Ctrl+= and the keypad's Ctrl++ / Ctrl+− zoom.
function keyGuard(wc) {
  const down = new Set();
  let combined = false;
  wc.on('before-input-event', (e, input) => {
    const isAlt = input.key === 'Alt' || input.code === 'AltLeft' || input.code === 'AltRight';
    if (input.type === 'keyDown' && input.control && !input.alt && !input.meta) {
      const z = input.key === '=' || input.code === 'NumpadAdd' ? 0.5 : input.code === 'NumpadSubtract' ? -0.5 : 0;
      if (z) { e.preventDefault(); wc.setZoomLevel(Math.max(-8, Math.min(9, wc.getZoomLevel() + z))); return; }
    }
    if (input.type === 'keyDown') {
      if (isAlt) { if (!input.isAutoRepeat) combined = down.size > 0; } else if (input.alt) combined = true; else down.add(input.code);
    } else if (input.type === 'keyUp') {
      if (isAlt) {
        if (combined || down.size) e.preventDefault();
        combined = false;
      } else down.delete(input.code);
    }
  });
  wc.on('blur', () => { down.clear(); combined = false; });
}

function editableMenu(wc) {
  // right-click in a text field: Cut, Copy, Paste, Select All
  wc.on('context-menu', (_e, p) => {
    if (!p.isEditable && !p.selectionText) return;
    const f = p.editFlags;
    Menu.buildFromTemplate(p.isEditable ? [
      { role: 'undo', enabled: f.canUndo }, { role: 'redo', enabled: f.canRedo, accelerator: IS_MAC ? 'Cmd+Shift+Z' : 'Ctrl+Y' }, { type: 'separator' },
      { role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste },
      { type: 'separator' }, { role: 'selectAll', enabled: f.canSelectAll },
    ] : [{ role: 'copy', enabled: f.canCopy }]).popup({ window: win });
  });
}

function crashed(details) {
  pageReady = false;
  closing = false;
  hung = false;
  if (!win || win.isDestroyed()) return;
  dialog.showMessageBox(win, {
    type: 'error', buttons: ['Reload', 'Quit'], defaultId: 0, cancelId: 1,
    message: 'MSXTRACK Studio stopped working',
    detail: `Reload brings back the song as it was autosaved a moment ago.${details?.reason ? ` (${details.reason})` : ''}`,
  }).then((r) => {
    if (!win || win.isDestroyed()) return;
    if (r.response === 0) win.webContents.reload(); else { allowClose = true; win.close(); }
  });
}

// the page did not take the close request (it hangs, or is busy for long):
// offer to close anyway
async function notAnswering() {
  if (!closing || !win || win.isDestroyed()) return;
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Close Anyway', 'Wait'], defaultId: 1, cancelId: 1,
    message: 'MSXTRACK Studio is not responding',
    detail: 'Closing it now loses the changes made since the last autosave (a few seconds).',
  });
  if (!closing || !win || win.isDestroyed()) return;   // the page answered meanwhile
  // (close() would wait for the page's unload handlers: destroy() does not)
  if (r.response === 0) { allowClose = true; win.destroy(); } else closing = false;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    backgroundColor: '#1e2226', show: false, title: 'MSXTRACK Studio',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      autoplayPolicy: 'no-user-gesture-required', spellcheck: false,
    },
  });
  const wc = win.webContents;
  win.once('ready-to-show', () => win.show());
  // stay on the Studio: links to the web open in the browser
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => { if (!ours(url)) e.preventDefault(); });
  wc.on('will-frame-navigate', (e) => { if (!ours(e.url)) e.preventDefault(); });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) { pageReady = false; hung = false; } });
  wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') crashed(d); });
  wc.on('unresponsive', () => { hung = true; });
  wc.on('responsive', () => { hung = false; });
  keyGuard(wc);
  editableMenu(wc);
  // closing: the page asks to save changes first, then calls close(); a page
  // that has crashed, hangs or does not answer does not keep the window open
  win.on('close', (e) => {
    if (allowClose || !pageReady || wc.isCrashed()) return;
    e.preventDefault();
    if (closing) { raise(); return; }       // its question is already up
    // Chromium found the page hung: ask at once (it could not answer)
    if (hung) { closing = true; notAnswering(); return; }
    closing = true;
    wc.send('close-request');
    clearTimeout(closeTimer);
    closeTimer = setTimeout(notAnswering, 3000);
  });
  win.on('closed', () => { win = null; });
  win.loadURL(`${ORIGIN}/index.html`);
}

// ---- what the page may ask for (preload.cjs) ----
// handlers answer { ok } or { error: a message for people }
const fromPage = (e) => !!win && e.sender === win.webContents && !!e.senderFrame && !e.senderFrame.parent && ours(e.senderFrame.url);
const handle = (name, fn) => ipcMain.handle(name, async (e, ...a) => {
  if (!fromPage(e)) return { error: 'Not allowed' };
  try { return { ok: await fn(...a) }; } catch (err) { return { error: friendly(err) }; }
});
function friendly(err) {
  const where = err.path ? ` (${path.basename(err.path)})` : '';
  const text = {
    ENOENT: 'the file or its folder does not exist', EACCES: 'no permission to use that file or folder',
    EPERM: 'no permission to use that file or folder', EISDIR: 'that is a folder, not a file',
    ENOTDIR: 'a part of the path is not a folder', ENAMETOOLONG: 'the file name is too long',
    ENOSPC: 'the disk is full', EROFS: 'the disk is read-only', EBUSY: 'the file is in use',
    EEXIST: 'the file already exists', EMFILE: 'too many open files', EROFILE: 'the file is read-only',
  }[err.code];
  return text ? `${text[0].toUpperCase()}${text.slice(1)}${where}` : (err.message || String(err));
}
const MAX_READ = 64 * 1024 * 1024;
async function fileResult(p) {
  const st = await fs.promises.stat(p);
  if (st.isDirectory()) throw Object.assign(new Error('folder'), { code: 'EISDIR', path: p });
  if (st.size > MAX_READ) throw new Error(`${path.basename(p)} is too big (over 64 MB)`);
  known.set(p, st.mtimeMs);
  return { path: p, name: path.basename(p), data: await fs.promises.readFile(p) };
}
// Write into the file itself (through a symlink to its target, keeping its
// permissions, owner and hard links, in a folder that is read-only), one save
// of a file at a time. A read-only file is not replaced. If the write fails
// part way (a full disk), the old contents are put back.
const writing = new Map();
function writeSong(p, data) {
  const job = (writing.get(p) || Promise.resolve()).catch(() => {}).then(() => writeInPlace(p, Buffer.from(data)));
  writing.set(p, job);
  job.finally(() => { if (writing.get(p) === job) writing.delete(p); }).catch(() => {});
  return job;
}
async function writeInPlace(p, buf) {
  let old = null;
  try { old = await fs.promises.readFile(p); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  if (old) {
    const st = await fs.promises.stat(p);
    if (!(st.mode & 0o222)) throw Object.assign(new Error('read-only'), { code: 'EROFILE', path: p });
    await fs.promises.access(p, fs.constants.W_OK);
  }
  const fh = await fs.promises.open(p, old ? 'r+' : 'wx');
  try {
    try {
      await fh.write(buf, 0, buf.length, 0);
      await fh.truncate(buf.length);
      await fh.sync();
    } catch (err) {
      if (old) await fh.write(old, 0, old.length, 0).then(() => fh.truncate(old.length)).catch(() => {});
      throw Object.assign(err, { path: p });
    }
  } finally { await fh.close(); }
  if (!old && buf.length === 0) await fs.promises.rm(p, { force: true });
  known.set(p, mtime(p));
  // the autosave (localStorage) goes to disk with it
  session.defaultSession.flushStorageData();
}
const setCurrent = (p) => { state.current = p ? { path: p, mtimeMs: mtime(p) } : null; saveState(); };

handle('open-file', async () => {
  const r = await dialog.showOpenDialog(win, {
    defaultPath: startDir(),
    // (GTK's filters tell upper from lower case)
    filters: [{ name: 'Songs and MIDI files', extensions: ['mtk', 'MTK', 'Mtk', 'mid', 'MID', 'Mid', 'midi', 'MIDI', 'rmi', 'RMI'] }, { name: 'All files', extensions: ['*'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  remember(p);
  allowed.add(p);
  return fileResult(p);
});

handle('read-file', async (p) => {
  if (typeof p !== 'string' || !allowed.has(p)) throw new Error('That file was not opened here');
  return fileResult(p);
});

// the Save dialog: the program, not the page, decides the folder and the
// filter; the page only suggests a file name. A name that does not end in the
// format's extension gets it ("Mr. Blue" → "Mr. Blue.mtk"). Replacing a file
// is asked here: the Linux dialogs may not ask, and they never see the
// extension added afterwards.
const NAME_JUNK = /[\0-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;   // control and text-direction characters
async function saveDialog(name, kind, dir = null) {
  const ext = isKind(kind) ? kind : 'mtk';
  const withExt = (n) => (n.toLowerCase().endsWith(`.${ext}`) ? n : `${n}.${ext}`);
  let base = path.basename(String(name || '')).replace(NAME_JUNK, '').trim();
  base = withExt(base.replace(new RegExp(`\\.${ext}$`, 'i'), '') || 'song');
  for (;;) {
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(dir && fs.existsSync(dir) ? dir : startDir(), base),
      filters: [{ name: KINDS[ext], extensions: [ext] }],
      properties: ['createDirectory', ...(IS_MAC || process.platform === 'win32' ? ['showOverwriteConfirmation'] : [])],
    });
    if (r.canceled || !r.filePath) return null;
    const p = path.join(path.dirname(r.filePath), withExt(path.basename(r.filePath)));
    remember(p);
    const native = (IS_MAC || process.platform === 'win32') && p === r.filePath;   // that dialog asked already
    if (!native && fs.existsSync(p)) {
      if (fs.statSync(p).isDirectory()) throw Object.assign(new Error('folder'), { code: 'EISDIR', path: p });
      const q = await dialog.showMessageBox(win, {
        type: 'warning', buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
        message: `"${path.basename(p)}" already exists. Replace it?`,
        detail: `The file in "${path.basename(path.dirname(p)) || path.dirname(p)}" is overwritten with this one.`,
      });
      if (q.response !== 0) { dir = path.dirname(p); base = path.basename(p); continue; }   // back to the dialog
    }
    return p;
  }
}

handle('save-file', async ({ name, data, kind } = {}) => {
  if (!(data instanceof Uint8Array)) throw new Error('Nothing to save');
  const p = await saveDialog(name, kind);
  if (!p) return null;
  await writeSong(p, data);
  if (kind === 'mtk') { allowed.add(p); setCurrent(p); }
  return p;
});

// Save into the song's own file. One the user has not picked in this run goes
// through the Save dialog (in its folder); one another program changed since
// it was opened or saved here is not replaced without asking.
handle('write-file', async (p, data) => {
  if (!(data instanceof Uint8Array)) throw new Error('Nothing to save');
  if (typeof p !== 'string' || !allowed.has(p)) {
    const ok = typeof p === 'string' && path.isAbsolute(p) && /\.mtk$/i.test(p);
    p = await saveDialog(ok ? path.basename(p) : 'song.mtk', 'mtk', ok ? path.dirname(p) : null);
    if (!p) return null;
    allowed.add(p);
  } else if (known.has(p) && fs.existsSync(p) && Math.abs(mtime(p) - known.get(p)) > 1) {
    const q = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Replace', 'Save As…', 'Cancel'], defaultId: 2, cancelId: 2,
      message: `"${path.basename(p)}" was changed by another program since you opened it here.`,
      detail: 'Replace it with the song in this window, or save the song as another file?',
    });
    if (q.response === 2) return null;
    if (q.response === 1) {
      p = await saveDialog(path.basename(p), 'mtk', path.dirname(p));
      if (!p) return null;
      allowed.add(p);
    }
  }
  await writeSong(p, data);
  setCurrent(p);
  return p;
});

// the song now in the window: a file the user chose, or none (a file it may
// not write keeps what is known about it)
handle('set-current', (p) => {
  if (p === null) setCurrent(null);
  else if (typeof p === 'string' && allowed.has(p)) setCurrent(p);
});

// after a restart: the song file the window had, as it is on disk now.
// changed: changed on disk since it was saved or opened here. With unsaved
// changes in the window, such a file is not overwritten without the Save
// dialog; otherwise the page opens the file as it is now.
handle('last-file', async (p, unsaved) => {
  const c = state.current;
  if (!c || c.path !== p || !fs.existsSync(p)) return null;
  const changed = Math.abs(mtime(p) - c.mtimeMs) > 1;
  const f = await fileResult(p);
  if (!unsaved || !changed) allowed.add(p);
  if (unsaved && changed) known.set(p, c.mtimeMs);    // a later Save asks before replacing it
  return { ...f, changed };
});

// a file dropped on the window (the path comes from the dropped File itself)
handle('dropped', async (p) => {
  if (typeof p !== 'string' || !path.isAbsolute(p) || !SONG_EXT.test(p)) throw new Error('Only .mtk songs and MIDI files can be opened');
  allowed.add(p);
  remember(p);
  return fileResult(p);
});

handle('ask-save', async (name) => {
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2,
    message: `Save the changes to ${String(name).slice(0, 200)}?`, detail: 'Your changes are lost if you don\'t save them.',
  });
  return ['save', 'discard', 'cancel'][r.response];
});

handle('confirm', async (message, ok) => {
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: [String(ok || 'OK').slice(0, 40), 'Cancel'], defaultId: 0, cancelId: 1, message: String(message).slice(0, 500),
  });
  return r.response === 0;
});

handle('edit', (cmd) => {
  if (['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].includes(cmd)) win.webContents[cmd]();
});

handle('ready', () => {
  pageReady = true;
  closing = false;
  while (notices.length) win.webContents.send('notice', notices.shift());
  while (pending.length) win.webContents.send('open-path', ...pending.shift());
});

// the page's autosave (localStorage) to disk now, at most every 300 ms
let flushTimer = 0, flushedAt = 0;
handle('flush', () => {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = 0; flushedAt = Date.now(); session.defaultSession.flushStorageData(); },
    Math.max(100, 300 - (Date.now() - flushedAt)));   // (after the storage write has reached this process)
});

handle('close-ack', () => { clearTimeout(closeTimer); });
handle('close-cancelled', () => { clearTimeout(closeTimer); closing = false; });
handle('close', () => { clearTimeout(closeTimer); allowClose = true; win?.close(); });

app.whenReady().then(() => {
  serve();
  permissions();
  menu();
  openPaths(songArgs(process.argv, process.cwd()));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
