// Checks a release build (npm run dist:dir) for what Playwright can't drive:
// the Electron fuses, debugging switches refused, ELECTRON_RUN_AS_NODE ignored.
// usage: node check-release.cjs [dist/linux-unpacked/msxtrack-studio]
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses');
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
  };
  for (const [k, v] of Object.entries(want)) check(`fuse ${k} is ${v ? 'on' : 'off'}`, on(FuseV1Options[k]) === v, String(wire[FuseV1Options[k]]));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msxrel-'));
  const run = (args, env = {}) => spawnSync(exe, [...args, `--user-data-dir=${tmp}`, '--no-sandbox'], {
    env: { ...process.env, ...env }, encoding: 'utf8', timeout: 20000,
  });
  const n = run(['-e', 'console.log("NODE"+(1+1))'], { ELECTRON_RUN_AS_NODE: '1' });
  check('ELECTRON_RUN_AS_NODE does not run Node code', !/NODE2/.test(n.stdout || ''), (n.stdout || '').trim().slice(0, 60));
  const d = run(['--remote-debugging-port=0']);
  check('--remote-debugging-port is refused', d.status === 1 && /debugging switches/.test(d.stderr || ''), `exit ${d.status}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`RESULT fails=${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
