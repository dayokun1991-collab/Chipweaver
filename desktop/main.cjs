// Chipweaver as a desktop program: the web Studio (../web) in an
// Electron window, with native file dialogs, a menu and "save changes?" on
// close. The page talks to this file only through preload.cjs.
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, screen, session, shell } = require('electron');
const { execFile, spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const IS_MAC = process.platform === 'darwin';

const SCHEME = 'msxtrack';
const ORIGIN = `${SCHEME}://studio`;
// the packaged app has a copy of web/ next to this file; when run from the
// repository, it uses ../web directly (not a copy left by a build)
// packaged: also a copy of the program renamed "electron" (which Electron
// does not count as packaged), as long as this file is inside app.asar
const PACKAGED = app.isPackaged || __dirname.split(path.sep).includes('app.asar');
const WEB = PACKAGED || !fs.existsSync(path.join(__dirname, '..', 'web', 'index.html'))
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
  mtk: 'MSXTRACK song', ptk: 'PC Engine song', fmk: 'MSX-MUSIC song', ntk: 'NES song', gtk: 'Game Boy song', stk: 'Master System song',
  mdk: 'Mega Drive song', ngk: 'Neo Geo song', sbk: 'Sound Blaster song', ztk: 'ZX Spectrum song', ctk: 'Amstrad CPC song', atk: 'Atari ST song', mid: 'MIDI file', vgm: 'VGM file', rom: 'MSX cartridge', wav: 'WAV audio', mp3: 'MP3 audio',
}));
const isKind = (k) => typeof k === 'string' && Object.hasOwn(KINDS, k);
// the song files of the Studio's systems (web/js/systems/*.js fileExt; KINDS
// names them): files the page may open again and save into
// (each one's first six bytes: what it is, whatever its name)
const MAGICS = Object.freeze({
  MSXTRK: 'mtk', PCETRK: 'ptk', FMKTRK: 'fmk', NESTRK: 'ntk', 'GBTRK!': 'gtk', SMSTRK: 'stk',
  'MDTRK!': 'mdk', NEOTRK: 'ngk', SBLTRK: 'sbk', ZXSTRK: 'ztk', CPCTRK: 'ctk', ATSTRK: 'atk',
});
const SONGS = Object.freeze(Object.values(MAGICS));
const isSong = (k) => SONGS.includes(k);
const SONG_FILE = new RegExp(`\\.(${SONGS.join('|')})$`, 'i');
// a song's own kind, from its first bytes (a PC Engine song: "PCETRK")
const dataKind = (data) => (Object.hasOwn(MAGICS, Buffer.from(data.subarray(0, 6)).toString('latin1')) ? MAGICS[Buffer.from(data.subarray(0, 6)).toString('latin1')] : 'mtk');
const songKind = (p) => SONGS.find((k) => p.toLowerCase().endsWith(`.${k}`)) || SONGS[0];
// (GTK's filters tell upper from lower case)
const cases = (e) => [e, e.toUpperCase(), e[0].toUpperCase() + e.slice(1)];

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
if (PACKAGED && !TEST_BUILD && debugSwitch()) {
  process.stderr.write('Chipweaver: debugging switches are not available in this build\n');
  app.exit(1);
  process.exit(1);
}

// output nobody reads (a closed pipe) is not an error
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

// a release build: SIGUSR1 (which would start Node's inspector) does nothing,
// rather than end the program without asking to save
if (PACKAGED && !TEST_BUILD) process.on('SIGUSR1', () => {});

// a secure, standard scheme: ES modules, fetch() and the AudioWorklet work
// as on a web server, and localStorage (the autosave) is kept between runs
protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
}]);

// Linux: an XDG_CONFIG_HOME that is relative, or a folder that cannot be
// made, would leave Electron without a settings folder (it stops with an
// error); the usual ~/.config is used instead
if (process.platform === 'linux' && process.env.XDG_CONFIG_HOME !== undefined) {
  const x = process.env.XDG_CONFIG_HOME;
  let ok = path.isAbsolute(x);
  // (a folder that is there and writable, or one more level under one that
  // is: a recursive mkdir would never return for a path under /proc)
  if (ok) {
    try {
      if (!fs.existsSync(x)) { fs.accessSync(path.dirname(x), fs.constants.W_OK); fs.mkdirSync(x); }
      ok = fs.statSync(x).isDirectory();
      fs.accessSync(x, fs.constants.W_OK);
    } catch { ok = false; }
  }
  if (!ok) {
    const home = os.homedir();
    delete process.env.XDG_CONFIG_HOME;      // (also for what this program starts)
    app.setPath('appData', path.join(home, '.config'));
    // (a profile given with --user-data-dir stays)
    if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(home, '.config', app.getName()));
  }
}

// the program was called Polychip, and MSXTRACK Studio before that: its
// settings, autosave and recent song stay in the newest of those folders (a
// profile given with --user-data-dir stays)
// (app.getPath('userData') makes the folder, so it is not asked for here)
if (!app.commandLine.hasSwitch('user-data-dir') && !fs.existsSync(path.join(app.getPath('appData'), app.getName()))) {
  for (const name of ['Polychip', 'MSXTRACK Studio']) {
    const old = path.join(app.getPath('appData'), name);
    try { if (fs.statSync(old).isDirectory()) { app.setPath('userData', old); break; } } catch { /* none */ }
  }
}

// only one copy runs: opening another song file hands it to the open window
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null;
let pageReady = false;
let allowClose = false;
let closing = false;                 // a close request is with the page
let closeTimer = 0;
let hung = false;
let quitting = false;               // the program is ending (Quit, the system), not just the window closing
let started = false;                // the first window has been made
const menuQueue = [];               // menu commands for a window not ready yet (macOS: chosen with no window)
let generation = 0;                 // counts the pages loaded (a reload, after a crash)
const pending = [];                 // files to open once the page is ready
const notices = [];                 // messages for the page once it is ready
const known = new Map();            // file → { mtimeMs, hash } of it when last opened or saved here
const allowed = new Set();          // files the user chose: the only ones the page may read or overwrite

