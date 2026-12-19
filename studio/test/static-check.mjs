/*
 * static-check.mjs - 每次改动都跑的静态闸门：
 *
 *  1. 渲染层每个 .js 都能被解析（语法错误直接拦下）；
 *  2. 源码里不存在任何原生弹窗调用（alert / confirm / prompt / showErrorBox /
 *     主进程 dialog 模块），这是产品的硬性要求："不要弹窗"；
 *  3. index.html 引用的脚本都真实存在，且分布在文件里的每个组件都注册了挂载函数。
 *
 *   node studio/test/static-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const STUDIO = path.join(HERE, '..');
const RENDERER = path.join(STUDIO, 'renderer');
const failures = [];
const notes = [];

const files = fs.readdirSync(RENDERER).filter((name) => name.endsWith('.js')).sort();
for (const name of files) {
  const source = fs.readFileSync(path.join(RENDERER, name), 'utf8');
  try {
    new Function(source);
    notes.push(`语法 OK  ${name}`);
  } catch (error) {
    failures.push(`语法错误 ${name}: ${error.message}`);
  }
}

const FORBIDDEN = [
  [/\bdialog\.show(Open|Save|Message|Error)Box\s*\(/, '主进程原生对话框'],
  [/(?<![.\w])alert\s*\(/, 'alert'],
  [/(?<![.\w])confirm\s*\(/, 'confirm'],
  [/(?<![.\w])prompt\s*\(/, 'prompt'],
];
const scanTargets = [
  ...files.map((name) => path.join(RENDERER, name)),
  path.join(STUDIO, 'main.js'),
  path.join(STUDIO, 'preload.js'),
];
for (const target of scanTargets) {
  const source = fs.readFileSync(target, 'utf8');
  const lines = source.split('\n');
  lines.forEach((line, index) => {
    if (/^\s*(\*|\/\/)/.test(line)) return;
    for (const [pattern, label] of FORBIDDEN) {
      if (pattern.test(line)) failures.push(`弹窗调用 ${path.basename(target)}:${index + 1} ${label} → ${line.trim()}`);
    }
  });
}

const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
for (const match of html.matchAll(/<script src="([^"]+)"/g)) {
  const ref = path.resolve(RENDERER, match[1]);
  if (!fs.existsSync(ref)) failures.push(`index.html 引用了不存在的脚本：${match[1]}`);
}
const appSource = fs.readFileSync(path.join(RENDERER, 'app.js'), 'utf8');
for (const match of appSource.matchAll(/(\w+): \(host\) => window\.(mount\w+)\(host\)/g)) {
  const [, componentId, mounter] = match;
  const defined = files.some((name) => {
    const source = fs.readFileSync(path.join(RENDERER, name), 'utf8');
    return source.includes(`window.${mounter} =`) || source.includes(`window.${mounter}=`);
  });
  if (!defined) failures.push(`组件 ${componentId} 的挂载函数 ${mounter} 没有定义`);
}

if (failures.length) {
  console.error('静态检查未通过：');
  for (const failure of failures) console.error('  ✗ ' + failure);
  process.exitCode = 1;
} else {
  console.log(`静态检查通过：${files.length} 个渲染文件语法正常、零弹窗调用、脚本引用与挂载函数齐全`);
}
