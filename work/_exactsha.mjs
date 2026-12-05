import { spawnSync } from 'node:child_process';
const git = (a) => spawnSync('git', a, { encoding: 'utf8', maxBuffer: 64*1024*1024 });
// exact blob sha as git computes: hash-object on the same content already in index
const idx = git(['ls-files', '-s', '.gitignore', 'work/nsis-wizard/license.txt', 'work/nsis-wizard/skeleton.nsi']);
console.log('--- git ls-files -s ---');
console.log(idx.stdout);
console.log('--- rev-parse HEAD:path ---');
for (const p of ['.gitignore','work/nsis-wizard/license.txt','work/nsis-wizard/skeleton.nsi']) {
  const r = git(['rev-parse','HEAD:'+p]);
  console.log(p + ' => ' + r.stdout.trim() + (r.stderr ? ' ERR ' + r.stderr.trim() : ''));
}