// ---- what is kept between runs: the folder of the dialogs, and the song file
// the window had (with its time on disk, to notice changes made elsewhere) ----
const STATE = path.join(app.getPath('userData'), 'desktop-state.json');
// files: the song files of the last runs, as they were when opened or saved
// here (a few, so that a song and its autosave never disagree about which)
let state = { lastDir: null, current: null, files: {} };
const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
try {
  const s = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  if (plain(s)) state = { ...state, ...s };
} catch { /* first run */ }
if (typeof state.lastDir !== 'string') state.lastDir = null;
if (!plain(state.current) || typeof state.current.path !== 'string') state.current = null;
// (only song files: what the page may open again without the Open dialog)
state.files = plain(state.files) ? Object.fromEntries(Object.entries(state.files)
  .filter(([p, c]) => path.isAbsolute(p) && SONG_FILE.test(p) && plain(c))) : {};
if (!plain(state.bounds)) state.bounds = null;
// (a new file renamed over the old one: a crash while writing leaves the old one)
const saveState = () => {
  const tmp = `${STATE}.${process.pid}.tmp`;
  try { fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, STATE); } catch { try { fs.rmSync(tmp, { force: true }); } catch { /* not important */ } }
};
const startDir = () => {
  for (const d of [state.lastDir, app.getPath('documents'), app.getPath('home')]) if (d && fs.existsSync(d)) return d;
  return process.cwd();
};
const remember = (p) => { state.lastDir = path.dirname(p); saveState(); };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- song files given on the command line: paths (relative to where the
// program was started) or file:// URIs, as file managers pass them ----
const SONG_EXT = new RegExp(`\\.(${[...SONGS, 'mid', 'midi', 'rmi'].join('|')})$`, 'i');
// returns the song files, and messages for what can't be opened
function songArgs(argv, cwd) {
  const out = [], bad = [];
  // (run from the repository, the program's folder is one of them: folders are skipped)
  for (const a of argv.slice(1)) {
    // (a switch: but a song file whose name starts with '-' still opens)
    if (!a || (a.startsWith('-') && !(SONG_EXT.test(a) && fs.existsSync(path.resolve(cwd || process.cwd(), a))))) continue;
    let p = a;
    if (/^file:/i.test(a)) {
      try { p = fileURLToPath(a); } catch { bad.push(`${a} is not a file on this computer`); continue; }
    } else if (/^[a-z][a-z0-9+.-]+:\/\//i.test(a)) { bad.push(`Only files on this computer can be opened (${a.slice(0, 80)})`); continue; }
    p = path.resolve(cwd || process.cwd(), p);
    if (SONG_EXT.test(p)) out.push(p);
    else if (fs.existsSync(p) && !fs.statSync(p).isDirectory()) bad.push(`${path.basename(p)} is not a song (${SONGS.map((k) => `.${k}`).join(', ')}) or MIDI file`);
  }
  return { out, bad };
}

function raise() {
  // (macOS: the program runs on without a window; a file opened from
  // Finder brings a new one)
  if (!win) { if (started && !quitting && !ending) createWindow(); return; }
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
// macOS: double-click or drop on the icon (through the same check as the
// command line: a file that is not a song gets its message, not an open)
app.on('open-file', (e, p) => { e.preventDefault(); openPaths(songArgs(['', p])); });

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

// (macOS, no window open: a new window, which gets the command once ready)
const send = (cmd) => () => {
  if (win) { win.webContents.send('menu', cmd); return; }
  if (!started || quitting || ending) return;
  menuQueue.push(cmd);
  createWindow();
};
function menu() {
  const mac = process.platform === 'darwin';
  const template = [
    // (About opens the program's own box, with its Licenses button)
    ...(mac ? [{
      label: app.name,
      submenu: [
        { label: 'About Chipweaver', click: about },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    }] : []),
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
        // (the page takes the zoom keys of every keyboard layout, the
        // keypad's too, and asks for zoom())
        { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => zoom(0) },
        { label: 'Zoom In', accelerator: 'CmdOrCtrl+=', click: () => zoom(1) },
        { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => zoom(-1) },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(PACKAGED ? [] : [{ type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }]),
      ],
    },
    // macOS: Minimize (Cmd+M), Zoom and the window list
    ...(mac ? [{ role: 'windowMenu' }] : []),
    {
      label: '&Help',
      role: 'help',                                  // (macOS: its search field)
      submenu: [
        { label: 'Chipweaver Help', accelerator: 'F1', click: send('help') },
        { label: 'Project page', click: () => openOutside('https://github.com/dayokun1991-collab/Chipweaver') },
        ...(mac ? [] : [{ type: 'separator' }, { label: 'About Chipweaver', click: about }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// the window's zoom: 0 back to 100 %, ±1 a step (as Chromium's, within its limits)
function zoom(d) {
  const wc = win?.webContents;
  if (!wc) return;
  wc.setZoomLevel(d ? Math.max(-8, Math.min(9, wc.getZoomLevel() + 0.5 * Math.sign(d))) : 0);
}

// a web page in the browser, or a folder in the file manager. In an AppImage,
// the program's own libraries and paths are left out of what xdg-open (and
// the browser it starts) gets.
// (and the variables Electron sets for itself: a browser started with them
// would take this program's menu entry, or run without accessibility)
const APPIMAGE_VARS = ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'CHROME_DESKTOP', 'NO_AT_BRIDGE', 'FC_FONTATIONS', 'GIO_LAUNCHED_DESKTOP_FILE', 'GIO_LAUNCHED_DESKTOP_FILE_PID'];
const PATH_VARS = ['LD_LIBRARY_PATH', 'PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR', 'PERLLIB', 'PYTHONPATH', 'QT_PLUGIN_PATH', 'GST_PLUGIN_SYSTEM_PATH', 'GST_PLUGIN_SYSTEM_PATH_1_0'];
// the window's icon on Linux (Windows and macOS take it from the program);
// an unpacked build (Steam, a zip) has no desktop entry to give it one
function windowIcon() {
  if (process.platform !== 'linux') return {};
  const f = PACKAGED ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, 'build', 'window-icon.png');
  return fs.existsSync(f) ? { icon: f } : {};
}

function outsideEnv() {
  const env = { ...process.env };
  const dir = env.APPDIR;
  for (const k of APPIMAGE_VARS) delete env[k];
  for (const k of Object.keys(env)) if (k.startsWith('APPIMAGE_') || k.startsWith('ELECTRON_')) delete env[k];
  if (dir) {
    for (const k of PATH_VARS) {
      if (env[k] === undefined) continue;
      const kept = env[k].split(':').filter((d) => d && d !== dir && !d.startsWith(dir + '/'));
      if (kept.length) env[k] = kept.join(':'); else delete env[k];
    }
  }
  // Started by Steam on Linux: its overlay library and runtime libraries are
  // not for other programs (the Steam runtime keeps the system's own paths in
  // SYSTEM_LD_LIBRARY_PATH and SYSTEM_PATH)
  if (env.SteamAppId || env.SteamGameId || env.STEAM_RUNTIME) {
    // (only the overlay: a preload of the user's own stays)
    if (env.LD_PRELOAD !== undefined) {
      const kept = env.LD_PRELOAD.split(/[: ]/).filter((p) => p && !/gameoverlayrenderer\.so$/.test(p));
      if (kept.length) env.LD_PRELOAD = kept.join(':'); else delete env.LD_PRELOAD;
    }
    for (const [k, sys] of [['LD_LIBRARY_PATH', 'SYSTEM_LD_LIBRARY_PATH'], ['PATH', 'SYSTEM_PATH']]) {
      if (env[sys] === undefined) continue;
      if (env[sys]) env[k] = env[sys]; else delete env[k];
    }
  }
  return env;
}
if (!PACKAGED || TEST_BUILD) globalThis.outsideEnv = outsideEnv;     // (for the tests)
const viaShell = (target) => { if (/^https?:/i.test(target)) shell.openExternal(target).catch(() => {}); else shell.openPath(target); };
function openOutside(target) {
  // (the tests see what would be opened)
  if ((!PACKAGED || TEST_BUILD) && typeof globalThis.openOutsideHook === 'function') { globalThis.openOutsideHook(target); return; }
  if (process.platform === 'linux') {
    // Started by Steam: a browser started from here would be one of this
    // program's processes to Steam, which would show it as running (and
    // count the time) until the browser is closed too. The desktop portal
    // starts the browser on its own; xdg-open when there is no portal.
    if (underSteam()) {
      if (/^https?:/i.test(target)) { dbusOpen(portalArgs(target), target); return; }
      if (path.isAbsolute(target)) { dbusOpen(fileManagerArgs(target), target); return; }
    }
    if (xdgOpen(target)) return;
  }
  viaShell(target);
}
const underSteam = () => !!(process.env.SteamAppId || process.env.SteamGameId);
// GVariant text for a string: in single quotes, with \ and ' escaped
const gstr = (v) => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
// gdbus call … org.freedesktop.portal.OpenURI.OpenURI '' '<url>' {}
function portalArgs(url) {
  return ['call', '--session', '--timeout', '30', '--dest', 'org.freedesktop.portal.Desktop',
    '--object-path', '/org/freedesktop/portal/desktop', '--method', 'org.freedesktop.portal.OpenURI.OpenURI', "''", gstr(url), '{}'];
}
// a folder: the file manager's own D-Bus service (Nautilus, Dolphin, Nemo,
// Thunar, Caja… have it), which starts it on its own
function fileManagerArgs(dir) {
  return ['call', '--session', '--timeout', '30', '--dest', 'org.freedesktop.FileManager1',
    '--object-path', '/org/freedesktop/FileManager1', '--method', 'org.freedesktop.FileManager1.ShowFolders',
    `[${gstr(pathToFileURL(dir).href)}]`, "''"];
}
// Asked over D-Bus, so the program that opens it is not started from here.
// xdg-open only when the service or gdbus is not there; a call that is slow
// or fails otherwise may still open it, so it is not opened a second time.
const DBUS_MISSING = /ServiceUnknown|UnknownMethod|UnknownInterface|UnknownObject|NameHasNoOwner|Cannot autolaunch|Could not connect|DBUS_SESSION_BUS_ADDRESS|No such file/i;
function dbusOpen(args, target) {
  let done = false, err = '';
  const fallback = () => { if (!done) { done = true; xdgOpen(target); } };
  try {
    const c = spawn('gdbus', args, { env: outsideEnv(), stdio: ['ignore', 'ignore', 'pipe'] });
    c.stderr.on('data', (d) => { err += d; });
    c.on('error', fallback);                     // (no gdbus)
    c.on('close', (code) => { if (code !== 0 && DBUS_MISSING.test(err)) fallback(); else done = true; });
  } catch { fallback(); }
}
if (!PACKAGED || TEST_BUILD) Object.assign(globalThis, { portalArgs, fileManagerArgs });     // (for the tests)
function xdgOpen(target) {
  try {
    const c = spawn('xdg-open', [target], { env: outsideEnv(), detached: true, stdio: 'ignore' });
    c.on('error', () => viaShell(target));       // (no xdg-open)
    c.unref();
    return true;
  } catch { return false; }
}

// links the page opens in the browser: only just after a click or a key (a
// page does not open sites by itself), one a second, web sites only (not this
// computer or its network, nor addresses with a password)
// (a click, or Enter or Space pressed, not held: each opens one link)
let lastInput = 0, lastOpened = 0;
// names of the local network: one word (router), or a name under these
const LOCAL_TLD = new Set(['localhost', 'local', 'lan', 'internal', 'intranet', 'home', 'corp', 'private', 'box', 'arpa',
  'test', 'invalid', 'example', 'localdomain', 'domain', 'workgroup', 'router', 'gateway']);
function publicHost(name) {
  const h = name.toLowerCase().replace(/\.+$/, '');
  if (!h || h.includes('[') || h.includes(':')) return false;                // (IPv6 addresses: not checked, refused)
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);                        // (the URL parser makes every IPv4 form this one)
  if (v4) {
    const [a, b] = [+v4[1], +v4[2]];
    return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)));
  }
  const parts = h.split('.');
  const tld = parts[parts.length - 1];
  return parts.length > 1 && parts.every(Boolean) && /^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld) && !LOCAL_TLD.has(tld);
}
function linkOut(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || !publicHost(u.hostname)) return;
  const now = Date.now();
  if (now - lastInput > 1000 || now - lastOpened < 1000) return;
  lastOpened = now;
  lastInput = 0;
  openOutside(u.href);
}

