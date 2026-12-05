// work/_probeB.mjs - nsExec evidence probe v5.
// v4 finding: section RAN (ran.txt existed) but $INSTDIR expanded to 'C:UsersREDMI...' -
// every separator was stripped, because the probe fed InstallDir a forward-slash path
// (inst.split(path.sep).join('/')). v5 keeps the nsiVerifyLines call line intact but
// passes InstallDir in native backslash form, and logs StrLen + $TEMP + $OUTDIR too.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildManifest } from '../tools/install-verify.mjs';

const ROOT = process.cwd();
const MAKENSIS = 'C:/Program Files (x86)/NSIS/makensis.exe';
const TMP = process.env.TEMP || 'C:/Windows/Temp';
const d = path.join(ROOT, 'work', '_ivB');
const inst = path.join(TMP, 'ivB-probe');
const ranMarker = path.join(TMP, 'ivb-ran.txt');
for (const p of [d, inst, ranMarker]) fs.rmSync(p, { recursive: true, force: true });
fs.mkdirSync(d, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'tools', 'verify-integrity.ps1'), path.join(d, 'verify-integrity.ps1'));
fs.writeFileSync(path.join(d, 'a.txt'), 'hello');
const mf = buildManifest(d);
fs.writeFileSync(path.join(d, 'integrity.json'), JSON.stringify(mf, null, 1));
console.log('mf=' + mf.files.length);

function build(tag, installDirLine) {
  const exe = path.join(d, 'probe-' + tag + '.exe');
  const nsi = [
    'Unicode true',
    'OutFile "' + exe.split(path.sep).join('/') + '"',
    installDirLine,
    'RequestExecutionLevel user',
    'Section',
    '  StrLen $R2 "$INSTDIR"',
    '  FileOpen $R0 "$TEMP\\ivb-ran.txt" w',
    '  FileWrite $R0 "' + tag + ' len=$R2 dir=$INSTDIR temp=$TEMP outdir=$OUTDIR"',
    '  FileClose $R0',
    '  SetOutPath "$INSTDIR"',
    '  File "verify-integrity.ps1"',
    '  File "integrity.json"',
    "  nsExec::ExecToStack '\"$SYSDIR\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe\" -NoProfile -ExecutionPolicy Bypass -File \"$INSTDIR\\\\verify-integrity.ps1\" -Root \"$INSTDIR\" -Manifest \"$INSTDIR\\\\integrity.json\" -LogPath \"$INSTDIR\\\\integrity.log\"'",
    '  Pop $R9',
    '  Pop $R8',
    '  FileOpen $R1 "$INSTDIR\\result.txt" w',
    '  FileWrite $R1 "exit=$R9 out=$R8"',
    '  FileClose $R1',
    'SectionEnd',
    ''
  ].join('\r\n');
  const nsiPath = path.join(d, 'probe-' + tag + '.nsi');
  fs.writeFileSync(nsiPath, nsi, 'utf8');
  const mk = spawnSync(MAKENSIS, ['/V2', '/INPUTCHARSET', 'UTF8', nsiPath], { cwd: d, encoding: 'utf8' });
  if (mk.status !== 0) { console.log(tag + ' makensis FAIL ' + (mk.stdout || '') + (mk.stderr || '')); return null; }
  console.log(tag + ' makensis ok exe=' + fs.statSync(exe).size);
  return exe;
}

function run(tag, exe) {
  if (fs.existsSync(ranMarker)) fs.rmSync(ranMarker);
  fs.rmSync(inst, { recursive: true, force: true });
  const run = spawnSync(exe, ['/S'], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const read = p => (fs.existsSync(p) ? JSON.stringify(fs.readFileSync(p, 'utf8')) : 'MISSING');
  console.log('--- ' + tag + ' install status=' + run.status + ' signal=' + run.signal + (run.error ? ' err=' + run.error.message : ''));
  console.log(tag + ' ran=' + read(ranMarker));
  console.log(tag + ' inst=' + fs.existsSync(inst) + (fs.existsSync(inst) ? ' ' + JSON.stringify(fs.readdirSync(inst)) : ''));
  console.log(tag + ' result=' + read(path.join(inst, 'result.txt')));
  console.log(tag + ' log=' + read(path.join(inst, 'integrity.log')));
  console.log(tag + ' marker=' + fs.existsSync(path.join(inst, 'integrity.ok')));
}

const exeA = build('fwd', 'InstallDir "' + inst.split(path.sep).join('/') + '"');
const exeB = build('bs', 'InstallDir "' + inst + '"');
if (exeA) run('fwd', exeA);
if (exeB) run('bs', exeB);
if (fs.existsSync(ranMarker)) fs.rmSync(ranMarker);
fs.rmSync(inst, { recursive: true, force: true });
fs.rmSync(d, { recursive: true, force: true });
