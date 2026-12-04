// work/test-install-verify.mjs - integration probe for the post-install
// per-file verification: positive (manifest true -> silent install exits 0,
// integrity.ok + VERIFIED log) and negative (payload mutated after hashing
// -> install exits nonzero, no marker, BAD line). Compiles the same
// nsiVerifyLines block the real packagers ship.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stageVerifier, nsiVerifyLines } from '../tools/install-verify.mjs';

const ROOT = process.cwd();
const MAKENSIS = 'C:/Program Files (x86)/NSIS/makensis.exe';
const TMPBASE = process.env.TEMP || process.env.TMP || 'C:/Windows/Temp';
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('ok ' + name); }
  else { fail++; console.log('FAIL ' + name + (extra === undefined ? '' : ' [' + extra + ']')); }
}

function runCase(tag, breakAfterManifest) {
  const dir = path.join(ROOT, 'work', '_ivtest', tag);
  const inst = path.join(TMPBASE, 'ivtest-' + tag);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(inst, { recursive: true, force: true });
  const payload = path.join(dir, 'payload');
  fs.mkdirSync(path.join(payload, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(payload, 'a.txt'), 'hello integrity\n');
  fs.writeFileSync(path.join(payload, 'sub', 'b.bin'), Buffer.alloc(1024, 7));
  const mf = stageVerifier(payload);
  if (breakAfterManifest) fs.appendFileSync(path.join(payload, 'a.txt'), 'X');
  const exe = path.join(dir, tag + '.exe');
  const nsi = [
    'Unicode true',
    '!include "LogicLib.nsh"',
    'OutFile "' + exe.split(path.sep).join('/') + '"',
    /* InstallDir must stay native backslash: NSIS strips '/' run-time, which degrades $INSTDIR (probed 43 -> 37 chars) and breaks every $INSTDIR\ call. */
    'InstallDir "' + inst + String.fromCharCode(34),
    'RequestExecutionLevel user',
    'Section',
    '  SetOutPath "$INSTDIR"',
    '  File "a.txt"',
    '  File /r "sub"',
    ...nsiVerifyLines(true),
    'SectionEnd',
    ''
  ].join('\r\n');
  /* NSIS resolves File paths against the script's directory: keep t.nsi in
   * the payload, exactly like package.mjs writes setup.nsi into its payload. */
  const nsiPath = path.join(payload, 't.nsi');
  fs.writeFileSync(nsiPath, nsi, 'utf8');
  const mk = spawnSync(MAKENSIS, ['/V2', '/INPUTCHARSET', 'UTF8', nsiPath], { cwd: payload, encoding: 'utf8' });
  ok(mk.status === 0, tag + ' makensis', String(mk.stderr || mk.stdout || '').slice(0, 300));
  if (mk.status !== 0) return null;
  const run = spawnSync(exe, ['/S'], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
  const logPath = path.join(inst, 'integrity.log');
  const log = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
  const marked = fs.existsSync(path.join(inst, 'integrity.ok'));
  const shell = { status: run.status, marked: marked, log: log, files: mf.files.length, inst: inst };
  fs.rmSync(inst, { recursive: true, force: true });
  return shell;
}

const good = runCase('good', false);
if (good) {
  ok(good.status === 0, 'good install exit=0', 'exit=' + good.status);
  ok(good.marked, 'good integrity.ok written');
  ok(good.log.indexOf('VERIFIED ok=' + good.files + ' bad=0 count=' + good.files) >= 0, 'good VERIFIED line', good.log.trim().split(/\r?\n/).pop());
  ok((good.log.match(/^OK /gm) || []).length === good.files, 'good one OK per file');
}
const bad = runCase('bad', true);
if (bad) {
  ok(bad.status !== 0, 'bad install exit!=0', 'exit=' + bad.status);
  ok(!bad.marked, 'bad no integrity.ok');
  ok(/^BAD a\.txt/m.test(bad.log), 'bad names the tampered file', bad.log.trim().split(/\r?\n/).slice(-2).join(' | '));
}
fs.rmSync(path.join(ROOT, 'work', '_ivtest'), { recursive: true, force: true });
console.log('TEST-INSTALL-VERIFY pass=' + pass + ' fail=' + fail);
process.exit(fail === 0 && pass >= 8 ? 0 : 1);
