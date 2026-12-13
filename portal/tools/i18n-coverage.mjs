// 词条覆盖率检查：把 public 下所有中文字面量与 translate.js 的键比对，列出未收录项。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'portal/public';
const CJK = /[\u4e00-\u9fff]/;
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (p.endsWith('.js') || p.endsWith('.html')) files.push(p);
  }
})(ROOT);

const literalOf = new Map();
for (const file of files) {
  if (file.endsWith('translate.js')) continue;
  const text = fs.readFileSync(file, 'utf8');
  const push = (value) => {
    const line = value.trim();
    if (!CJK.test(line) || line.length > 200) return;
    if (/^https?:/.test(line)) return;
    if (!literalOf.has(line)) literalOf.set(line, file);
  };
  for (const m of text.matchAll(/'([^'\\\n]{1,200})'/g)) push(m[1]);
  for (const m of text.matchAll(/"([^"\\\n]{1,200})"/g)) push(m[1]);
  for (const m of text.matchAll(/`([^`\\]{1,200})`/g)) {
    for (const part of m[1].split(/\$\{[^}]*\}/)) push(part);
  }
  for (const m of text.matchAll(/>([^<>{}\n]{1,200})</g)) push(m[1]);
}

const translate = fs.readFileSync(path.join(ROOT, 'assets/translate.js'), 'utf8');
const keys = new Set([...translate.matchAll(/^\s{2}"((?:[^"\\]|\\.)*)":/gm)].map((m) => JSON.parse('"' + m[1] + '"')));
const words = fs.readFileSync(path.join(ROOT, 'assets/i18n.js'), 'utf8');
const wordKeys = new Set([...words.matchAll(/^\s{2}'([^']+)':/gm)].map((m) => m[1]));

const missing = [];
for (const [line, file] of literalOf) {
  if (keys.has(line) || wordKeys.has(line)) continue;
  if (/[<>{}]/.test(line)) continue;
  missing.push({ line, file });
}

console.log(`词条 ${keys.size} · 字面量 ${literalOf.size} · 缺 ${missing.length}`);
for (const item of missing.slice(0, 60)) console.log(`  ${item.line}   (${item.file})`);
if (process.argv.includes('--json')) fs.writeFileSync('C:/Users/REDMI/AppData/Local/Temp/i18n-missing.json', JSON.stringify(missing, null, 1));
