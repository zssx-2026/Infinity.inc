import { spawnSync } from 'node:child_process';
const git = (args) => spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64*1024*1024 });
const cred = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
const token = (cred.stdout.split(/\r?\n/).find(l => l.startsWith('password=')) || '').slice(9);
const ls = git(['ls-tree', '-r', 'HEAD']).stdout; // mode SP type SP sha TAB path
const local = new Map();
for (const line of ls.split('\n')) {
  const m = line.match(/^(\d+) (\w+) ([0-9a-f]+)\t(.+)$/);
  if (m) local.set(m[4], { mode: m[1], type: m[2], sha: m[3] });
}
const r = await fetch('https://api.github.com/repos/zssx-2026/Infinity.inc/git/trees/329344742b5b2679b07a9263d8d838df4b99a5d2?recursive=1', { headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' } });
const rt = await r.json();
console.log('remote truncated=' + rt.truncated + ' entries=' + rt.tree.length);
const changed = [".gitignore","cpp/tools/package.mjs","docs/DOWNLOADS-v1.0pre8.md","docs/FEATURE-streaming-preview.md","tools/pack-electron.mjs","tools/sign-payload.mjs","work/SPEC-installer-wizard.md","work/TASKS.md","work/_qa-assets.mjs","work/_upload-fix-stale.mjs","work/_upload-pre8-all.mjs","work/nsis-wizard/DESIGN.md","work/nsis-wizard/license.txt","work/nsis-wizard/skeleton.nsi","work/pages-gate/functions/_lib/assets.js","work/pages-gate/functions/api/catalog.js","work/pages-gate/functions/cdn/[asset].js","work/pages-gate/functions/dl/[asset].js","work/portable-build.mjs","work/release-binaries-manifest.json","work/verify-gate/index.html"];
const rmap = new Map(rt.tree.filter(e => e.type === 'blob').map(e => [e.path, e]));
let bad = 0;
for (const p of changed) {
  const L = local.get(p), R = rmap.get(p);
  if (!R) { console.log('MISSING remote: ' + p); bad++; continue; }
  if (!L) { console.log('MISSING local: ' + p); bad++; continue; }
  const flags = (L.sha !== R.sha ? 'SHA-DIFF' : '') + (L.mode !== R.mode ? ' MODE-DIFF local=' + L.mode + ' remote=' + R.mode : '');
  if (flags) { console.log(p + ' -> ' + flags); bad++; }
}
// deletions must be gone remotely
for (const d of ['work/pages-gate/functions/_lib/captcha.js', 'work/pages-gate/functions/api/verify.js']) {
  if (rmap.has(d)) { console.log('STILL PRESENT remotely: ' + d); bad++; } else console.log('deleted ok: ' + d);
}
console.log(bad === 0 ? 'TREE-COMPARE OK (remote == local HEAD for all 23 paths)' : 'TREE-COMPARE BAD=' + bad);
