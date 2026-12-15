// Puts the unpacked programs (npm run dist:dir on each system, or the
// "Steam build" workflow) together for a Steam upload, checks them, and
// writes the SteamPipe script:
//
//   steam/out/content/windows   the Windows program  (depot for Windows)
//   steam/out/content/linux     the Linux program    (depot for Linux / SteamOS)
//   steam/out/content/macos     the macOS program    (depot for macOS)
//   steam/out/scripts/app_build.vdf   for steamcmd +run_app_build
//   steam/out/LAUNCH.txt              what to set in Steamworks, and how to upload
//   steam/out/output/                 steamcmd's build logs and cache (kept)
//
// usage: node steam/make-steam.cjs [--windows DIR] [--linux DIR] [--macos DIR]
//                                  [--desc TEXT] [--require windows,linux,macos]
// With no folders given, this system's own build in dist/ is used (what
// "npm run dist:steam" just made); other systems only by their option.
// --require: fail when one of those systems is missing.
//
// The Steam ids come from STEAM_APP_ID and STEAM_DEPOT_WINDOWS / _LINUX /
// _MACOS. They are never guessed: Steamworks numbers depots in the order they
// were made. A missing id leaves a placeholder (APP_ID, DEPOT_ID_LINUX…) in
// the script, which steamcmd refuses; an id that is set but not a number, or
// one depot id used twice, is an error.
const fs = require('node:fs');
const path = require('node:path');

const HERE = __dirname, DESK = path.join(HERE, '..'), OUT = path.join(HERE, 'out');
const PRODUCT = 'MSXTRACK Studio';
const OSES = {
  windows: {
    host: 'win32', dist: ['dist/win-unpacked'],
    launch: `${PRODUCT}.exe`,
    files: [`${PRODUCT}.exe`, 'resources/app.asar', 'resources/licenses/README.txt', 'LICENSE.electron.txt'],
  },
  linux: {
    host: 'linux', dist: ['dist/linux-unpacked'],
    launch: 'msxtrack-studio.sh',
    files: ['msxtrack-studio.sh', 'msxtrack-studio', 'resources/app.asar', 'resources/licenses/README.txt', 'resources/icon.png', 'LICENSE.electron.txt'],
  },
  macos: {
    host: 'darwin', dist: ['dist/mac-universal', 'dist/mac-arm64', 'dist/mac'],
    launch: `${PRODUCT}.app`,
    files: [`${PRODUCT}.app/Contents/MacOS/${PRODUCT}`, `${PRODUCT}.app/Contents/Resources/app.asar`, `${PRODUCT}.app/Contents/Resources/licenses/README.txt`, `${PRODUCT}.app/Contents/Info.plist`],
  },
};
// installers, packages and debug files: not for a depot (Steam installs the files as they are)
const NOT_SHIPPED = /\.(dmg|pkg|mpkg|AppImage|blockmap|msi|msix|msixbundle|appx|nupkg|deb|rpm|snap|flatpak|zip|7z|tar|gz|tgz|xz|bz2|pdb|dSYM)$/i;

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); if (!ok) fails++; };
const die = (msg) => { console.log(`FAIL ${msg}`); console.log('RESULT fails=1'); process.exit(1); };

// ---- the options: unknown ones and ones without a value are errors
const opts = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const m = /^--(windows|linux|macos|desc|require)$/.exec(argv[i]);
  if (!m) die(`unknown option ${JSON.stringify(argv[i])} (use --windows, --linux, --macos, --desc, --require)`);
  // (a description may start with --; a folder or list may not)
  if (i + 1 >= argv.length || (m[1] !== 'desc' && argv[i + 1].startsWith('--'))) die(`${argv[i]} needs a value`);
  if (m[1] in opts) die(`${argv[i]} is given twice`);
  opts[m[1]] = argv[++i];
}
const required = (opts.require || '').split(',').filter(Boolean);
for (const r of required) if (!OSES[r]) die(`--require: unknown system ${JSON.stringify(r)}`);

