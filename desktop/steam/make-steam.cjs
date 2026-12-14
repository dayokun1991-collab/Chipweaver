// Puts the unpacked programs (npm run dist:dir on each system, or the
// "Steam build" workflow) together for a Steam upload, checks them, and
// writes the SteamPipe scripts:
//
//   steam/out/content/windows   the Windows program  (depot for Windows)
//   steam/out/content/linux     the Linux program    (depot for Linux / SteamOS)
//   steam/out/content/macos     the macOS program    (depot for macOS)
//   steam/out/scripts/app_build.vdf   for steamcmd +run_app_build
//   steam/out/LAUNCH.txt              the launch options to set in Steamworks
//
// usage: node steam/make-steam.cjs [--windows DIR] [--linux DIR] [--macos DIR] [--desc TEXT]
// Without a folder, a system's is looked for in dist/ (what dist:dir makes
// there); a system with no program is left out. The Steam ids come from
// STEAM_APP_ID and STEAM_DEPOT_WINDOWS / _LINUX / _MACOS (a depot id defaults
// to the app id + 1, + 2, + 3, the order Steamworks gives them out in).
const fs = require('node:fs');
const path = require('node:path');

const HERE = __dirname, DESK = path.join(HERE, '..'), OUT = path.join(HERE, 'out');
const PRODUCT = 'MSXTRACK Studio';
const OSES = {
  windows: {
    find: ['dist/win-unpacked'],
    launch: `${PRODUCT}.exe`, exec: [],
    files: [`${PRODUCT}.exe`, 'resources/app.asar', 'resources/licenses/README.txt', 'LICENSE.electron.txt'],
  },
  linux: {
    find: ['dist/linux-unpacked'],
    launch: 'msxtrack-studio.sh', exec: ['msxtrack-studio.sh', 'msxtrack-studio', 'chrome_crashpad_handler'],
    files: ['msxtrack-studio.sh', 'msxtrack-studio', 'resources/app.asar', 'resources/licenses/README.txt', 'resources/icon.png', 'LICENSE.electron.txt'],
  },
  macos: {
    find: ['dist/mac-universal', 'dist/mac-arm64', 'dist/mac'],
    launch: `${PRODUCT}.app`, exec: [`${PRODUCT}.app/Contents/MacOS/${PRODUCT}`],
    files: [`${PRODUCT}.app/Contents/MacOS/${PRODUCT}`, `${PRODUCT}.app/Contents/Resources/app.asar`, `${PRODUCT}.app/Contents/Resources/licenses/README.txt`, `${PRODUCT}.app/Contents/Info.plist`],
  },
};

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : undefined; };
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`); if (!ok) fails++; };

const files = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((d) => {
  const r = path.join(rel, d.name);
  return d.isDirectory() && !d.isSymbolicLink() ? files(dir, r) : [r];
});
const size = (dir) => files(dir).reduce((n, f) => { const st = fs.lstatSync(path.join(dir, f)); return n + (st.isSymbolicLink() ? 0 : st.size); }, 0);

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'content'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'scripts'), { recursive: true });

const found = {};
for (const [os, o] of Object.entries(OSES)) {
  const given = arg(os);
  const src = given ? path.resolve(given) : o.find.map((f) => path.join(DESK, f)).find((f) => fs.existsSync(f));
  if (!src) { console.log(`(no ${os} program: left out)`); continue; }
  if (!fs.existsSync(src)) { check(`${os}: the folder ${src} is there`, false); continue; }
  const to = path.join(OUT, 'content', os);
  // (symbolic links as they are: the frameworks inside a macOS .app need them)
  fs.cpSync(src, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
  found[os] = to;
  for (const f of o.files) check(`${os}: has ${f}`, fs.existsSync(path.join(to, f)));
  if (process.platform !== 'win32') {
    for (const f of o.exec) {
      const p = path.join(to, f);
      check(`${os}: ${f} can be run`, fs.existsSync(p) && (fs.statSync(p).mode & 0o111) !== 0);
    }
  }
  // Steam installs the files as they are: no installer, updater or blockmap
  const extra = files(to).filter((f) => /\.(exe|dmg|AppImage|blockmap|msi|zip)$/i.test(f) && f !== o.launch && !/crashpad|squirrel/i.test(f));
  check(`${os}: no installers inside`, extra.length === 0, extra.join(', '));
  console.log(`  ${os}: ${(size(to) / 1048576).toFixed(0)} MB from ${path.relative(process.cwd(), src) || src}`);
}
check('at least one program', Object.keys(found).length > 0);

// the SteamPipe script: one depot a system; the content is relative to the script
const appId = process.env.STEAM_APP_ID || '';
const num = (v) => /^\d+$/.test(v);
if (!num(appId)) console.log('NOTE STEAM_APP_ID is not set: the script has APP_ID and DEPOT_ID_* in place of the ids');
const ids = { windows: 1, linux: 2, macos: 3 };
const depotId = (os) => {
  const v = process.env[`STEAM_DEPOT_${os.toUpperCase()}`];
  if (num(v || '')) return v;
  return num(appId) ? String(Number(appId) + ids[os]) : `DEPOT_ID_${os.toUpperCase()}`;
};
const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const desc = arg('desc') || `${PRODUCT} ${require(path.join(DESK, 'package.json')).version}`;
const depots = Object.keys(found).map((os) => `    ${q(depotId(os))}
    {
      "FileMapping"
      {
        "LocalPath" ${q(`../content/${os}/*`)}
        "DepotPath" "."
        "Recursive" "1"
      }
    }`).join('\n');
fs.writeFileSync(path.join(OUT, 'scripts', 'app_build.vdf'), `"AppBuild"
{
  "AppID" ${q(num(appId) ? appId : 'APP_ID')}
  "Desc" ${q(desc)}
  "ContentRoot" "../content/"
  "BuildOutput" "../output/"
  "Preview" "0"
  "SetLive" ""
  "Depots"
  {
${depots}
  }
}
`);

const launch = Object.keys(found).map((os) => {
  const o = OSES[os];
  return `${os.padEnd(8)} executable: ${o.launch}${os === 'macos' ? '   (the .app itself)' : ''}`;
}).join('\n');
fs.writeFileSync(path.join(OUT, 'LAUNCH.txt'), `${PRODUCT}: Steamworks settings
(App Admin > Installation > General Installation)

Launch options, one for each system, no arguments:
${launch}

Linux: msxtrack-studio.sh starts the program with Chromium's sandbox when
the system allows it (Steam cannot install the SUID-root chrome-sandbox),
otherwise with --no-sandbox. Steam Linux Runtime is not needed.

Depots (SteamPipe > Depots): one for each system, with its operating system set:
${Object.keys(found).map((os) => `  ${depotId(os)}  ${os}`).join('\n')}

Upload (needs your Steamworks account; Steam Guard asks for a code once):
  steamcmd +login <account> +run_app_build "${path.join(OUT, 'scripts', 'app_build.vdf')}" +quit
Upload the Linux and macOS depots from Linux or macOS: SteamPipe keeps the
"can be run" flag of a file only when it is uploaded from a system that has it.
`);

console.log(`\nwritten: ${path.relative(process.cwd(), OUT) || OUT}/{content,scripts/app_build.vdf,LAUNCH.txt}`);
console.log(fails ? `RESULT fails=${fails}` : 'RESULT fails=0');
process.exit(fails ? 1 : 0);
