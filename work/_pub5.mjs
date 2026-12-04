// _pub5.mjs - publish all five pre8 setups through tools/publish-electron.mjs,
// token via git credential fill (never printed). Arg --dry-run passes through.
import { spawnSync } from 'node:child_process';
const r = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.error('NO TOKEN'); process.exit(2); }
console.log('token ok, length=' + tok.length);
const dry = process.argv.includes('--dry-run');
let bad = 0;
for (const p of ['studio', 'inc', 'ipm', 'int', 'server']) {
  console.log('== ' + p);
  const out = spawnSync(process.execPath, ['tools/publish-electron.mjs', p, '--tag', 'v1.0.0-pre8'].concat(dry ? ['--dry-run'] : []),
    { env: Object.assign({}, process.env, { GH_TOKEN: tok }), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const text = String(out.stdout || '') + String(out.stderr || '');
  console.log(text.trim().split(/\r?\n/).slice(-7).join('\n'));
  if (out.status !== 0) { console.log('PUB-' + p.toUpperCase() + ' exit=' + out.status); bad++; }
}
console.log('PUB5 ' + (bad === 0 ? 'OK' : 'FAIL ' + bad));
process.exit(bad);