// a native menu or dialog takes the keyboard: the page lets go of the notes
// being held (their key-up goes to the dialog), and keyGuard of its keys
let keysReset = () => {};
function popupOpens() {
  keysReset();
  if (pageReady && win && !win.isDestroyed()) win.webContents.send('release-keys');
}

function about() {
  popupOpens();
  dialog.showMessageBox(win, {
    type: 'info', title: 'About Chipweaver', message: `Chipweaver ${app.getVersion()}`,
    detail: 'A chiptune music tracker for 12 systems: MSX (PSG and Konami SCC), MSX-MUSIC, PC Engine, NES, Game Boy, Master System, Mega Drive, Neo Geo, Sound Blaster, ZX Spectrum 128, Amstrad CPC and Atari ST.\n\n'
      + `Electron ${process.versions.electron}, Chromium ${process.versions.chrome}.\n`
      + 'MP3 export: lamejs 1.2.1, under the GNU LGPL.\n'
      + 'The licenses are in the "licenses" folder of the program.',
    buttons: ['OK', 'Licenses'],
  }).then((r) => {
    if (r.response !== 1) return;
    const dir = PACKAGED ? path.join(process.resourcesPath, 'licenses') : path.join(__dirname, 'licenses');
    openOutside(dir);
  });
}

// Alt+key combinations (Alt+↑ transposes in the tracker) must not leave the
// keyboard on the menu bar, as a lone Alt does; nor a tap of Alt while a note
// key is held (its key-up would go to the menu bar: a stuck note). Keys
// pressed with Alt (Alt+F opens the File menu, which takes their key-up) are
// not counted as held. (No key-down is refused here: Chromium would then
// drop the key-up of keys held meanwhile.)
const MENU_KEYS = new Set(['KeyF', 'KeyE', 'KeyV', 'KeyH']);       // (the menus' &letters)
function keyGuard(wc) {
  const down = new Set();
  let combined = false;
  keysReset = () => { down.clear(); combined = false; };
  wc.on('before-input-event', (e, input) => {
    const isAlt = input.key === 'Alt' || input.code === 'AltLeft' || input.code === 'AltRight';
    if (input.type === 'keyDown') {
      if (isAlt) { if (!input.isAutoRepeat) combined = down.size > 0; } else if (input.alt) combined = true; else down.add(input.code);
      // Alt+F, E, V or H opens a menu: it takes the key-up of the notes held
      if (!IS_MAC && input.alt && !input.control && !input.meta && MENU_KEYS.has(input.code)) popupOpens();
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
    popupOpens();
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
    message: 'Chipweaver stopped working',
    detail: `Reload brings back the song as it was autosaved a moment ago.${details?.reason ? ` (${details.reason})` : ''}`,
  }).then((r) => {
    if (!win || win.isDestroyed()) return;
    if (r.response === 0) win.webContents.reload(); else { quitting = true; allowClose = true; win.close(); }
  });
}

// the page did not take the close request (it hangs, or is busy for long):
// offer to close anyway
async function notAnswering() {
  if (!closing || !win || win.isDestroyed()) return;
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Close Anyway', 'Wait'], defaultId: 1, cancelId: 1,
    message: 'Chipweaver is not responding',
    detail: 'Closing it now loses the changes made since the last autosave (a few seconds).',
  });
  if (!closing || !win || win.isDestroyed()) return;   // the page answered meanwhile
  // (close() would wait for the page's unload handlers: destroy() does not)
  if (r.response === 0) { allowClose = true; win.destroy(); } else { closing = false; quitting = false; }
}

