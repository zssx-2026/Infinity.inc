#!/usr/bin/env node
/* backup-pack.mjs — 把整个工作区按内容去重打包成分卷 tar.gz, 上传到 GitHub backup 仓 Release
   用法: node work/backup-pack.mjs [--dry-run] [--no-prune] [--limit N]
   排除: .git/ (走自己的仓库 git push)、cpp/release/ (安装包已发布在各产品 Release)、两个 state 文件
   token: 优先环境变量 gittoken_zssx-2026_1, 否则 git credential fill 取 (绝不打印)
   产物: b0000.tar.gz.. 分卷 + _bundles-manifest.json (路径→bundle/member/dupOf 映射, 可原位还原) */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import https from 'node:https';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const API = 'https://api.github.com';
const UPLOADS = 'https://uploads.github.com';
const OWNER_REPO = 'zssx-2026/backup';
const TAG = process.env.BACKUP_TAG || 'workspace-backup-full';   // 新卷走新 tag: 旧 workspace-backup 已 1000 资产到顶(单 release 上限)
const STATE = path.join(ROOT, '.backup-bundles-state.json');
const REPORT = path.join(ROOT, 'work', 'backup-pack-report.json');
const BUNDLE_TARGET = 150 * 1048576;   // 未压缩 150MB 一卷
const BIG_ALONE = 120 * 1048576;       // 更大的文件独占一卷
const SKIP_REL = (rel) =>
  rel === '.git' || rel.startsWith('.git/') ||
  (rel.startsWith('cpp/release/') && /\.(exe|zip|7z|msi|tar|gz|part)$/i.test(rel)) ||   // 发布的安装包不打包, 清单 json/txt 要保留
  rel.startsWith('work/backup-bundles/') ||                                              // 卷目录本身绝不能入卷(嵌套自噬)
  rel === '.backup-bundles-state.json' || rel === '.backup-state.json' ||
  rel === 'work/backup-pack-report.json' ||
  rel === 'work/backup-pack.log';                    // 打包器自身日志跑时追加, 排除防 scan-time sha 与归档字节漂移

const arg = process.argv.slice(2);
const dry = arg.includes('--dry-run');
const noPrune = arg.includes('--no-prune');
const limitIdx = arg.indexOf('--limit');
const LIMIT = limitIdx >= 0 ? Number(arg[limitIdx + 1]) || 0 : 0;

const t0 = Date.now();
const log = (...a) => {
  const line = new Date().toISOString().slice(11, 19) + ' ' + a.join(' ');
  console.log(line);
  try { fs.appendFileSync(path.join(ROOT, 'work', 'backup-pack.log'), line + '\n'); } catch (e) {}
};
const fmt = (n) => n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// GitHub uploads 端点拒收 chunked/未知长度 body (400 Bad Content-Length) -> 必须显式 Content-Length, 文件流式发送不占内存
const uploadOnce = (urlStr, localPath, bytes, token) => new Promise((resolve, reject) => {
  const u = new URL(urlStr);
  const req = https.request({
    protocol: u.protocol, hostname: u.hostname, port: u.port || 443,
    path: u.pathname + u.search, method: 'POST',
    headers: {
      'User-Agent': 'backup-pack',
      'Authorization': 'Bearer ' + token,
      'Content-Type': 'application/octet-stream',
      'Content-Length': bytes
    }
  }, (res) => {
    let body = '';
    res.on('data', (d) => { body += d; });
    res.on('end', () => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        let m = ''; try { m = JSON.parse(body).message || ''; } catch (e) {}
        reject(new Error('HTTP ' + res.statusCode + ' ' + m)); return;
      }
      try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('bad json: ' + body.slice(0, 120))); }
    });
  });
  req.on('error', reject);
  const st = fs.createReadStream(localPath);
  st.on('error', reject);
  st.pipe(req);
});

function walk(dir, base, out) {
  let ents;
  try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const ent of ents) {
    const rel = base ? base + '/' + ent.name : ent.name;
    if (SKIP_REL(rel)) continue;
    const abs = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(abs, rel, out);
    else if (ent.isFile()) {
      try { const st = fs.statSync(abs); out.push({ rel, abs, size: st.size }); } catch (e) {}
    }
  }
}

function sha256File(abs) {
  return new Promise((res, rej) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(abs);
    s.on('data', (d) => h.update(d));
    s.on('end', () => res(h.digest('hex')));
    s.on('error', rej);
  });
}

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: n }, async () => {
    for (;;) { const k = i++; if (k >= items.length) return; await fn(items, k); }
  });
  await Promise.all(workers);
}

/* ---------- token ---------- */
function token() {
  const env = process.env.gittoken_zssx_2026_1 || process.env['gittoken_zssx-2026_1'];
  if (env) return env;
  const r = spawnSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8', cwd: ROOT
  });
  const lines = String(r.stdout || '').split('\n');
  for (const l of lines) if (l.startsWith('password=')) return l.slice('password='.length).trim();
  return null;
}

