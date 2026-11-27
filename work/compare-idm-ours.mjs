/* Runs our download engine against the same wire observer that measured IDM,
 * so the two request patterns can be compared on one page. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { DownloadManager } = require('../shell/downloads.js');

const log = path.resolve('work', 'ours-wire.json');
fs.rmSync(log, { force: true });
const srv = spawn(process.execPath, [path.resolve('work', 'idm-wire-server.mjs')], {
  env: Object.assign({}, process.env, { IDM_PROBE_LOG: log, IDM_PROBE_SIZE: '33554432', IDM_PROBE_NAME: 'ours.bin', IDM_PROBE_TIMEOUT: '120000' }),
  stdio: ['ignore', 'pipe', 'pipe']
});
let port = 0;
for (let i = 0; i < 60; i++) {
  await new Promise(function (r) { setTimeout(r, 200); });
  try { const j = JSON.parse(fs.readFileSync(log, 'utf8')); if (j.state === 'listening') { port = j.port; break; } } catch (e) { }
}
if (!port) { srv.kill(); throw new Error('observer did not start'); }
const dir = path.resolve('work', 'dl-ours');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
const mgr = new DownloadManager({ dir: dir, stateFile: path.join(dir, 'state.json'), connections: 8, concurrency: 1, onEvent: function () { } });
const id = mgr.start('http://127.0.0.1:' + port + '/ours.bin', 'ours.bin');
const deadline = Date.now() + 90000;
let it = null;
while (Date.now() < deadline) {
  it = mgr.find(id);
  if (it && (it.status === 'done' || it.status === 'error')) break;
  await new Promise(function (r) { setTimeout(r, 100); });
}
await fetch('http://127.0.0.1:' + port + '/__finish').catch(function () { });
await new Promise(function (r) { setTimeout(r, 400); });
try { srv.kill(); } catch (e) { }

const ours = JSON.parse(fs.readFileSync(log, 'utf8'));
const idm = JSON.parse(fs.readFileSync(path.resolve('work', 'idm-wire.json'), 'utf8'));
function line(name, s) {
  return name + ': requests=' + s.total + ' ranges=' + s.rangeRequests + ' conns=' + s.uniqueConnections +
    ' minSeg=' + s.minSeg + ' medSeg=' + s.medianSeg + ' maxSeg=' + s.maxSeg;
}
console.log('status=' + (it && it.status) + ' bytes=' + (it ? it.received : 0) + ' segments=' + (it && it.segments ? it.segments.length : 0));
console.log(line('IDM ', idm.summary));
console.log(line('OURS', ours.summary));
console.log('IDM  starts: ' + idm.summary.segments.map(function (x) { return x.start + '+' + x.len; }).join(' '));
console.log('OURS starts: ' + ours.summary.segments.map(function (x) { return x.start + '+' + x.len; }).join(' '));
const buf = fs.readFileSync(it.file);
let bad = -1;
for (let i = 0; i < buf.length; i++) if (buf[i] !== ((i * 31 + 7) & 0xff)) { bad = i; break; }
console.log('bytes-exact=' + (buf.length === 33554432 && bad < 0) + ' firstMismatch=' + bad);
console.log('COMPARE-' + (buf.length === 33554432 && bad < 0 && ours.summary.uniqueConnections >= 2 ? 'PASS' : 'FAIL'));
