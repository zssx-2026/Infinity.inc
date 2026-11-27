/* Release hashes: every shippable artifact in one manifest.
 *
 * A hash is only useful next to the thing it describes, so this walks the
 * release directory itself (installers in the root, portable archives in
 * portable/) and derives the platform and architecture from the file name,
 * which is the only place that information is guaranteed to agree with the
 * bytes. Nothing is guessed: an unrecognised name fails the run instead of
 * being labelled "unknown".
 *
 *   node work/release-hashes.mjs [--dir cpp/release/v1.0pre8]
 *
 * Writes SHA256SUMS.txt (coreutils format) and MANIFEST.json, then prints one
 * line per artifact and RELEASE-HASHES OK n=<count>.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = process.cwd();
const argOf = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const DIR = path.resolve(ROOT, argOf('dir', path.join('cpp', 'release', 'v1.0pre8')));
const VERSION = process.env.INC_VERSION || '1.0.0-pre8';

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(exe|zip|msi|dmg|AppImage|tar\.gz)$/i.test(name)) out.push(full);
  }
  return out;
}

/* File names carry "<Product>_<version>_<platform>_<arch>_<kind>". The platform
 * token is the only authority for what the bytes run on, so it is parsed, not
 * inferred from the extension. */
function describe(name) {
  const m = /^(.+?)_([0-9][^_]*)_(win64|winarm64|win32|darwin-arm64|darwin-x64|linux-x64|linux-arm64)_(setup|portable)\.(exe|zip)$/i.exec(name);
  if (!m) return null;
  const platform = m[3].toLowerCase();
  const kind = m[4].toLowerCase();
  let os = 'windows';
  let arch = platform;
  if (platform === 'win64') arch = 'x64';
  else if (platform === 'winarm64') arch = 'arm64';
  else if (platform === 'win32') arch = 'ia32';
  else if (platform.indexOf('darwin-') === 0) { os = 'macos'; arch = platform.slice(7); }
  else if (platform.indexOf('linux-') === 0) { os = 'linux'; arch = platform.slice(6); }
  return { product: m[1], version: m[2], os, arch, kind, ext: m[5].toLowerCase() };
}

const files = fs.existsSync(DIR) ? walk(DIR, []).sort() : [];
if (!files.length) { console.log('no artifacts under ' + DIR); process.exit(2); }
const entries = [];
const bad = [];
for (const file of files) {
  const name = path.basename(file);
  const meta = describe(name);
  if (!meta) { bad.push(path.relative(DIR, file)); continue; }
  const bytes = fs.readFileSync(file);
  entries.push({
    file: path.relative(DIR, file).split(path.sep).join('/'),
    name,
    bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    ...meta
  });
}
if (bad.length) { console.log('unrecognised artifact names: ' + bad.join(', ')); process.exit(3); }

entries.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
const sums = entries.map((e) => e.sha256 + '  ' + e.file).join('\n') + '\n';
fs.writeFileSync(path.join(DIR, 'SHA256SUMS.txt'), sums, 'utf8');
const manifest = {
  release: path.basename(DIR),
  version: VERSION,
  generated: new Date().toISOString(),
  artifacts: entries
};
const tmp = path.join(DIR, 'MANIFEST.json.tmp');
fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
fs.renameSync(tmp, path.join(DIR, 'MANIFEST.json'));
for (const e of entries) {
  console.log([e.os, e.arch, e.kind, e.bytes, e.sha256, e.file].join(' '));
}
console.log('RELEASE-HASHES OK n=' + entries.length);