// ---- the Steam ids
const envId = (k) => {
  const raw = process.env[k];
  if (raw === undefined || raw.trim() === '') return null;
  const v = raw.trim();
  // (Steam ids are 32-bit)
  if (!/^[1-9]\d{0,9}$/.test(v) || Number(v) > 4294967295) die(`${k} is not a Steam id (a number): ${JSON.stringify(raw)}`);
  return v;
};
const appId = envId('STEAM_APP_ID');
const depotIds = Object.fromEntries(Object.keys(OSES).map((os) => [os, envId(`STEAM_DEPOT_${os.toUpperCase()}`)]));

// ---- where each system's program is
const newest = (dirs) => dirs.filter((d) => fs.existsSync(d)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
const given = Object.keys(OSES).some((os) => opts[os]);
const sources = {};
for (const [os, o] of Object.entries(OSES)) {
  if (opts[os]) sources[os] = path.resolve(opts[os]);
  else if (!given && process.platform === o.host) {
    const d = newest(o.dist.map((f) => path.join(DESK, f)));
    if (d) sources[os] = d;
  }
}
const CASELESS = process.platform === 'win32' || process.platform === 'darwin';
const inside = (p, dir) => {
  const r = CASELESS ? path.relative(dir.toLowerCase(), p.toLowerCase()) : path.relative(dir, p);
  return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
};
// a path as the system finds it (links followed); a part that is not there yet
// keeps its name under its nearest real parent
const real = (p) => {
  let head = path.resolve(p), tail = '';
  for (;;) {
    try { return path.join(fs.realpathSync(head), tail); } catch { /* up one */ }
    const up = path.dirname(head);
    if (up === head) return path.resolve(p);
    tail = path.join(path.basename(head), tail); head = up;
  }
};
for (const [os, src] of Object.entries(sources)) {
  if (!fs.existsSync(src) || !fs.statSync(src).isDirectory()) die(`${os}: no folder ${src}`);
  const a = real(src), b = real(OUT);
  if (inside(a, b) || inside(b, a)) die(`${os}: ${src} overlaps ${OUT}, which is made anew (copy it somewhere else first)`);
}

// ---- made anew: content, scripts, LAUNCH.txt (steamcmd's output/ is kept)
for (const d of ['content', 'scripts', 'LAUNCH.txt']) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'content'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'scripts'), { recursive: true });

const walk = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((d) => {
  const r = path.join(rel, d.name);
  return d.isDirectory() && !d.isSymbolicLink() ? [r + path.sep, ...walk(dir, r)] : [r];
});
const MAGIC = new Set(['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca']);
const isMachO = (p) => {
  try {
    const fd = fs.openSync(p, 'r'), b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd);
    return MAGIC.has(b.toString('hex'));
  } catch { return false; }
};
// the processors a Mach-O file is for (a universal file lists several)
const CPU = { 0x01000007: 'x86_64', 0x0100000c: 'arm64', 7: 'i386', 12: 'arm' };
function archs(p) {
  try {
    const fd = fs.openSync(p, 'r'), b = Buffer.alloc(8 + 20 * 8);
    fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd);
    const m = b.toString('hex', 0, 4);
    if (m === 'cafebabe') {                        // universal: big-endian header, then 20-byte entries
      const n = Math.min(b.readUInt32BE(4), 8);
      return Array.from({ length: n }, (_, i) => CPU[b.readUInt32BE(8 + i * 20)] || '?');
    }
    if (m === 'cffaedfe' || m === 'cefaedfe') return [CPU[b.readUInt32LE(4)] || '?'];   // one processor
    return [];
  } catch { return []; }
}
// an ELF program (not a library: those need no "can be run" flag)
const isElfExe = (p) => {
  if (/\.so(\.\d+)*$/.test(p)) return false;
  try {
    const fd = fs.openSync(p, 'r'), b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd);
    return b.toString('latin1') === '\x7fELF';
  } catch { return false; }
};

