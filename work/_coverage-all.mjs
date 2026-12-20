/* Full-workspace coverage check before any deletion: every top-level dir's
 * files must exist in the backup manifest with matching size (sha256 sampled).
 * Reuses work/verify-backup-coverage.mjs by passing the dir list from argv. */
import { execSync } from 'node:child_process';
import fs from 'node:fs';
const dirs = fs.readdirSync('.').filter((n) => {
  try { return fs.statSync(n).isDirectory(); } catch { return false; }
});
const skip = new Set(['.git', 'node_modules']);
const args = dirs.filter((d) => !skip.has(d));
console.log('dirs=' + args.length + ': ' + args.join(','));
const out = execSync('node work/verify-backup-coverage.mjs ' + args.join(' '), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
console.log(out.trim());
