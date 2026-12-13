// 用 GitHub Git Data API 发布静态站点（无 git 网络时使用）。

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const dir = path.resolve(args[0] || '');
const repo = args[1] || 'infinity-studio-craft/infinity-studio-craft.github.io';
const branch = args[2] || 'main';
const token = process.env.GH_TOKEN;
if (!dir || !fs.existsSync(dir)) throw new Error('build dir missing');
if (!token) throw new Error('GH_TOKEN missing');

const api = `https://api.github.com/repos/${repo}`;
const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'infinity-portal' };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(url, init = {}) {
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    const response = await fetch(url, { ...init, headers });
    const text = await response.text();
    if (response.ok) {
      try { return text ? JSON.parse(text) : null; } catch { return { raw: text }; }
    }
    const retryable = response.status === 403 || response.status === 429 || response.status >= 500;
    if (retryable && attempt < 6) {
      const wait = 15000 * attempt;
      process.stdout.write(`retry ${response.status} in ${wait}ms\n`);
      await sleep(wait);
      continue;
    }
    throw new Error(`${response.status} ${url} :: ${text.slice(0, 300)}`);
  }
  throw new Error('unreachable');
}

function walk(base, current = '', list = []) {
  for (const entry of fs.readdirSync(path.join(base, current), { withFileTypes: true })) {
    const relative = current ? `${current}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(base, relative, list);
    else list.push(relative);
  }
  return list;
}

const files = walk(dir).filter((file) => !file.startsWith('.git/'));
process.stdout.write(`files: ${files.length}\n`);

const ref = await call(`${api}/git/ref/heads/${branch}`);
const parentSha = ref.object.sha;

const blobs = [];
let index = 0;
async function worker() {
  while (index < files.length) {
    const current = files[index];
    index += 1;
    let content;
    try {
      content = fs.readFileSync(path.join(dir, current)).toString('base64');
    } catch (error) {
      if (error && error.code === 'ENOENT') continue;
      throw error;
    }
    const blob = await call(`${api}/git/blobs`, { method: 'POST', body: JSON.stringify({ content, encoding: 'base64' }) });
    blobs.push({ path: current, mode: '100644', type: 'blob', sha: blob.sha });
    if (blobs.length % 25 === 0) process.stdout.write(`uploaded ${blobs.length}\n`);
  }
}
await Promise.all([worker(), worker()]);
process.stdout.write(`uploaded ${blobs.length}\n`);

const tree = await call(`${api}/git/trees`, { method: 'POST', body: JSON.stringify({ tree: blobs }) });
const commit = await call(`${api}/git/commits`, { method: 'POST', body: JSON.stringify({ message: 'portal: rebuild site', tree: tree.sha, parents: [parentSha] }) });
await call(`${api}/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: true }) });
process.stdout.write(`published ${commit.sha}\n`);