// the window's size and place, as the last run left them (on a screen that
// is still there)
function lastBounds() {
  const b = state.bounds;
  const size = { width: 1440, height: 900 };
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return size;
  const width = Math.max(1024, Math.min(10000, Math.round(b.width))), height = Math.max(640, Math.min(10000, Math.round(b.height)));
  const seen = screen.getAllDisplays().some(({ workArea: a }) =>
    b.x < a.x + a.width - 100 && b.x + width > a.x + 100 && b.y >= a.y - 20 && b.y < a.y + a.height - 100);
  return seen ? { x: Math.round(b.x), y: Math.round(b.y), width, height } : { width, height };
}
function keepBounds() {
  if (!win || win.isDestroyed() || win.isFullScreen() || win.isMinimized()) return;
  const maximized = win.isMaximized();
  state.bounds = { ...(maximized ? win.getNormalBounds() : win.getBounds()), maximized };
  saveState();
}

function createWindow() {
  win = new BrowserWindow({
    ...lastBounds(), minWidth: 1024, minHeight: 640,
    backgroundColor: '#1e2226', show: false, title: 'Chipweaver',
    ...windowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      autoplayPolicy: 'no-user-gesture-required', spellcheck: false,
    },
  });
  const wc = win.webContents;
  win.once('ready-to-show', () => { if (state.bounds?.maximized) win.maximize(); win.show(); });
  // full screen: the menu bar comes back with Alt
  win.on('enter-full-screen', () => win.setAutoHideMenuBar(true));
  win.on('leave-full-screen', () => { win.setAutoHideMenuBar(false); win.setMenuBarVisibility(true); });
  // stay on the Studio: links to the web open in the browser
  wc.setWindowOpenHandler(({ url }) => { linkOut(url); return { action: 'deny' }; });
  wc.on('input-event', (_e, input) => { if (input.type === 'mouseDown') lastInput = Date.now(); });
  wc.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && !input.isAutoRepeat && (input.key === 'Enter' || input.key === ' ')) lastInput = Date.now();
  });
  wc.on('will-navigate', (e, url) => { if (!ours(url)) e.preventDefault(); });
  wc.on('will-frame-navigate', (e) => { if (!ours(e.url)) e.preventDefault(); });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  // a new page (a reload): it is not ready until it says so (a navigation
  // that is refused never gets here)
  wc.on('did-navigate', () => { pageReady = false; hung = false; generation++; });
  wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') crashed(d); });
  wc.on('unresponsive', () => { hung = true; });
  wc.on('responsive', () => { hung = false; });
  keyGuard(wc);
  editableMenu(wc);
  // closing: the page asks to save changes first, then calls close(); a page
  // that has crashed, hangs or does not answer does not keep the window open
  win.on('close', (e) => {
    keepBounds();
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
  // (macOS: the program runs on, and a later window starts afresh)
  win.on('closed', () => {
    win = null;
    pageReady = false; allowClose = false; closing = false; hung = false;
    clearTimeout(closeTimer);
  });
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
    ENOTFILE: 'that is not a file but a device, pipe or socket', EIO: 'the disk could not read or write it',
    EDQUOT: 'your disk quota is used up', ELOOP: 'too many symbolic links', EFBIG: 'the file is too big for that disk',
    ETXTBSY: 'the file is in use', ESTALE: 'the network folder is no longer there', ENXIO: 'the device is not there',
  }[err.code];
  if (text) return `${text[0].toUpperCase()}${text.slice(1)}${where}`;
  // (a system error not listed: its code, not the system's wording)
  if (typeof err.code === 'string' && /^E[A-Z0-9]+$/.test(err.code) && !['ESLOW', 'ECHANGED'].includes(err.code)) return `The file could not be used (${err.code})${where}`;
  return err.message || String(err);
}
const MAX_READ = 64 * 1024 * 1024;
const NONBLOCK = fs.constants.O_NONBLOCK || 0;     // (a pipe or device named like a song does not hang the open)
const withPath = (err, p) => Object.assign(err, { path: p });
const notFile = (p) => Object.assign(new Error('not a file'), { code: 'ENOTFILE', path: p });
// a disk that does not answer (a network folder gone away) does not keep the
// window waiting for ever
const SLOW = 30000;
function inTime(job, p, what, onLate = null) {
  let t;
  const late = new Promise((_r, no) => {
    t = setTimeout(() => {
      onLate?.();
      no(Object.assign(new Error(`The disk does not answer: ${what} ${path.basename(p)} did not finish`), { code: 'ESLOW' }));
    }, SLOW);
  });
  return Promise.race([job, late]).finally(() => clearTimeout(t));
}
// a plain file's bytes (not a folder, device, pipe or socket), up to limit bytes
async function readPlain(p, limit = MAX_READ) {
  const st = await fs.promises.stat(p);
  if (st.isDirectory()) throw Object.assign(new Error('folder'), { code: 'EISDIR', path: p });
  if (!st.isFile()) throw notFile(p);
  const big = () => new Error(`${path.basename(p)} is too big (over ${Math.round(limit / 1048576)} MB)`);
  if (st.size > limit) throw big();
  const fh = await fs.promises.open(p, fs.constants.O_RDONLY | NONBLOCK);
  try {
    const st2 = await fh.stat();
    if (!st2.isFile()) throw notFile(p);
    const parts = [];
    let total = 0;
    for (;;) {                               // (it may have grown since)
      const chunk = Buffer.allocUnsafe(Math.min(1 << 20, limit + 1 - total));
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, total);
      if (!bytesRead) break;
      parts.push(chunk.subarray(0, bytesRead));
      total += bytesRead;
      if (total > limit) throw big();
    }
    return { data: Buffer.concat(parts, total), st: st2 };
  } finally { await fh.close(); }
}
async function fileResult(p) {
  const { data, st } = await inTime(readPlain(p), p, 'reading');
  known.set(p, { mtimeMs: st.mtimeMs, hash: sha(data) });
  return { path: p, name: path.basename(p), data };
}
// changed by another program since it was opened or saved here? (by its
// contents: file times can be coarse, or kept by the program)
async function changedOnDisk(p) {
  const k = known.get(p);
  if (!k) return false;
  try {
    const { data, st } = await inTime(readPlain(p), p, 'reading');
    return k.hash ? sha(data) !== k.hash : Math.abs(st.mtimeMs - k.mtimeMs) > 1;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    if (err.code === 'ESLOW') throw err;
    return Math.abs(mtime(p) - k.mtimeMs) > 1;      // (one it may write but not read)
  }
}
// all the bytes, or an error (a full disk first writes part of them)
async function writeAll(fh, buf) {
  for (let off = 0; off < buf.length;) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off, off);
    if (!bytesWritten) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    off += bytesWritten;
  }
}
// the file a path saves into: through symbolic links, also a chain of them to
// a file not there yet (it is made), and the folders' own links
async function linkTarget(p) {
  let t = path.resolve(p);
  for (let i = 0; ; i++) {
    let lst;
    try { lst = await fs.promises.lstat(t); } catch (err) { if (err.code === 'ENOENT') break; throw withPath(err, p); }
    if (!lst.isSymbolicLink()) break;
    if (i >= 40) throw Object.assign(new Error('too many links'), { code: 'ELOOP', path: p });
    // (a relative link goes from the folder it really is in: "..", out of a
    // folder reached through a link, is that real folder's parent)
    let dir = path.dirname(t);
    try { dir = await fs.promises.realpath(dir); } catch { /* not there: as written */ }
    t = path.resolve(dir, await fs.promises.readlink(t));
  }
  try { t = path.join(await fs.promises.realpath(path.dirname(t)), path.basename(t)); } catch { /* the folder is not there: the save says so */ }
  return t;
}
// Save a file, one save of a file at a time (also through two names of it, a
// link and its target). A read-only file is not replaced. Normally a new file
// is written beside it and then takes its place, with its permissions, ACLs
// and extended attributes: a crash or a full disk leaves the old file as it
// was. A file with hard links, someone else's file, one in a folder that is
// read-only, or one on a disk with no room for a second copy is written in
// place, its old contents put back if that fails part way. A save that
// finishes after its time ran out (the user was told it did not) is not
// made, or, if it was too far along, the user is told it was made after all.
const writing = new Map();
const MAX_SONG = 64 * 1024 * 1024;           // (what opening a file reads)
// expect: the contents (hash) the file should still have when it is replaced
// (another program saving it meanwhile is not overwritten)
function writeSong(p, data, expect = null) {
  const buf = Buffer.from(data);
  const ctl = { late: false, expect };
  const run = (async () => {
    const target = await linkTarget(p);
    const job = (writing.get(target) || Promise.resolve()).catch(() => {}).then(() => writeSafe(p, target, buf, ctl));
    writing.set(target, job);
    job.finally(() => { if (writing.get(target) === job) writing.delete(target); }).catch(() => {});
    return job;
  })();
  return inTime(run, p, 'saving', () => { ctl.late = true; });
}
const notLate = (ctl, p) => {
  if (ctl.late) throw Object.assign(new Error(`${path.basename(p)} was not saved: the disk answered too late`), { code: 'ESLOW', path: p });
};
// the file still as it was when the save began?
const changedMeanwhile = (p) => Object.assign(new Error(`${path.basename(p)} was changed by another program while it was being saved, so it was not replaced`), { code: 'ECHANGED', path: p });
async function stillAsExpected(target, p, ctl, data = null) {
  if (!ctl.expect) return;
  try { data = data || (await readPlain(target)).data; } catch (err) { if (err.code === 'ENOENT') return; throw withPath(err, p); }
  if (sha(data) !== ctl.expect) throw changedMeanwhile(p);
}
// a song file the next start reopens: what it is about to hold, so that a
// crash right after the save does not make it look changed elsewhere
function aboutToWrite(p, buf) {
  if (!Object.hasOwn(state.files, p)) return;
  state.files[p] = { ...state.files[p], next: sha(buf) };
  saveState();
}
const KEEP_OLD = 64 * 1024 * 1024;           // in-place: the old contents kept to put back, up to this size
async function writeSafe(p, target, buf, ctl) {
  let st = null;
  try { st = await fs.promises.stat(target); } catch (err) { if (err.code !== 'ENOENT') throw withPath(err, p); }
  if (st) {
    if (st.isDirectory()) throw Object.assign(new Error('folder'), { code: 'EISDIR', path: p });
    if (!st.isFile()) throw notFile(p);
    if (!(st.mode & 0o222)) throw Object.assign(new Error('read-only'), { code: 'EROFILE', path: p });
    await fs.promises.access(target, fs.constants.W_OK).catch((err) => { throw withPath(err, p); });
  }
  const mine = !st || !process.getuid || st.uid === process.getuid();
  aboutToWrite(p, buf);
  if (!st || (st.nlink <= 1 && mine)) {
    if (await replaceWith(p, target, st, buf, ctl)) return saved(p, buf, ctl);
  }
  await writeInPlace(p, target, st, buf, ctl);
  return saved(p, buf, ctl);
}
// temporary files: short names (any file name fits beside them), this
// program's own, and those a crash left behind are removed
// (a temporary file not touched for an hour is left over: a save takes
// seconds. Whose process it was can't be told: another computer on a shared
// folder, or a sandbox, has its own process numbers, and they come round again.)
const TMP_NAME = /^\.msxtrack-\d+-[0-9a-f]+(-\d+)?\.tmp$/;
const STALE = 60 * 60 * 1000;
const ownTemps = new Set();
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
async function cleanTemps(dir) {
  try {
    for (const n of await fs.promises.readdir(dir)) {
      const f = path.join(dir, n);
      if (!TMP_NAME.test(n) || ownTemps.has(f)) continue;
      const st = await fs.promises.lstat(f);
      if (st.isFile() && Date.now() - st.mtimeMs > STALE && (!process.getuid || st.uid === process.getuid())) await fs.promises.rm(f, { force: true });
    }
  } catch { /* not important */ }
}
const tempName = (dir) => path.join(dir, `.msxtrack-${process.pid}-${crypto.randomBytes(6).toString('hex')}.tmp`);
// the ACLs and extended attributes (labels, tags) of the old file onto the new one
const copyAttributes = (from, to) => new Promise((done) => {
  if (process.platform !== 'linux') { done(); return; }
  execFile('cp', ['--attributes-only', '--no-dereference', '--preserve=mode,xattr', from, to], { timeout: 10000 }, () => done());
});
// a new file beside it, renamed over it; false: it can't be done here (a folder
// that is read-only, no room for a second copy), so the file is written in place
async function replaceWith(p, target, st, buf, ctl) {
  const dir = path.dirname(target);
  await cleanTemps(dir);
  let tmp = tempName(dir);
  let fh;
  // macOS: the new file starts as a copy of the old one made by the system's
  // cp, which takes its extended attributes (Finder tags) and ACLs along (as
  // Node's copyFile does not); the song is then written over it. Not
  // possible: a plain new file, as before
  let cloned = false;
  if (st && (process.platform === 'darwin' || globalThis.cloneSaveForTest)) {
    for (let tries = 0; tries < 5; tries++) {
      try { await (await fs.promises.open(tmp, 'wx', 0o600)).close(); } catch (err) {
        if (err.code === 'EEXIST') { tmp = tempName(dir); continue; }
        break;                                      // (the plain way says why)
      }
      ownTemps.add(tmp);
      try {
        await new Promise((ok, no) => execFile('/bin/cp', ['-p', target, tmp], { timeout: 10000 }, (err) => (err ? no(err) : ok())));
        fh = await fs.promises.open(tmp, 'r+');
        cloned = true;
      } catch {
        await fh?.close().catch(() => {});
        fh = null;
        ownTemps.delete(tmp);
        await fs.promises.rm(tmp, { force: true }).catch(() => {});
        tmp = tempName(dir);
      }
      break;
    }
  }
  for (let tries = 0; !cloned; tries++) {
    try { fh = await fs.promises.open(tmp, 'wx', st ? st.mode & 0o7777 : 0o666); break; } catch (err) {
      if (err.code === 'EEXIST' && tries < 5) { tmp = tempName(dir); continue; }
      if (st && ['EACCES', 'EPERM', 'ENOSPC', 'EDQUOT'].includes(err.code)) return false;
      throw withPath(err, p);
    }
  }
  ownTemps.add(tmp);
  try {
    try { await writeAll(fh, buf); if (cloned) await fh.truncate(buf.length); } catch (err) {
      if (st && ['ENOSPC', 'EDQUOT'].includes(err.code)) {
        await fh.close().catch(() => {});
        fh = null;
        await fs.promises.rm(tmp, { force: true });
        return false;
      }
      throw err;
    }
    if (st) {
      if (!cloned) await copyAttributes(target, tmp);
      await fh.chmod(st.mode & 0o7777).catch(() => {});
      if (process.getuid) await fh.chown(st.uid, st.gid).catch(() => {});
    }
    await fh.sync();
    await fh.close();
    fh = null;
    notLate(ctl, p);
    await stillAsExpected(target, p, ctl);
    try { await fs.promises.rename(tmp, target); } catch (err) {
      if (st && ['EACCES', 'EPERM', 'EBUSY'].includes(err.code)) { await fs.promises.rm(tmp, { force: true }); return false; }
      throw err;
    }
  } catch (err) {
    await fh?.close().catch(() => {});
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
    throw withPath(err, p);
  } finally { ownTemps.delete(tmp); }
  // the folder's new entry to disk too
  try { const d = await fs.promises.open(dir, 'r'); await d.sync().catch(() => {}); await d.close(); } catch { /* not on every system */ }
  return true;
}
async function writeInPlace(p, target, st, buf, ctl) {
  // room for it? (then the write does not stop half way)
  const free = await fs.promises.statfs?.(path.dirname(target)).catch(() => null);
  if (free && buf.length - (st?.size || 0) > free.bavail * free.bsize) throw Object.assign(new Error('disk full'), { code: 'ENOSPC', path: p });
  const old = st && st.size <= KEEP_OLD ? (await readPlain(target, KEEP_OLD)).data : null;
  notLate(ctl, p);
  await stillAsExpected(target, p, ctl, old);
  let fh;
  try { fh = await fs.promises.open(target, st ? fs.constants.O_RDWR | NONBLOCK : 'wx'); } catch (err) { throw withPath(err, p); }
  try {
    await writeAll(fh, buf);
    await fh.truncate(buf.length);
    await fh.sync();
  } catch (err) {
    if (old) await writeAll(fh, old).then(() => fh.truncate(old.length)).then(() => fh.sync()).catch(() => {});
    await fh.close().catch(() => {});
    fh = null;
    if (!st) await fs.promises.rm(target, { force: true }).catch(() => {});   // no half-written new file
    throw withPath(err, p);
  } finally { await fh?.close(); }
}
async function saved(p, buf, ctl) {
  const st = await fs.promises.stat(p).catch(() => null);
  const k = { mtimeMs: st?.mtimeMs || 0, hash: sha(buf) };
  known.set(p, k);
  if (Object.hasOwn(state.files, p)) { state.files[p] = k; saveState(); }
  // the user was told it was not saved
  if (ctl?.late) notice(`${path.basename(p)} was saved after all (the disk answered late)`);
  // the autosave (localStorage) goes to disk with it
  session.defaultSession.flushStorageData();
}
// the song now in the window, and what its file was like then
const setCurrent = (p) => {
  state.current = p ? { path: p } : null;
  if (p) {
    // (the system's recent files: the Dock menu, the jump list)
    if (process.platform !== 'linux') { try { app.addRecentDocument(p); } catch { /* not there */ } }
    delete state.files[p];                 // (the newest last)
    state.files[p] = { mtimeMs: known.get(p)?.mtimeMs ?? mtime(p), hash: known.get(p)?.hash || null };
    const all = Object.keys(state.files);
    for (const old of all.slice(0, Math.max(0, all.length - 20))) delete state.files[old];
  }
  saveState();
};

