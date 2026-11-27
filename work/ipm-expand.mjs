/* ipm-expand.mjs - recover the InfinityPackageManager source tree from its bundle.
 *
 * The package ships exactly one piece of code: bundle.js, an esbuild output
 * whose src/ and bin/ directories were never checked in. Every module is still
 * present inside it, one __commonJS wrapper per file, so the tree can be
 * rebuilt mechanically instead of guessed at:
 *
 *   // src/registry.js
 *   var require_registry = __commonJS({
 *     "src/registry.js"(exports2, module2) { <body> }
 *   });
 *
 * Cross-module calls in the bundle are local factory calls (require_config()).
 * They are rewritten to requireModule("<path>") so the expanded files are real
 * CommonJS modules that run under plain node, with the same caching the bundle
 * had. Nothing in a body is otherwise edited: what ships is what you read.
 *
 * usage: node work/ipm-expand.mjs [--check]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PKG = path.join(ROOT, 'InfinityPackageManager', 'InfinityPackageManager');
const BUNDLE = path.join(PKG, 'bundle.js');
const REL_BUNDLE = 'InfinityPackageManager/InfinityPackageManager/bundle.js';

/* bundle paths that are not under src/ still need a home in the package */
const OUT_PATH = {
  'node_modules/fzstd/lib/index.js': 'src/vendor/fzstd/index.js'
};

const text = fs.readFileSync(BUNDLE, 'utf8');
const lines = text.split('\n');

