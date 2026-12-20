// regenerate SHA256SUMS.txt for the release dir: sha256 every .exe/.zip
// one <sha64>  <basename> per line, UTF-8 no BOM, name-sorted.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const dir = process.argv[2] || 'cpp/release/v1.0pre8';
/* exe live in dir/, portable zips in dir/portable/ - scan both, list by basename. */
const names = [];
for (const sub of ['', 'portable']) {
  const d = path.join(dir, sub);
  if (!fs.existsSync(d)) continue;
  for (const n of fs.readdirSync(d)) if (/\.(exe|zip)$/i.test(n)) names.push(n);
}
names.sort();
const lines = [];
for (const n of names) {
  const h = crypto.createHash('sha256');
  const fp = fs.existsSync(path.join(dir, n)) ? path.join(dir, n) : path.join(dir, 'portable', n);
  const fd = fs.openSync(fp, 'r');
  const buf = Buffer.alloc(1 << 20); let r;
  while ((r = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, r));
  fs.closeSync(fd);
  const sha = h.digest('hex');
  lines.push(sha + '  ' + n);
  console.log(sha.slice(0, 16) + '… ' + n);
}
fs.writeFileSync(path.join(dir, 'SHA256SUMS.txt'), lines.join('\n') + '\n', 'utf8');
console.log('SUMS-OK entries=' + lines.length);
