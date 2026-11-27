/* Refresh resources/app for every staged shell prefix from the source tree,
 * the same three files shell/build.mjs writes (main.js, preload.js, downloads.js)
 * plus ui/. Used when only the chrome changed and the Electron runtime does not
 * need to be re-extracted. */
const fs = require('node:fs');
const path = require('node:path');
const HERE = path.resolve('shell');
const OUT = path.join(HERE, 'build');
const uiSrc = path.join(HERE, '..', 'work', 'webview2', 'ui');
const prefixes = fs.readdirSync(OUT).filter((n) => /_gui-win32-x64$/.test(n));
let touched = 0;
for (const p of prefixes) {
  const appDir = path.join(OUT, p, 'resources', 'app');
  if (!fs.existsSync(appDir)) { console.log('skip (no app dir) ' + p); continue; }
  for (const f of ['main.js', 'preload.js', 'downloads.js']) {
    fs.copyFileSync(path.join(HERE, f), path.join(appDir, f));
  }
  fs.rmSync(path.join(appDir, 'ui'), { recursive: true, force: true });
  fs.cpSync(uiSrc, path.join(appDir, 'ui'), { recursive: true });
  const mainSize = fs.statSync(path.join(appDir, 'main.js')).size;
  const srcSize = fs.statSync(path.join(HERE, 'main.js')).size;
  console.log('staged ' + p + ' main.js=' + mainSize + (mainSize === srcSize ? ' MATCH' : ' STALE'));
  touched++;
}
console.log('STAGE-APP OK prefixes=' + touched);
