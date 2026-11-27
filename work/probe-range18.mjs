/* Probe Range support on every host download() may pick: GitHub direct,
 * own /cdn mirror, gh-proxy. Uses the product's own probeRange(). */
import { probeRange } from '../InfinityStudio/src/remote.js';

const urls = process.argv.slice(2);
if (urls.length !== 3) { console.log('USAGE: 3 urls'); process.exit(2); }
const labels = ['github', 'cdn', 'proxy'];
for (let i = 0; i < urls.length; i++) {
  const u = urls[i];
  let status = '?', ar = '?', cl = '?';
  try {
    const res = await fetch(u, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(20000) });
    status = res.status;
    ar = res.headers.get('accept-ranges');
    cl = res.headers.get('content-length');
  } catch (e) { status = 'ERR ' + e.message; }
  const p = await probeRange(u);
  console.log('RANGE ' + labels[i] + ' url=' + u + ' status=' + status + ' accept-ranges=' + ar + ' content-length=' + cl + ' probeRange=' + JSON.stringify(p));
}