#!/usr/bin/env node
/* Count the code this repository actually contains, by area and by language.
 *
 * "How big is this app" is a question people answer with a feeling. This
 * script answers it with a number, and it says what it did NOT count, because
 * a size claim that quietly includes node_modules or the release artifacts is
 * not a measurement.
 *
 * Usage: node work/loc-report.mjs [--json] [--root <dir>]
 */
import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', 'history', 'release', 'out', 'build', 'dist', '.cache', 'vendor']);
const SKIP_EXT = new Set(['.exe', '.dll', '.ico', '.png', '.jpg', '.webp', '.woff2', '.asar', '.node', '.map']);
const BINARY_PROBE = 4096;
const MAX_FILE = 8 * 1024 * 1024;

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const rootArg = args.indexOf('--root');
const root = rootArg >= 0 ? args[rootArg + 1] : '.';

const byArea = new Map();
const byLang = new Map();
let files = 0;
let lines = 0;
let bytes = 0;
let skippedBig = 0;
let skippedBin = 0;

function areaOf(rel) {
  const p = rel.split(path.sep);
  if (p.length === 1) return '(root)';
  if (p[0] === 'cpp' && p.length > 1) return 'cpp/' + (p[1] || '');
  if (p[0] === 'work' && p.length > 1) return 'work/' + (p[1] || '');
  if (p[0] === 'docs') return 'docs';
  if (p[0] === 'shell') return 'shell';
  return p[0];
}

function langOf(file) {
  const ext = path.extname(file).toLowerCase();
  const map = {
    '.c': 'C', '.h': 'C/C++ header', '.cc': 'C++', '.cpp': 'C++', '.hpp': 'C++ header',
    '.js': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.ts': 'TypeScript',
    '.json': 'JSON', '.md': 'Markdown', '.txt': 'text', '.html': 'HTML', '.css': 'CSS',
    '.ps1': 'PowerShell', '.sh': 'shell', '.py': 'Python', '.nsi': 'NSIS', '.xml': 'XML',
    '.yml': 'YAML', '.yaml': 'YAML', '.grd': 'Chromium resource', '.svg': 'SVG'
  };
  return map[ext] || (ext || '(none)');
}

function walk(dir, rel) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    const relPath = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(abs, relPath);
      continue;
    }
    if (!entry.isFile()) continue;
    if (SKIP_EXT.has(path.extname(entry.name).toLowerCase())) continue;
    let st;
    try { st = fs.statSync(abs); } catch { continue; }
    if (st.size > MAX_FILE) { skippedBig++; continue; }
    let buf;
    try { buf = fs.readFileSync(abs); } catch { continue; }
    const head = buf.subarray(0, BINARY_PROBE);
    if (head.includes(0)) { skippedBin++; continue; }
    const text = buf.toString('utf8');
    const n = text.length === 0 ? 0 : text.split('\n').length;
    files++;
    lines += n;
    bytes += st.size;
    const area = areaOf(relPath);
    const lang = langOf(entry.name);
    byArea.set(area, (byArea.get(area) || 0) + n);
    byLang.set(lang, (byLang.get(lang) || 0) + n);
  }
}

walk(path.resolve(root), '');

const rows = [...byArea.entries()].sort((a, b) => b[1] - a[1]);
const langs = [...byLang.entries()].sort((a, b) => b[1] - a[1]);
const result = { root, files, lines, mb: Math.round((bytes / 1048576) * 10) / 10, skippedBig, skippedBin, byArea: rows, byLang: langs };

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log('root      ' + root);
  console.log('files     ' + files);
  console.log('lines     ' + lines);
  console.log('megabytes ' + result.mb + '   (counted files only)');
  console.log('');
  console.log('by area');
  for (const [area, n] of rows.slice(0, 24)) console.log('  ' + String(n).padStart(9) + '  ' + area);
  console.log('');
  console.log('by language');
  for (const [lang, n] of langs.slice(0, 16)) console.log('  ' + String(n).padStart(9) + '  ' + lang);
  if (skippedBig || skippedBin) console.log('\nskipped: ' + skippedBig + ' oversized, ' + skippedBin + ' binary');
}
