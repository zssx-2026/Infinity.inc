import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const git = (a) => spawnSync('git', a, { encoding: 'utf8', maxBuffer: 64*1024*1024 });
const cred = spawnSync('git', ['credential','fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
const token = (cred.stdout.split(/\r?\n/).find(l => l.startsWith('password=')) || '').slice(9);
const paths = ['.gitignore','work/nsis-wizard/license.txt','work/nsis-wizard/skeleton.nsi'];
for (const p of paths) {
  const r = await fetch('https://api.github.com/repos/zssx-2026/Infinity.inc/contents/' + p + '?ref=main', { headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' } });
  const j = await r.json();
  const remoteBuf = Buffer.from(j.content.replace(/\n/g,''), 'base64');
  const localBuf = readFileSync(p);
  const shaloc = git(['hash-object', p]).stdout.trim();
  console.log(p + '  remoteSha=' + j.sha.slice(0,8) + ' localSha=' + shaloc.slice(0,8) + ' remoteLen=' + remoteBuf.length + ' localLen=' + localBuf.length + ' identical=' + remoteBuf.equals(localBuf));
  if (!remoteBuf.equals(localBuf)) {
    let i = 0; while (i < Math.min(remoteBuf.length, localBuf.length) && remoteBuf[i] === localBuf[i]) i++;
    console.log('  firstDiff@' + i + ' remote=' + remoteBuf.slice(i, i+12).toString('hex') + ' local=' + localBuf.slice(i, i+12).toString('hex'));
  }
}
