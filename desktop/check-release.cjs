// Checks a release build (npm run dist:dir) for what Playwright can't drive:
// the Electron fuses, no test-build flag, debugging switches refused in every
// spelling, ELECTRON_RUN_AS_NODE ignored; on Linux, the AppImage next to it
// (if built): its desktop entry, and the same program inside, file for file. Needs a display
// (xvfb-run on Linux).
// usage: node check-release.cjs [dist/linux-unpacked/msxtrack-studio]
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
const asar = require('@electron/asar');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const exe = path.resolve(process.argv[2] || 'dist/linux-unpacked/msxtrack-studio');
let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`); if (!ok) fails++; };

// every file of the program in dir (relative paths)
const files = (dir, rel = '') => fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((d) => {
  const r = path.join(rel, d.name);
  return d.isDirectory() ? files(dir, r) : [r];
});
async function fuses(bin, label = '') {
  const wire = await getCurrentFuseWire(bin);
  const on = (o) => wire[o] === '1'.charCodeAt(0) || wire[o] === 1 || wire[o] === '1';
  const want = {
    RunAsNode: false, EnableNodeOptionsEnvironmentVariable: false, EnableNodeCliInspectArguments: false,
    OnlyLoadAppFromAsar: true, EnableCookieEncryption: true, GrantFileProtocolExtraPrivileges: false,
    EnableEmbeddedAsarIntegrityValidation: true,
  };
  for (const [k, v] of Object.entries(want)) check(`${label}fuse ${k} is ${v ? 'on' : 'off'}`, on(FuseV1Options[k]) === v, String(wire[FuseV1Options[k]]));
}

(async () => {
  await fuses(exe);

  const res = process.platform === 'darwin' ? path.join(exe, '..', '..', 'Resources') : path.join(path.dirname(exe), 'resources');
  const pkg = JSON.parse(asar.extractFile(path.join(res, 'app.asar'), 'package.json').toString());
  check('the app is not a test build', pkg.testBuild === undefined, JSON.stringify(pkg.testBuild));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msxrel-'));
  const run = (args, env = {}, timeout = 15000) => spawnSync(exe, [...args, `--user-data-dir=${tmp}`, '--no-sandbox'], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout,
  });
  // the program starts: its page says it is ready (MSXDESK_SMOKE: it then quits)
  const smoke = { MSXDESK_SMOKE: '1' };
  const s = run([], smoke, 60000);
  check('the program starts and its page gets ready', /MSXDESK READY/.test(s.stdout || ''), `exit ${s.status} ${s.error?.code || ''}`);
  const n = run(['-e', 'console.log("NODE"+(1+1))'], { ELECTRON_RUN_AS_NODE: '1', ...smoke }, 60000);
  check('ELECTRON_RUN_AS_NODE does not run Node code, the program starts instead', !/NODE2/.test(n.stdout || '') && /MSXDESK READY/.test(n.stdout || ''),
    `exit ${n.status} ${n.error?.code || ''} ${(n.stdout || '').trim().slice(0, 40)}`);
  for (const sw of ['remote-debugging-port=0', 'remote-debugging-pipe', 'remote-debugging-io-pipes=3,4', 'remote-debugging-address=127.0.0.1',
    'remote-allow-origins=*', 'inspect', 'inspect=0', 'inspect-brk', 'inspect-brk=0', 'inspect-port=0', 'inspect-publish-uid=http',
    'js-flags=--trace-gc', 'auto-open-devtools-for-tabs']) {
    for (const dash of ['--', '-']) {
      const d = run([`${dash}${sw}`]);
      check(`${dash}${sw} is refused`, d.status === 1 && /debugging switches/.test(d.stderr || ''), `exit ${d.status}`);
    }
  }
  // a copy of the program named "electron" (which Electron does not count as
  // packaged) refuses them too
  if (process.platform === 'linux') {
    const copy = path.join(path.dirname(exe), 'electron');
    try {
      fs.linkSync(exe, copy);
      const d = spawnSync(copy, ['--remote-debugging-port=0', `--user-data-dir=${tmp}`, '--no-sandbox'], { encoding: 'utf8', timeout: 15000 });
      check('a copy named "electron" refuses them too', d.status === 1 && /debugging switches/.test(d.stderr || ''), `exit ${d.status}`);
    } finally { fs.rmSync(copy, { force: true }); }
  }
  fs.rmSync(tmp, { recursive: true, force: true });

  // the AppImage of the same build: its desktop entry starts it sandboxed and
  // opens songs; the app inside is this one
  const dist = path.resolve(path.dirname(exe), '..');
  const img = process.platform === 'linux' && fs.existsSync(dist) ? fs.readdirSync(dist).find((f) => f.endsWith('.AppImage')) : null;
  if (img) {
    const x = fs.mkdtempSync(path.join(os.tmpdir(), 'msximg-'));
    const e = spawnSync(path.join(dist, img), ['--appimage-extract'], { cwd: x, encoding: 'utf8', timeout: 120000 });
    const root = path.join(x, 'squashfs-root');
    const desk = fs.existsSync(root) ? fs.readdirSync(root).find((f) => f.endsWith('.desktop')) : null;
    const entry = desk ? fs.readFileSync(path.join(root, desk), 'utf8') : '';
    check(`${img}: has a desktop entry`, !!desk, `extract exit ${e.status}`);
    check(`${img}: the desktop entry starts it sandboxed and opens songs`, /^Exec=AppRun %U$/m.test(entry) && !/no-sandbox/.test(entry),
      (entry.match(/^Exec=.*$/m) || [''])[0]);
    const mimes = require('./package.json').build.fileAssociations.map((f) => f.mimeType);
    const listed = ((entry.match(/^MimeType=(.*)$/m) || [])[1] || '').split(';');
    const missing = [...mimes, 'audio/midi'].filter((m) => !listed.includes(m));
    check(`${img}: the desktop entry is for the songs of every system and MIDI files`, !missing.length, missing.join(', '));
    // the program inside is this one, file for file (its fuses too)
    const dir = path.dirname(exe);
    const differ = fs.existsSync(root) ? files(dir).filter((r) => {
      const a = path.join(dir, r), b = path.join(root, r);
      return !fs.existsSync(b) || !fs.readFileSync(a).equals(fs.readFileSync(b));
    }) : ['(not extracted)'];
    check(`${img}: the program inside is the same, file for file`, differ.length === 0, differ.slice(0, 5).join(', '));
    const innerExe = path.join(root, path.basename(exe));
    if (fs.existsSync(innerExe)) await fuses(innerExe, `${img}: `);
    fs.rmSync(x, { recursive: true, force: true });
  } else console.log('(no AppImage next to this build: not checked)');
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
