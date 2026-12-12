// Checks a release build (npm run dist:dir) for what Playwright can't drive:
// the Electron fuses, no test-build flag, debugging switches refused in every
// spelling, ELECTRON_RUN_AS_NODE ignored. Needs a display (xvfb-run on Linux).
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

(async () => {
  const wire = await getCurrentFuseWire(exe);
  const on = (o) => wire[o] === '1'.charCodeAt(0) || wire[o] === 1 || wire[o] === '1';
  const want = {
    RunAsNode: false, EnableNodeOptionsEnvironmentVariable: false, EnableNodeCliInspectArguments: false,
    OnlyLoadAppFromAsar: true, EnableCookieEncryption: true, GrantFileProtocolExtraPrivileges: false,
    EnableEmbeddedAsarIntegrityValidation: true,
  };
  for (const [k, v] of Object.entries(want)) check(`fuse ${k} is ${v ? 'on' : 'off'}`, on(FuseV1Options[k]) === v, String(wire[FuseV1Options[k]]));

  const res = process.platform === 'darwin' ? path.join(exe, '..', '..', 'Resources') : path.join(path.dirname(exe), 'resources');
  const pkg = JSON.parse(asar.extractFile(path.join(res, 'app.asar'), 'package.json').toString());
  check('the app is not a test build', pkg.testBuild === undefined, JSON.stringify(pkg.testBuild));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msxrel-'));
  const run = (args, env = {}, timeout = 15000) => spawnSync(exe, [...args, `--user-data-dir=${tmp}`, '--no-sandbox'], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout,
  });
  // the program starts and keeps running (stopped by the timeout)
  const n = run(['-e', 'console.log("NODE"+(1+1))'], { ELECTRON_RUN_AS_NODE: '1' }, 8000);
  check('ELECTRON_RUN_AS_NODE does not run Node code, the program starts instead', !/NODE2/.test(n.stdout || '') && n.error?.code === 'ETIMEDOUT',
    `exit ${n.status} ${n.error?.code || ''} ${(n.stdout || '').trim().slice(0, 40)}`);
  for (const sw of ['remote-debugging-port=0', 'remote-debugging-pipe', 'remote-debugging-address=127.0.0.1', 'inspect', 'inspect=0', 'js-flags=--trace-gc', 'auto-open-devtools-for-tabs']) {
    for (const dash of ['--', '-']) {
      const d = run([`${dash}${sw}`]);
      check(`${dash}${sw} is refused`, d.status === 1 && /debugging switches/.test(d.stderr || ''), `exit ${d.status}`);
    }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
