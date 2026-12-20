// 生成 GitHub Pages 静态站点：复制前端资源、注入静态后端开关、为每条路由生成目录。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outArg = process.argv[2] || path.join(process.env.TEMP || '/tmp', 'infinity-pages-build');
const args = process.argv;
const out = path.resolve(outArg);

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target);
    else fs.copyFileSync(source, target);
  }
}

copyDir(path.join(root, 'public'), out);
copyDir(path.join(root, 'lib'), path.join(out, 'assets', 'lib'));
fs.rmSync(path.join(out, 'assets', 'lib', 'store.mjs'), { force: true });
fs.rmSync(path.join(out, 'assets', 'lib', 'tokens.mjs'), { force: true });
fs.rmSync(path.join(out, 'assets', 'lib', 'mail.mjs'), { force: true });

const flag = '<script>window.__INFINITY_STATIC__=true;</script>\n';
for (const file of ['index.html', path.join('ai', 'ai.html')]) {
  const target = path.join(out, file);
  const html = fs.readFileSync(target, 'utf8').replace('<script type="module"', `${flag}<script type="module"`);
  fs.writeFileSync(target, html);
}

const products = ['studio', 'infinityos'];
const routes = new Set([
  '/', '/signout', '/mail', '/mail/settings', '/mail/subscribe', '/mail/subscribe/pay', '/mail/subscribe/finish',
  '/ai', '/ai/models', '/ai/chat', '/ai/docs', '/ai/platform', '/ai/platform/console', '/ai/platform/docs', '/ai/platform/console/pricing',
  '/ai/subscribe', '/ai/subscribe/pay', '/ai/subscribe/finish',
  '/v1', '/anthropic', '/ai/v1', '/ai/anthropic',
  '/arc', '/arc/docs', '/services', '/services/microsoft', '/services/cloud', '/services/cloudflare', '/services/imessage', '/services/video', '/arc/subscribe', '/arc/subscribe/pay', '/arc/subscribe/finish', '/arc/console', '/arc/console/docs',
  '/account', '/account/mydata', '/account/mydata/edit', '/account/settings', '/account/settings/page',
  '/account/close', '/account/close/step1', '/account/close/step2', '/account/close/step3', '/account/close/finish',
  '/account/myspace', '/account/myspace/settings', '/account/myspace/project', '/account/myspace/project/new',
]);

for (const product of products) {
  for (const suffix of ['', '/docs', '/archive', '/versions', '/versions/release', '/download', '/download/thank']) {
    routes.add(`/${product}${suffix}`);
  }
}
for (const suffix of ['', '/subscribe', '/subscribe/pay', '/subscribe/finish', '/login', '/signup']) {
  routes.add(`/studio${suffix}`);
}

for (const moduleName of ['code', 'chat', 'video', 'image', 'docs']) {
  routes.add(`/studio/app/${moduleName}`);
}
routes.add('/studio/app');

for (const tab of ['overview', 'keys', 'usage', 'batch', 'playground']) {
  routes.add(`/ai/platform/console/${tab}`);
}

const flows = [
  ['/login', '/signup'],
  ['/mail/login', '/mail/signup'],
  ['/studio/login', '/studio/signup'],
  ['/infinityos/login', '/infinityos/signup'],
  ['/ai/login', '/ai/signup'],
  ['/ai/platform/login', '/ai/platform/signup'],
  ['/arc/login', '/arc/signup'],
  ['/arc/console/login', '/arc/console/signup'],
];
for (const pair of flows) {
  for (const base of pair) {
    routes.add(base);
    for (const step of ['step1', 'step2', 'step3', 'step4', 'timeout', 'finish']) routes.add(`${base}/${step}`);
  }
}
for (const step of ['', '/step1', '/step2', '/timeout', '/finish']) {
  routes.add(`/login/oauth${step}`);
  routes.add(`/login/ologin${step}`);
}
for (const tab of ['overview', 'keys', 'usage', 'batch', 'playground', 'oauth', 'redeem']) {
  routes.add(`/ai/platform/console/${tab}`);
}
routes.add('/ai/platform/console/oauth');
routes.add('/outlook/callback');
routes.add('/login/oauth2/callback');
routes.add('/oauth/authorize');
routes.add('/oauth/demo');

const BASE = (process.argv[3] || '').replace(/\/+$/, '');
const shell = fs.readFileSync(path.join(out, 'index.html'), 'utf8');

function page(route, html, options = {}) {
  const depth = route === '/' ? 0 : route.split('/').filter(Boolean).length;
  // 404.html 可能被任意深度的链接命中，所以一律用根绝对路径。
  const prefix = options.absolute ? '/' : depth ? '../'.repeat(depth) : './';
  let body = html.replace(/(href|src)="\/assets\//g, `$1="${prefix}assets/`);
  if (BASE) body = body.replace('<head>', `<head>
<script>window.__BASE_PATH__=${JSON.stringify(BASE)};</script>`);
  return body;
}

fs.writeFileSync(path.join(out, 'index.html'), page('/', shell));
for (const route of routes) {
  if (route === '/') continue;
  const dir = path.join(out, route.replace(/^\//, ''));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), page(route, shell));
}
fs.writeFileSync(path.join(out, '404.html'), page('/', shell, { absolute: true }));
fs.writeFileSync(path.join(out, '.nojekyll'), '');

let files = 0;
function count(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) count(path.join(dir, entry.name));
    else files += 1;
  }
}
count(out);

process.stdout.write(`static build: ${out}\nroutes: ${routes.size}\nfiles: ${files}\n`);

// 接口迁移页：GitHub Pages 不能发 302，用等价的前端跳转页面承接旧地址。
const redirectPages = [
  ['api/ai/v1', '/v1'],
  ['api/ai/openai', '/v1'],
  ['api/ai/anthropic', '/anthropic/v1'],
];
for (const [from, to] of redirectPages) {
  const html = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<title>跳转到 InfinityAI 接口</title>',
    '<meta name="robots" content="noindex">',
    '<script>',
    '(function () {',
    "  var tail = location.pathname.replace(/^\\/api\\/ai\\/(v1|openai|anthropic)/, '');",
    "  location.replace('https://infinity-relay.pages.dev" + to + "' + tail + location.search);",
    '})();',
    '</script>',
    '</head><body style="font:14px system-ui;padding:24px;color:#333">',
    '<p>接口在 <a href="https://infinity-relay.pages.dev' + to + '">infinity-relay.pages.dev' + to + '</a>，正在跳转…</p>',
    '</body></html>',
  ].join('\n');
  const dir = path.join(out, from);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html);
}

// 404 页也要能承接接口旧地址：/api/ai/v1|openai|anthropic 下的任意路径。
try {
  const notFoundPath = path.join(out, '404.html');
  if (fs.existsSync(notFoundPath)) {
    let html = fs.readFileSync(notFoundPath, 'utf8');
    if (!html.includes('infinity-api-redirect')) {
      const marker = '<script>\n(function () {\n  var tail';
      const inject = [
        '<script id="infinity-api-redirect">',
        '(function () {',
        "  var match = location.pathname.match(/^\\/api\\/ai\\/(v1|openai|anthropic)(\\/.*)?$/);",
        '  if (!match) return;',
        "  var base = match[1] === 'anthropic' ? '/anthropic/v1' : '/v1';",
        "  location.replace('https://infinity-relay.pages.dev' + base + (match[2] || '') + location.search);",
        '})();',
        '</script>',
      ].join('\n');
      html = html.replace('</head>', inject + '\n</head>');
      fs.writeFileSync(notFoundPath, html);
    }
  }
} catch { /* 忽略 */ }