/* ---- split into sections ------------------------------------------------ */
const sections = [];
let current = null;
lines.forEach((line, i) => {
  const m = /^\/\/ (\S.*)$/.exec(line);
  if (m && m[1].indexOf(' ') < 0 || (m && /^(src|bin|node_modules)\//.test(m[1]))) {
    current = { marker: m[1], start: i, body: [] };
    sections.push(current);
    return;
  }
  if (current) { current.body.push(line); }
});
const prelude = lines.slice(0, sections.length ? sections[0].start : lines.length);

/* ---- parse each section ------------------------------------------------- */
const modules = [];
const problems = [];
for (const s of sections) {
  const outPath = OUT_PATH[s.marker] || s.marker;
  const head = /^var (require_[A-Za-z0-9_]+) = __commonJS\(\{\s*$/.exec(s.body[0] || '');
  if (!head) {
    /* bin/ entry points are plain top-level code, not wrappers */
    if (/^bin\//.test(s.marker)) {
      /* an entry section has no wrapper: every line after the marker is code */
      modules.push({ marker: s.marker, outPath, name: null, body: s.body, entry: true });
      continue;
    }
    problems.push(s.marker + ': no __commonJS wrapper');
    continue;
  }
  const sig = /^\s*"([^"]+)"\(([^)]*)\) \{\s*$/.exec(s.body[1] || '');
  if (!sig) { problems.push(s.marker + ': no module signature'); continue; }
  if (sig[1] !== s.marker) { problems.push(s.marker + ': signature says ' + sig[1]); continue; }
  /* last two non-empty lines close the wrapper: "  }" then "});" */
  const body = s.body.slice(2);
  let end = body.length;
  while (end > 0 && body[end - 1].trim() === '') { end -= 1; }
  if (body[end - 1].trim() !== '});') { problems.push(s.marker + ': no closing });'); continue; }
  end -= 1;
  while (end > 0 && body[end - 1].trim() === '') { end -= 1; }
  if (body[end - 1].trim() !== '}') { problems.push(s.marker + ': no closing }'); continue; }
  end -= 1;
  modules.push({ marker: s.marker, outPath, name: head[1], params: sig[2], body: body.slice(0, end), entry: false });
}
if (problems.length) { throw new Error('bundle layout not understood:\n  ' + problems.join('\n  ')); }

/* ---- rewrite the local factory calls ----------------------------------- */
const byFactory = Object.create(null);
for (const mod of modules) { if (mod.name) { byFactory[mod.name] = mod.outPath; } }

function rewrite(body) {
  return body.map((line) => line.replace(/require_([A-Za-z0-9_]+)\(\)/g, (all, id) => {
    const target = byFactory['require_' + id];
    if (!target) { return all; }
    return 'requireModule("' + target + '")';
  }));
}

function dedent(body, n) {
  return body.map((line) => {
    let i = 0;
    while (i < n && line.charAt(i) === ' ') { i += 1; }
    return line.slice(i);
  });
}

/* ---- write -------------------------------------------------------------- */
const RUNTIME = 'src/_bundle-runtime.js';
const runtimeSrc = [
  '/* module runtime shared by the expanded IPM sources.',
  ' * It reproduces exactly what the esbuild bundle did: one cached factory per',
  ' * module, called once, returning its exports.',
  ' * Regenerate the tree with: node work/ipm-expand.mjs',
  ' */',
  '"use strict";',
  'var path = require("path");',
  '/* keys are package-relative paths, the same strings the bundle used */',
  'var PKG_ROOT = path.resolve(__dirname, "..");',
  'var cache = Object.create(null);',
  'var factories = Object.create(null);',
  'function define(name, fn) {',
  '  if (factories[name]) { throw new Error("module defined twice: " + name); }',
  '  factories[name] = fn;',
  '}',
  'function requireModule(name) {',
  '  if (cache[name]) { return cache[name].exports; }',
  '  /* the defining file registers itself on first load; node caches it, so a',
  '   * cycle resolves in the same order the bundle resolved it */',
  '  if (!factories[name]) { require(path.join(PKG_ROOT, name)); }',
  '  var fn = factories[name];',
  '  if (!fn) { throw new Error("module not defined: " + name); }',
  '  var mod = { exports: {} };',
  '  cache[name] = mod;',
  '  fn(mod.exports, mod);',
  '  return mod.exports;',
  '}',
  'module.exports = { define, requireModule, cache, factories };',
  ''
].join('\n');

function runtimeRel(fromOut) {
  let rel = path.posix.relative(path.posix.dirname(fromOut), RUNTIME);
  if (rel.charAt(0) !== '.') { rel = './' + rel; }
  return rel;
}

function moduleFile(mod) {
  const body = rewrite(dedent(mod.body, 4));
  const out = [];
  out.push('/* ' + mod.marker + ' - expanded from ' + REL_BUNDLE + '.');
  out.push(' * Regenerate with: node work/ipm-expand.mjs');
  out.push(' */');
  out.push('"use strict";');
  out.push('var runtime = require("' + runtimeRel(mod.outPath) + '");');
  out.push('var requireModule = runtime.requireModule;');
  out.push('runtime.define("' + mod.outPath + '", function (exports2, module2) {');
  out.push.apply(out, body.map((l) => (l ? '  ' + l : l)));
  out.push('});');
  out.push('module.exports = runtime.requireModule("' + mod.outPath + '");');
  out.push('');
  return out.join('\n');
}

function entryFile(mod) {
  const body = rewrite(dedent(mod.body, 0));
  const out = [];
  out.push('#!/usr/bin/env node');
  out.push('/* ' + mod.marker + ' - expanded from ' + REL_BUNDLE + '.');
  out.push(' * Regenerate with: node work/ipm-expand.mjs');
  out.push(' */');
  out.push('"use strict";');
  out.push('var runtime = require("' + runtimeRel(mod.outPath) + '");');
  out.push('var requireModule = runtime.requireModule;');
  out.push.apply(out, body);
  out.push('');
  return out.join('\n');
}

const checkOnly = process.argv.includes('--check');
const written = [];
for (const mod of modules) {
  const rel = path.join(PKG, mod.outPath);
  const src = mod.entry ? entryFile(mod) : moduleFile(mod);
  if (checkOnly) { written.push(mod.outPath); continue; }
  fs.mkdirSync(path.dirname(rel), { recursive: true });
  fs.writeFileSync(rel, src, 'utf8');
  written.push(mod.outPath);
}
if (!checkOnly) {
  const rt = path.join(PKG, RUNTIME);
  fs.mkdirSync(path.dirname(rt), { recursive: true });
  fs.writeFileSync(rt, runtimeSrc, 'utf8');
}

const srcMods = modules.filter((m) => !m.entry);
const entries = modules.filter((m) => m.entry);
const lineCount = modules.reduce((n, m) => n + m.body.length, 0);
console.log('modules=' + srcMods.length + ' entries=' + entries.length + ' bundleLines=' + lineCount);
console.log('entry: ' + entries.map((m) => m.outPath).join(', '));
console.log('vendored: ' + Object.keys(OUT_PATH).map((k) => k + ' -> ' + OUT_PATH[k]).join(', '));
console.log(checkOnly ? 'IPM-EXPAND CHECK OK (nothing written)' : 'IPM-EXPAND OK (' + written.length + ' files)');