const found = {};
for (const [os, o] of Object.entries(OSES)) {
  const src = sources[os];
  if (!src) { if (required.includes(os)) check(`${os}: its program is there`, false, 'required'); else console.log(`(no ${os} program: left out)`); continue; }
  const to = path.join(OUT, 'content', os);
  // (symbolic links as they are: the frameworks inside a macOS .app need them)
  fs.cpSync(src, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  found[os] = to;
  for (const f of o.files) check(`${os}: has ${f}`, fs.existsSync(path.join(to, f)));
  const all = walk(to);
  // links: relative, and (followed all the way, as the system does) to
  // something inside the program
  const top = fs.realpathSync(to);
  const badLinks = all.filter((f) => {
    const p = path.join(to, f.replace(/[\\/]$/, ''));
    if (!fs.lstatSync(p).isSymbolicLink()) return false;
    if (path.isAbsolute(fs.readlinkSync(p))) return true;
    try { return !inside(fs.realpathSync(p), top); } catch { return true; }   // (nothing there, or a loop)
  });
  check(`${os}: links stay inside the program`, badLinks.length === 0, badLinks.slice(0, 5).join(', '));
  // what can be run keeps its "can be run" flag (the tar or upload can lose it)
  if (process.platform !== 'win32') {
    const exes = os === 'macos' ? all.filter((f) => !f.endsWith(path.sep) && !fs.lstatSync(path.join(to, f)).isSymbolicLink() && isMachO(path.join(to, f)))
      : os === 'linux' ? ['msxtrack-studio.sh', ...all.filter((f) => !f.endsWith(path.sep) && isElfExe(path.join(to, f)))] : [];
    const noExec = exes.filter((f) => !fs.existsSync(path.join(to, f)) || (fs.statSync(path.join(to, f)).mode & 0o111) === 0);
    if (exes.length) check(`${os}: its ${exes.length} programs can be run`, noExec.length === 0, noExec.slice(0, 5).join(', '));
  }
  // macOS: one program for Intel and Apple silicon (every Mach-O file has both)
  if (os === 'macos') {
    const machos = all.filter((f) => !f.endsWith(path.sep) && !fs.lstatSync(path.join(to, f)).isSymbolicLink() && isMachO(path.join(to, f)));
    const single = machos.filter((f) => { const a = archs(path.join(to, f)); return !(a.includes('x86_64') && a.includes('arm64')); });
    check(`${os}: its ${machos.length} programs are for Intel and Apple silicon`, machos.length > 0 && single.length === 0, single.slice(0, 5).map((f) => `${f}: ${archs(path.join(to, f)).join('+') || '?'}`).join(', '));
  }
  const extra = all.filter((f) => {
    const n = f.replace(/[\\/]$/, '');
    return NOT_SHIPPED.test(n) || (/\.exe$/i.test(n) && n !== o.launch && !/crashpad/i.test(n));
  });
  check(`${os}: no installers, packages or debug files inside`, extra.length === 0, extra.slice(0, 5).join(', '));
  const size = all.reduce((n, f) => { const st = fs.lstatSync(path.join(to, f)); return n + (st.isFile() ? st.size : 0); }, 0);
  console.log(`  ${os}: ${(size / 1048576).toFixed(0)} MB from ${path.relative(process.cwd(), src) || src}`);
}
check('at least one program', Object.keys(found).length > 0);

// ---- the ids for the systems found
const missing = [];
if (!appId) missing.push('STEAM_APP_ID');
const depotOf = (os) => depotIds[os] || (missing.push(`STEAM_DEPOT_${os.toUpperCase()}`), `DEPOT_ID_${os.toUpperCase()}`);
const depotList = Object.keys(found).map((os) => [os, depotOf(os)]);
const ids = depotList.map(([, id]) => id).filter((id) => /^\d+$/.test(id));
check('each depot has its own id', new Set(ids).size === ids.length && (!appId || !ids.includes(appId)), depotList.map(([os, id]) => `${os} ${id}`).join(', '));
if (missing.length) console.log(`NOTE not set: ${missing.join(', ')}. The script has placeholders there; set them and run this again before uploading`);

// ---- the SteamPipe script (paths in it are relative to the script's folder,
// LocalPath to ContentRoot)
const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n\t]/g, ' ')}"`;
const leftOut = Object.keys(OSES).filter((os) => !found[os]);
const desc = `${opts.desc || `${PRODUCT} ${require(path.join(DESK, 'package.json')).version}`}${leftOut.length ? ` (no ${leftOut.join(', ')})` : ''}`;
fs.writeFileSync(path.join(OUT, 'scripts', 'app_build.vdf'), `"AppBuild"
{
  "AppID" ${q(appId || 'APP_ID')}
  "Desc" ${q(desc)}
  "ContentRoot" "../content/"
  "BuildOutput" "../output/"
  "Preview" "0"
  "SetLive" ""
  "Depots"
  {
${depotList.map(([os, id]) => `    ${q(id)}
    {
      "FileMapping"
      {
        "LocalPath" ${q(`${os}/*`)}
        "DepotPath" "."
        "Recursive" "1"
      }
    }`).join('\n')}
  }
}
`);

