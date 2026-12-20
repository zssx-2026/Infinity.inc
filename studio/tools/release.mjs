/*
 * release.mjs - 每次改动即发版：
 *   升版本号 → 提交 → 推 Gitee → 推 GitHub（Git Data API）→ 打包 → 建独立 Release 并上传产物。
 * 用法：node studio/tools/release.mjs "本次更新说明"
 *      node studio/tools/release.mjs --asset-only "只补打包与上传"
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const STUDIO = path.dirname(HERE);
const ROOT = path.dirname(STUDIO);
const REPO = 'zssx-2026/Infinity.inc';
const assetOnly = process.argv.includes('--asset-only');
const NOTE = process.argv.slice(2).filter((arg) => !arg.startsWith('--')).join(' ') || 'update';

const run = (command, args, options = {}) => spawnSync(command, args, { stdio: 'inherit', cwd: ROOT, ...options });
const capture = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: ROOT, ...options });
const fail = (message) => { console.error('FAIL ' + message); process.exit(1); };

const pkgPath = path.join(STUDIO, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

if (!assetOnly) {
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  pkg.version = `${major}.${minor}.${patch + 1}`;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
  console.log(`version -> ${pkg.version}`);

  const add = run('git', ['add', 'studio/package.json', 'studio/renderer', 'studio/main.js', 'studio/preload.js', 'studio/build.mjs', 'studio/tools', 'studio/test', 'docs']);
  if (add.status !== 0) fail('git add');
  const dirty = capture('git', ['status', '--porcelain']).stdout.trim();
  if (!dirty) { console.log('没有需要提交的改动'); } else {
    const commit = run('git', ['commit', '-m', `release v${pkg.version}: ${NOTE}`]);
    if (commit.status !== 0) fail('git commit');
  }

  const gitee = (process.env.GITEE || (capture('powershell', ['-NoProfile', '-Command', '[Environment]::GetEnvironmentVariable("gitee_zssx-1")']).stdout || '')).trim();
  if (gitee) {
    const push = capture('git', ['push', `https://zssx2026:${gitee}@gitee.com/zssx2026/Infinity.inc.git`, 'main']);
    console.log((push.stdout || push.stderr || '').trim().split('\n').slice(-1)[0] || '(gitee 无输出)');
    if (push.status !== 0) console.log('WARN Gitee 推送失败，稍后重试');
  } else {
    console.log('WARN 没有 Gitee 令牌，跳过 Gitee');
  }

  const github = capture('node', ['studio/tools/push-github.mjs']);
  console.log((github.stdout || '').trim().split('\n').slice(-1)[0] || '');
  if (github.status !== 0) console.log('WARN GitHub 推送未完成', (github.stderr || '').trim().slice(0, 200));
}

const build = run('node', ['studio/build.mjs']);
if (build.status !== 0) fail('打包');
const zipPath = path.join(STUDIO, 'release', 'InfinityStudio-win32-x64.zip');
if (!fs.existsSync(zipPath)) fail('找不到 zip');
const size = fs.statSync(zipPath).size;
if (size < 60 * 1024 * 1024) fail(`产物异常：${size} 字节`);

const credential = capture('git', ['credential', 'fill'], { input: 'protocol=https\nhost=github.com\n\n' });
const token = ((credential.stdout || '').split(/\r?\n/).find((line) => line.startsWith('password=')) || '').slice(9);
if (!token) fail('没有 GitHub token');
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
const TAG = `studio-v${pkg.version}`;

let releaseId = null;
const existing = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${TAG}`, { headers });
if (existing.ok) {
  releaseId = (await existing.json()).id;
  console.log(`release ${TAG} 已存在（不覆盖），补传资产`);
} else {
  const created = await fetch(`https://api.github.com/repos/${REPO}/releases`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tag_name: TAG,
      name: `Infinity Studio ${pkg.version}`,
      body: `${NOTE}\n\n构建产物：InfinityStudio-win32-x64.zip`,
      draft: false,
      prerelease: false,
      target_commitish: 'main',
    }),
  });
  if (!created.ok) fail(`创建 release 失败 ${created.status} ${(await created.text()).slice(0, 200)}`);
  releaseId = (await created.json()).id;
  console.log(`release ${TAG} 已创建`);
}

const upload = await fetch(`https://uploads.github.com/repos/${REPO}/releases/${releaseId}/assets?name=InfinityStudio-win32-x64.zip`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/zip', 'Content-Length': String(size) },
  body: fs.readFileSync(zipPath),
  duplex: 'half',
});
console.log(upload.ok ? `资产已上传（${Math.round(size / 1048576)} MB）` : `WARN 资产上传失败 ${upload.status}`);
