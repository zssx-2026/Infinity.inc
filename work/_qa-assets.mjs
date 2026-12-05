import { spawnSync } from 'node:child_process';
import https from 'node:https';
const r0 = spawnSync('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
let tok = null;
for (const l of String(r0.stdout || '').split(/\r?\n/)) if (l.startsWith('password=')) tok = l.slice(9).trim();
if (!tok) { console.log('NO TOKEN'); process.exit(2); }
function api(path) {
  return new Promise((res, rej) => {
    https.get({ hostname: 'api.github.com', path, headers: { 'User-Agent': 'qa', Authorization: 'Bearer ' + tok, Accept: 'application/vnd.github+json' } },
      (rs) => { const c = []; rs.on('data', (d) => c.push(d)); rs.on('end', () => { const t = Buffer.concat(c).toString('utf8'); let j = null; try { j = JSON.parse(t); } catch (e) {} res({ s: rs.statusCode, j, t }); }); }).on('error', rej);
  });
}
const repos = ['Infinity-Studio', 'Infinity-Cloud', 'InfinityPackageManager', 'Infinity-Toolbox', 'Infinity-Server'];
const want = { 'InfinityCloud_1.0.0-pre8_win64_setup.exe': 85136712, 'InfinityPackageManager_1.0.0-pre8_win64_setup.exe': 84953816, 'InfinityToolbox_1.0.0-pre8_win64_setup.exe': 84962768, 'InfinityStudio_1.0.0-pre8_win64_setup.exe': 83791456, 'InfinityServer_1.0.0-pre8_win64_setup.exe': 83756080 };
for (const repo of repos) {
  const r = await api('/repos/zssx-2026/' + repo + '/releases/tags/v1.0.0-pre8');
  if (r.s >= 300) { console.log(repo + ' -> HTTP ' + r.s); continue; }
  const assets = (r.j.assets || []).map((a) => a.name + '=' + a.size);
  console.log(repo + ':');
  for (const a of assets) { const [n, s] = a.split('='); if (want[n] !== undefined) console.log('  ' + n + ' ' + s + (Number(s) === want[n] ? ' OK(fresh)' : ' STALE want=' + want[n])); }
  const stale = assets.filter((a) => { const [n, s] = a.split('='); return want[n] !== undefined && Number(s) !== want[n]; });
  if (stale.length) console.log('  STALE-ROWS=' + stale.length);
}