let TOKEN = null;
async function gh(method, url, body, isUpload) {
  const headers = {
    'User-Agent': 'backup-pack',
    'Accept': 'application/vnd.github+json',
    'Authorization': 'Bearer ' + TOKEN
  };
  if (body && !isUpload) headers['Content-Type'] = 'application/json';
  const init = { method, headers };
  if (body !== undefined && body !== null) init.body = isUpload ? body : JSON.stringify(body);
  const r = await fetch(url, init);
  const rem = r.headers.get('x-ratelimit-remaining');
  if (rem !== null && Number(rem) < 60) log('WARN rate remaining=' + rem);
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).message || ''; } catch (e) {}
    const err = new Error('HTTP ' + r.status + ' ' + method + ' ' + msg);
    err.status = r.status;
    throw err;
  }
  return r.json().catch(() => ({}));
}

/* ---------- bundle plan ---------- */
function planBundles(files) {
  const bySha = new Map();
  for (const f of files) {
    if (!bySha.has(f.sha)) bySha.set(f.sha, f.rel);   // 首见路径为代表 (去重)
  }
  const uniques = [...bySha.entries()].map(([sha, rel]) => ({ sha, rel }));
  const sizeOf = new Map(files.map((f) => [f.rel, f.size]));
  const singles = [], small = [];
  for (const u of uniques) {
    u.size = sizeOf.get(u.rel);
    if (u.size >= BIG_ALONE) singles.push(u); else small.push(u);
  }
  small.sort((a, b) => b.size - a.size || (a.rel < b.rel ? -1 : 1));
  const bundles = [];
  let cur = null;
  for (const u of small) {
    if (!cur || cur.bytes + u.size > BUNDLE_TARGET) { cur = { bytes: 0, members: [] }; bundles.push(cur); }
    cur.members.push(u); cur.bytes += u.size;
  }
  for (const s of singles) bundles.push({ bytes: s.size, members: [s] });
  bundles.forEach((b, i) => { b.name = 'b' + String(i + 1).padStart(4, '0') + '.tar.gz'; });
  // 每个内容 → 所在卷与成员路径
  const where = new Map();
  for (const b of bundles) for (const m of b.members) where.set(m.sha, { bundle: b.name, member: m.rel });
  return { bundles, where, bySha, uniques };
}

/* ---------- tar ---------- */
function makeBundle(b) {
  const outDir = path.join(ROOT, 'work', 'backup-bundles');
  fs.mkdirSync(outDir, { recursive: true });
  const out = path.join(outDir, b.name);
  const list = out + '.list';
  fs.writeFileSync(list, b.members.map((m) => m.rel).join('\n') + '\n', 'utf8');
  /* 列表保持 UTF-8：GNU tar 1.35 在 Windows 上能直接处理 UTF-8 路径；转 CP936 反而让中文名 stat 失败。 */
  /* Windows 上的 GNU tar 会把 D:... 里的盘符当成远程主机（"Cannot connect to D:"），
     必须先加 --force-local；不认这个选项的 tar（bsdtar）再退回普通调用。 */
  const relOut = path.relative(ROOT, out).split(path.sep).join('/');
  const relList = path.relative(ROOT, list).split(path.sep).join('/');
  let r = spawnSync('tar', ['--force-local', '-czf', relOut, '-T', relList], {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024
  });
  if (r.status !== 0 && /unrecognized option|unknown option/i.test(String(r.stderr || ''))) {
    r = spawnSync('tar', ['-czf', relOut, '-T', relList], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024
    });
  }
  if (r.status !== 0) throw new Error('tar ' + b.name + ' failed: ' + String(r.stderr || r.stdout).slice(0, 300));
  try { fs.unlinkSync(list); } catch (e) {}
  const st = fs.statSync(out);
  if (!st.size) throw new Error('empty archive ' + b.name);
  return st.size;
}