const OSNAME = { windows: 'Windows', linux: 'Linux + SteamOS', macos: 'macOS' };
fs.writeFileSync(path.join(OUT, 'LAUNCH.txt'), `${PRODUCT}: what to set in Steamworks, and how to upload this build
${leftOut.length ? `\nNOTE: this build has no ${leftOut.join(', ')} program.\n` : ''}${missing.length ? `\nNOTE: not set when this was made: ${missing.join(', ')}. scripts/app_build.vdf has\nplaceholders there: set them and run desktop/steam/make-steam.cjs again (or edit\nthe script by hand) before uploading.\n` : ''}
1. SteamPipe > Depots: one depot for each system, its "Operating System"
   set to that system (and 64-bit only):
${Object.keys(found).map((os) => `     ${(depotIds[os] || `DEPOT_ID_${os.toUpperCase()}`).padEnd(18)} ${OSNAME[os]}`).join('\n')}

2. Installation > General Installation:
   Install Folder: MSXTRACK Studio
   Launch Options, one for each system (no arguments, Operating System set,
   CPU Architecture 64-bit):
${Object.keys(found).map((os) => `     ${OSNAME[os].padEnd(16)} Executable: ${OSES[os].launch}`).join('\n')}

   Linux: msxtrack-studio.sh starts the program with Chromium's sandbox when
   the system allows it (Steam cannot install the SUID-root chrome-sandbox),
   otherwise with --no-sandbox. It runs natively or in Steam Linux Runtime.
   macOS: the program needs macOS 13 or later (put that in the system
   requirements).

3. Upload, from the folder this file is in (steamcmd asks for the Steam
   Guard code the first time):
     steamcmd +login <account> +run_app_build "$PWD/scripts/app_build.vdf" +quit
   Upload from Linux or macOS: SteamPipe keeps a file's "can be run" flag
   only when it is uploaded from a system that has it. steamcmd's logs go to
   output/ next to scripts/.

4. SteamPipe > Builds: set the new build live on a branch (default, or a
   beta branch to try it first), then Publish.

Files: on Windows and Linux a Steam install does not register song files
(.mtk, .ptk and the other systems') or MIDI files with the system (no installer runs): songs are opened from the
program or dragged onto its window. macOS registers them from the app itself.
`);

// (a build that failed a check is not to be uploaded: no script for it)
if (fails) {
  fs.rmSync(path.join(OUT, 'scripts'), { recursive: true, force: true });
  fs.writeFileSync(path.join(OUT, 'LAUNCH.txt'), `This build failed ${fails} check(s) of desktop/steam/make-steam.cjs and is not\nready for Steam: fix them and run it again.\n`);
  console.log(`\nnot ready: ${path.relative(process.cwd(), OUT) || OUT}/content is there to look at, but no upload script`);
} else console.log(`\nwritten: ${path.relative(process.cwd(), OUT) || OUT}/{content,scripts/app_build.vdf,LAUNCH.txt}`);
console.log(fails ? `RESULT fails=${fails}` : 'RESULT fails=0');
process.exit(fails ? 1 : 0);