handle('open-file', async () => {
  popupOpens();
  const r = await dialog.showOpenDialog(win, {
    defaultPath: startDir(),
    filters: [{ name: 'Songs and MIDI files', extensions: [...SONGS, 'mid', 'midi'].flatMap(cases).concat('rmi', 'RMI') }, { name: 'All files', extensions: ['*'] }],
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
// control, format (text direction, invisible) and line-break characters; not
// the joiner of emoji
const NAME_JUNK = /(?!\u200d)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
async function saveDialog(name, kind, dir = null) {
  const ext = isKind(kind) ? kind : SONGS[0];
  // (a name that is only the extension would be a hidden file with no name)
  const withExt = (n) => (n.toLowerCase() === `.${ext}` ? `song.${ext}` : n.toLowerCase().endsWith(`.${ext}`) ? n : `${n}.${ext}`);
  // (no leading dots: a hidden file; at most 200 bytes, as file systems allow 255)
  let base = path.basename(String(name || '').slice(-2000)).replace(NAME_JUNK, '').trim().replace(/^\.+/, '');
  const chars = [...base];
  for (let bytes = Buffer.byteLength(base); bytes > 200;) bytes -= Buffer.byteLength(chars.pop());
  base = chars.join('');
  base = withExt(base || 'song');               // ("UPPER.PTK" stays as it is)
  for (;;) {
    popupOpens();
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
      popupOpens();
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

const tooBig = () => new Error('The song is too big to save (over 64 MB)');
handle('save-file', async ({ name, data, kind } = {}) => {
  if (!(data instanceof Uint8Array)) throw new Error('Nothing to save');
  if (isSong(kind) && data.length > MAX_SONG) throw tooBig();
  const g = generation;
  const p = await saveDialog(name, kind);
  if (!p) return null;
  await writeSong(p, data);
  if (isSong(kind)) {
    allowed.add(p);
    // (the page was reloaded meanwhile, after a crash: it has its own song now)
    if (g === generation) setCurrent(p);
  }
  return p;
});

// Save into the song's own file. One the user has not picked in this run goes
// through the Save dialog (in its folder); one another program changed since
// it was opened or saved here is not replaced without asking.
handle('write-file', async (p, data) => {
  if (!(data instanceof Uint8Array)) throw new Error('Nothing to save');
  let expect = null;
  if (data.length > MAX_SONG) throw tooBig();
  // (only a song file: Open lets the user pick MIDI and other files too,
  // and the page has no business overwriting those)
  // (also a song of another kind than the file's: a ZX song is not written
  // into an MSX .mtk, the Save dialog offers it with its own extension)
  const kind = dataKind(data);
  if (typeof p !== 'string' || !allowed.has(p) || !SONG_FILE.test(p) || songKind(p) !== kind) {
    const ok = typeof p === 'string' && path.isAbsolute(p) && SONG_FILE.test(p);
    const name = ok ? `${path.basename(p).replace(SONG_FILE, '') || 'song'}.${kind}` : `song.${kind}`;
    p = await saveDialog(name, kind, ok ? path.dirname(p) : null);
    if (!p) return null;
    allowed.add(p);
  } else if (!await changedOnDisk(p)) {
    expect = known.get(p)?.hash || null;
  } else {
    popupOpens();
    const q = await dialog.showMessageBox(win, {
      type: 'warning', buttons: ['Replace', 'Save As…', 'Cancel'], defaultId: 2, cancelId: 2,
      message: `"${path.basename(p)}" was changed by another program since you opened it here.`,
      detail: 'Replace it with the song in this window, or save the song as another file?',
    });
    if (q.response === 2) return null;
    if (q.response === 1) {
      const kind = dataKind(data);
      p = await saveDialog(path.basename(p).replace(SONG_FILE, '') + `.${kind}`, kind, path.dirname(p));
      if (!p) return null;
      allowed.add(p);
    }
  }
  await writeSong(p, data, expect);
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
  if (typeof p !== 'string' || !path.isAbsolute(p) || !SONG_FILE.test(p)) return null;
  const c = Object.hasOwn(state.files, p) ? state.files[p]
    : state.current?.path === p && state.current.mtimeMs ? state.current : null;     // (a state file of an older version)
  if (!c) return null;
  let f;
  try { f = await fileResult(p); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  const h = sha(f.data);
  // (what a save was about to write when the program ended: written by it)
  if (typeof c.next === 'string' && h === c.next) { c.hash = h; delete c.next; saveState(); }
  const changed = typeof c.hash === 'string' ? h !== c.hash : Math.abs(known.get(p).mtimeMs - Number(c.mtimeMs)) > 1;
  allowed.add(p);
  // a later Save asks before replacing it
  if (unsaved && changed) known.set(p, { mtimeMs: Number(c.mtimeMs) || 0, hash: typeof c.hash === 'string' ? c.hash : null });
  return { ...f, changed };
});

// a file dropped on the window (the path comes from the dropped File itself)
handle('dropped', async (p) => {
  if (typeof p !== 'string' || !path.isAbsolute(p) || !SONG_EXT.test(p)) throw new Error(`Only songs (${SONGS.map((k) => `.${k}`).join(', ')}) and MIDI files can be opened`);
  allowed.add(p);
  remember(p);
  return fileResult(p);
});

handle('ask-save', async (name) => {
  popupOpens();
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Save', "Don't Save", 'Cancel'], defaultId: 0, cancelId: 2,
    message: `Save the changes to ${String(name).slice(0, 200)}?`, detail: 'Your changes are lost if you don\'t save them.',
  });
  return ['save', 'discard', 'cancel'][r.response];
});

handle('confirm', async (message, ok) => {
  popupOpens();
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
  if (process.env.MSXDESK_SMOKE === '1') { try { process.stdout.write('MSXDESK READY\n'); } catch { /* nobody reads it */ } allowClose = true; app.quit(); }   // check-release.cjs
  while (notices.length) win.webContents.send('notice', notices.shift());
  while (pending.length) win.webContents.send('open-path', ...pending.shift());
  while (menuQueue.length) win.webContents.send('menu', menuQueue.shift());
});

// the page's autosave (localStorage) to disk now, at most every 300 ms
let flushTimer = 0, flushedAt = 0;
handle('flush', () => {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = 0; flushedAt = Date.now(); session.defaultSession.flushStorageData(); },
    Math.max(100, 300 - (Date.now() - flushedAt)));   // (after the storage write has reached this process)
});

handle('zoom', (d) => zoom(Math.sign(Number(d)) || 0));

handle('close-ack', () => { clearTimeout(closeTimer); });
handle('close-cancelled', () => { clearTimeout(closeTimer); closing = false; quitting = false; });   // (Cancel: a Quit stops too)
handle('close', () => { clearTimeout(closeTimer); allowClose = true; win?.close(); });

app.whenReady().then(() => {
  serve();
  permissions();
  menu();
  openPaths(songArgs(process.argv, process.cwd()));
  started = true;
  createWindow();
  // (registered once the program has started: Electron's own handlers, which
  // would close the window as Exit does, are set up before)
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT', 'SIGQUIT', 'SIGUSR2']) process.on(sig, ended);
  appImageParent();
  // temporary files a crash left beside the last songs
  const dirs = new Set([state.lastDir, ...Object.keys(state.files).map((p) => path.dirname(p))].filter(Boolean));
  for (const d of [...dirs].slice(-5)) cleanTemps(d);
});
// macOS: closing the window leaves the program running (in the Dock, with
// its menu bar), as Mac programs do; Quit (Cmd+Q) ends it. Elsewhere the
// window is the program
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || quitting) app.quit(); });
app.on('activate', () => { if (started && !win && !quitting && !ending) createWindow(); });   // (a click on the Dock icon)
// the system asks the program to end (logging out, shutting down, the
// terminal closed): no question that nobody may answer. Saves under way
// finish first; the page keeps the song in its autosave, which the next
// start brings back (with its changes still to save). A page that hangs does
// not keep the program running.
// The AppImage's runtime starts this program and waits for it. Ended by
// itself (SIGTERM to the AppImage's own process), it leaves the program
// running without its files (and an extracted copy of them in the temporary
// folder for good): the program then ends as if asked to, and removes that
// copy.
function appImageParent() {
  if (process.platform !== 'linux' || !process.env.APPIMAGE) return;
  const parent = process.ppid;
  const gone = () => process.ppid !== parent || !alive(parent);
  const t = setInterval(() => { if (gone()) { clearInterval(t); ended(); } }, 1000);
  const copy = process.env.APPDIR;
  if (!copy || !/^appimage_extracted_[0-9a-f]+$/.test(path.basename(copy)) || path.dirname(copy) !== path.resolve(os.tmpdir())) return;
  // (a small process of its own, outside this one's process group: a SIGTERM
  // to the whole group ends Chromium's helpers too, and with them this
  // program, before it could clean up)
  const watch = 'while kill -0 "$1" 2>/dev/null; do sleep 1; done; sleep 1; '
    + 'if [ ! -d "/proc/$2" ] || grep -q "^[0-9]* (.*) Z" "/proc/$2/stat" 2>/dev/null; then rm -rf -- "$3"; fi';
  try { spawn('/bin/sh', ['-c', watch, 'msxtrack-cleanup', String(process.pid), String(parent), copy], { detached: true, stdio: 'ignore' }).unref(); } catch { /* not important */ }
}
let ending = false;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function ended() {
  if (ending) return;
  ending = true;
  session.defaultSession.flushStorageData();   // (the autosave as it is, at once: a signal to the whole group ends the page too)
  setTimeout(() => app.exit(0), 15000).unref?.();
  await Promise.race([Promise.allSettled([...writing.values()]), wait(10000)]);
  if (win && !win.isDestroyed() && pageReady && !hung) {
    win.webContents.send('autosave-now');
    await wait(300);
  }
  keepBounds();
  session.defaultSession.flushStorageData();
  allowClose = true;
  await wait(200);
  // (close() would wait for the page's unload handlers)
  if (win && !win.isDestroyed()) win.destroy();
  app.quit();
}