/* ---------- main ---------- */
(async function main() {
  TOKEN = token();
  if (!TOKEN) { console.error('NO TOKEN'); process.exit(2); }
  log('[pack] scan …');
  const files = [];
  walk(ROOT, '', files);
  let bytes = 0; for (const f of files) bytes += f.size;
  log('[pack] ' + files.length + ' files, ' + fmt(bytes) + '; hashing …');
  let done = 0;
  await pool(files, 12, async (arr, i) => {
    try { arr[i].sha = await sha256File(arr[i].abs); }
    catch (e) { arr[i].sha = null; log('sha FAIL ' + arr[i].rel + ': ' + e.message); }
    if (++done % 5000 === 0) log('  hashed ' + done + '/' + files.length);
  });
  const good = files.filter((f) => f.sha);
  const { bundles, where } = planBundles(good);
  const uniqBytes = new Set(); let ub = 0;
  for (const f of good) if (!uniqBytes.has(f.sha)) { uniqBytes.add(f.sha); ub += f.size; }
  log('[pack] dedup: ' + uniqBytes.size + ' unique contents (' + fmt(ub) + '), bundles=' + bundles.length);
  const dupCount = good.length - uniqBytes.size;
  log('[pack] duplicate paths collapsed: ' + dupCount);

  // 远端现状: tag 不存在则新建 release (旧 workspace-backup 已满 1000 资产)
  let rel;
  try {
    rel = await gh('GET', API + '/repos/' + OWNER_REPO + '/releases/tags/' + TAG);
  } catch (e) {
    if (e.status !== 404) throw e;
    rel = await gh('POST', API + '/repos/' + OWNER_REPO + '/releases', {
      tag_name: TAG,
      name: 'Workspace backup — content-dedup tar.gz bundles',
      body: 'Generated by work/backup-pack.mjs. Restore: tar -a -x -f <bundle> -C <root>; duplicate paths via files[].dupOf in _bundles-manifest.json.'
    });
    log('[pack] created release ' + TAG + ' id=' + rel.id);
  }
  const remote = new Map();
  for (let pg = 1; ; pg++) {
    const list = await gh('GET', API + '/repos/' + OWNER_REPO + '/releases/' + rel.id + '/assets?per_page=100&page=' + pg);
    if (!Array.isArray(list) || !list.length) break;
    for (const a of list) remote.set(a.name, a);
    if (list.length < 100) break;
  }
  log('[pack] remote release id=' + rel.id + ' assets=' + remote.size + ' (limit 1000/release)');
  if (bundles.length + 1 > 1000) throw new Error('bundle count ' + bundles.length + ' would exceed the 1000-asset release cap');

  let state = {};
  try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (e) {}

  const plan = LIMIT ? bundles.slice(0, LIMIT) : bundles;
  let madeBytes = 0, uploaded = 0, skipped = 0, failed = 0;
  for (let i = 0; i < plan.length; i++) {
    const b = plan[i];
    const tb = Date.now();
    let size;
    try { size = makeBundle(b); }
    catch (e) { log('TAR FAIL ' + b.name + ': ' + e.message); failed++; continue; }
    madeBytes += size;
    const sh = crypto.createHash('sha256');
    { const s = fs.createReadStream(path.join(ROOT, 'work', 'backup-bundles', b.name));
      await new Promise((res, rej) => { s.on('data', (d) => sh.update(d)); s.on('end', res); s.on('error', rej); }); }
    b.archiveSha = sh.digest('hex');
    if (dry) { log('dry  ' + b.name + ' ' + fmt(size) + ' members=' + b.members.length); continue; }
    const have = remote.get(b.name);
    if (have && have.size === size && state[b.name] === b.archiveSha) {
      skipped++;
      log('ok   ' + b.name + ' ' + fmt(size) + ' (unchanged, ' + ((Date.now() - tb) / 1000).toFixed(1) + 's)');
      continue;
    }
    let up = false;
    for (let attempt = 1; attempt <= 4 && !up; attempt++) {
      try {
        if (have) { try { await gh('DELETE', API + '/repos/' + OWNER_REPO + '/releases/assets/' + have.id); remote.delete(b.name); } catch (e) {} }
        const j = await uploadOnce(
          UPLOADS + '/repos/' + OWNER_REPO + '/releases/' + rel.id + '/assets?name=' + encodeURIComponent(b.name),
          path.join(ROOT, 'work', 'backup-bundles', b.name), size, TOKEN);
        remote.set(b.name, j);
        state[b.name] = b.archiveSha;
        up = true; uploaded++;
        log('up   ' + b.name + ' ' + fmt(size) + ' members=' + b.members.length + ' attempt=' + attempt + ' (' + ((Date.now() - tb) / 1000).toFixed(1) + 's)');
      } catch (e) {
        log('retry ' + b.name + ' attempt=' + attempt + ': ' + e.message);
        await sleep(attempt * 3000);
      }
    }
    if (!up) { failed++; log('FAIL ' + b.name); }
    fs.writeFileSync(STATE, JSON.stringify(state));
  }
  log('[pack] phase1 done: made=' + plan.length + ' uploaded=' + uploaded + ' skipped=' + skipped + ' failed=' + failed + ' bytes=' + fmt(madeBytes));

  if (dry || LIMIT) {
    log('[pack] dry-run/limit stop before manifest & prune');
    return;
  }
  if (failed) { console.error('[pack] ' + failed + ' bundle(s) failed — abort before manifest/prune'); process.exit(1); }

  // 远端核验: 每个卷都在且字节数一致
  const fresh = new Map();
  for (let pg = 1; ; pg++) {
    const list = await gh('GET', API + '/repos/' + OWNER_REPO + '/releases/' + rel.id + '/assets?per_page=100&page=' + pg);
    if (!Array.isArray(list) || !list.length) break;
    for (const a of list) fresh.set(a.name, a);
    if (list.length < 100) break;
  }
  const missing = [];
  for (const b of bundles) {
    const a = fresh.get(b.name);
    const local = fs.statSync(path.join(ROOT, 'work', 'backup-bundles', b.name)).size;
    if (!a || a.size !== local) missing.push(b.name + (a ? ' size ' + a.size + ' != ' + local : ' absent'));
  }
  if (missing.length) { console.error('[pack] verify FAILED: ' + missing.slice(0, 5).join('; ')); process.exit(1); }
  log('[pack] verify OK: all ' + bundles.length + ' bundles present with matching sizes');

  // manifest
  const manifest = {
    format: 'infinity-backup-bundles/v1',
    generatedAt: new Date().toISOString(),
    source: 'D:/dev/DeepSeekHarnessWorkspace/Infinity.inc',
    excluded: ['.git/ (in own git repo)', 'cpp/release/ (installers published on product releases)'],
    restore: 'tar -a -x -f <bundle> -C <root>; 多路径同内容见 files[].dupOf, 解包后按 rel 复制 member→rel',
    counts: { files: good.length, unique: where.size, duplicatePaths: dupCount, bundles: bundles.length },
    bundles: bundles.map((b) => ({
      name: b.name,
      bytes: fs.statSync(path.join(ROOT, 'work', 'backup-bundles', b.name)).size,
      sha256: b.archiveSha,
      members: b.members.map((m) => m.rel)
    })),
    files: good.map((f) => {
      const w = where.get(f.sha);
      const e = { path: f.rel, sha256: f.sha, bytes: f.size, bundle: w.bundle };
      if (w.member !== f.rel) e.dupOf = w.member;
      return e;
    })
  };
  const mBuf = Buffer.from(JSON.stringify(manifest));
  if (fresh.has('_bundles-manifest.json')) {
    try { await gh('DELETE', API + '/repos/' + OWNER_REPO + '/releases/assets/' + fresh.get('_bundles-manifest.json').id); } catch (e) {}
  }
  { const tmp = path.join(ROOT, 'work', 'backup-bundles', '_manifest.tmp.json');
    fs.writeFileSync(tmp, mBuf);
    await uploadOnce(UPLOADS + '/repos/' + OWNER_REPO + '/releases/' + rel.id + '/assets?name=_bundles-manifest.json', tmp, mBuf.length, TOKEN);
    try { fs.unlinkSync(tmp); } catch (e) {} }
  log('[pack] manifest uploaded (_bundles-manifest.json, ' + fmt(mBuf.length) + ')');

  // 清理旧的逐文件资产 (卷名与 manifest 之外的全部)
  if (!noPrune) {
    const keep = new Set(bundles.map((b) => b.name));
    keep.add('_bundles-manifest.json');
    try {
      const bm = JSON.parse(fs.readFileSync(path.join(ROOT, 'work', 'release-binaries-manifest.json'), 'utf8'));
      for (const f of (bm.files || [])) if (f.anchor && f.anchor.asset) keep.add(f.anchor.asset);
      log('[pack] prune keeps anchored release binaries: ' + ((bm.files || []).length));
    } catch (e) { log('[pack] WARN anchor keep list unavailable: ' + e.message); }
    let pruned = 0, pfail = 0;
    for (const [name, a] of fresh) {
      if (keep.has(name)) continue;
      try { await gh('DELETE', API + '/repos/' + OWNER_REPO + '/releases/assets/' + a.id); pruned++; }
      catch (e) { pfail++; if (pfail < 4) log('prune FAIL ' + name + ': ' + e.message); }
      if (pruned % 100 === 0 && pruned) log('  pruned ' + pruned + '…');
      await sleep(50);
    }
    log('[pack] pruned old assets: ' + pruned + ' (fail ' + pfail + ')');
  }

  const report = {
    finishedAt: new Date().toISOString(),
    seconds: Math.round((Date.now() - t0) / 1000),
    sourceFiles: files.length, sourceBytes: bytes,
    uniqueContents: where.size, duplicatePaths: dupCount,
    bundles: bundles.length, uploaded, skipped, failed,
    uploadedBytes: madeBytes,
    manifest: '_bundles-manifest.json'
  };
  fs.writeFileSync(REPORT, JSON.stringify(report, null, 2));
  log('[pack] DONE ' + JSON.stringify(report));
})().catch((e) => { console.error('[FATAL] ' + (e && e.stack ? e.stack : e)); process.exit(1); });
