/* Portable packages: the same tree the installer would lay down, zipped.
 *
 * The installer stage (cpp/tools/package.mjs stage()) is the definition of a
 * working layout: the native faces sit in the root next to <prefix>_shell/,
 * and shell/main.js findServer() resolves "<prefix>_cli.exe" through its
 * "here/.." candidate, so a folder copied verbatim runs without an install.
 * This tool rebuilds that folder from the current build outputs and archives
 * it, without invoking NSIS: a portable build must never need an installer
 * run to be produced or verified.
 *
 *   node work/portable-build.mjs [--arch win32-x64] [--apps inc,ipm,int] [--out DIR]
 *
 * Prints one line per artifact: PKG ARCH BYTES SHA256 FILE, then PORTABLE-OK.
 */
import fs from 'node:fs';
import { signTree } from '../tools/sign-payload.mjs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const CPP = path.join(ROOT, 'cpp');
const VERSION = process.env.INC_VERSION || '1.0.0-pre8';
const RELEASE = process.env.INC_RELEASE || 'v1.0pre8';
const argOf = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const ARCH = argOf('arch', 'win32-x64');
const OUT = path.resolve(ROOT, argOf('out', path.join('cpp', 'release', RELEASE, 'portable')));
const STAGE_ROOT = path.join(CPP, 'build', 'portable-stage');
const ICONS = path.join(CPP, '..', 'icons');
const SHELL_BUILD = path.join(ROOT, 'shell', 'build');

const APPS = [
  { dir: 'inc', prefix: 'inc', admin: 'inx', product: 'Infinity Cloud', package: 'InfinityCloud', faces: ['cli', 'gui', 'launcher'] },
  { dir: 'ipm', prefix: 'ipm', admin: 'ipmx', product: 'InfinityPackageManager', package: 'InfinityPackageManager', faces: ['cli', 'gui', 'launcher'] },
  { dir: 'int', prefix: 'int', admin: 'intx', product: 'Infinity Toolbox', package: 'InfinityToolbox', faces: ['cli', 'gui'] }
];
const ONLY = argOf('apps', '').split(',').map((s) => s.trim()).filter(Boolean);
const chosen = ONLY.length ? APPS.filter((a) => ONLY.indexOf(a.dir) >= 0) : APPS;

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function stage(app) {
  const source = path.join(CPP, 'out', app.dir);
  const folder = app.package + '_' + VERSION + '_' + ARCH + '_portable';
  const dest = path.join(STAGE_ROOT, folder);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const icon = path.join(ICONS, app.dir + '.ico');
  if (!fs.existsSync(icon)) throw new Error('missing product icon: ' + icon);
  fs.copyFileSync(icon, path.join(dest, app.dir + '.ico'));
  for (const mode of app.faces) {
    for (const prefix of [app.prefix, app.admin]) {
      const name = prefix + '_' + mode + '.exe';
      const file = path.join(source, name);
      if (!fs.existsSync(file)) throw new Error('missing C++ output: ' + file);
      fs.copyFileSync(file, path.join(dest, name));
    }
  }
  const from = path.join(SHELL_BUILD, app.prefix + '_gui-' + ARCH);
  const exe = path.join(from, app.prefix + '_gui.exe');
  if (!fs.existsSync(exe)) throw new Error('missing Electron shell: ' + exe + ' (run node shell/build.mjs)');
  const into = path.join(dest, app.prefix + '_shell');
  fs.cpSync(from, into, { recursive: true });
  fs.renameSync(path.join(into, app.prefix + '_gui.exe'), path.join(into, app.prefix + '_window.exe'));
  const signed = signTree(dest);
  console.log('  signed ' + signed.length + ' PE files in ' + folder);
  return { dest, folder };
}

function archive(folder) {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, folder + '.zip');
  fs.rmSync(file, { force: true });
  /* bsdtar ships with Windows and picks the container from the extension, so
   * a portable archive needs no third-party compressor on the build machine. */
  execFileSync('tar', ['-a', '-c', '-f', file, '-C', STAGE_ROOT, folder], { stdio: ['ignore', 'pipe', 'pipe'] });
  return file;
}

const produced = [];
for (const app of chosen) {
  const t0 = Date.now();
  const { folder } = stage(app);
  const file = archive(folder);
  const size = fs.statSync(file).size;
  const digest = sha256(file);
  produced.push({ app: app.package, arch: ARCH, size, sha256: digest, file });
  console.log([app.package, ARCH, size, digest, path.relative(ROOT, file), Math.round((Date.now() - t0) / 1000) + 's'].join(' '));
}
fs.writeFileSync(path.join(OUT, 'PORTABLE-' + ARCH + '.json'), JSON.stringify({ version: VERSION, arch: ARCH, built: new Date().toISOString(), artifacts: produced }, null, 2) + '\n');
console.log('PORTABLE-OK arch=' + ARCH + ' count=' + produced.length);
