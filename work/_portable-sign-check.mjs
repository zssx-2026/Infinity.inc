import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const zips = [
  'InfinityCloud_1.0.0-pre8_win32-x64_portable.zip',
  'InfinityPackageManager_1.0.0-pre8_win32-x64_portable.zip',
  'InfinityToolbox_1.0.0-pre8_win32-x64_portable.zip',
  'InfinityCloud_1.0.0-pre8_win32-arm64_portable.zip',
  'InfinityPackageManager_1.0.0-pre8_win32-arm64_portable.zip',
  'InfinityToolbox_1.0.0-pre8_win32-arm64_portable.zip',
];
const dir = mkdtempSync(join(tmpdir(), 'zipsig3-'));
for (const z of zips) {
  const zp = join(process.cwd(), 'cpp', 'release', 'v1.0pre8', 'portable', z);
  const r = spawnSync('tar', ['-xf', zp, '-C', dir, '--include', '*.exe'], { encoding: 'utf8', maxBuffer: 64*1024*1024 });
  if (r.status !== 0) console.log(z + ' EXTRACT-WARN: ' + (r.stderr || '').trim().slice(0, 160));
}
console.log('roots: ' + (existsSync(dir) ? readdirSync(dir).join(', ') : 'none'));
const s = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(process.cwd(), 'work', '_sigscan.ps1'), dir], { encoding: 'utf8', maxBuffer: 64*1024*1024 });
console.log((s.stdout || '').trim());
if (s.status !== 0) console.log('ps1 exit=' + s.status + ' err=' + (s.stderr || '').slice(0, 300));
rmSync(dir, { recursive: true, force: true });
process.exit(s.status ?? 0);
