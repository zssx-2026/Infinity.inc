/* module runtime shared by the expanded IPM sources.
 * It reproduces exactly what the esbuild bundle did: one cached factory per
 * module, called once, returning its exports.
 * Regenerate the tree with: node work/ipm-expand.mjs
 */
"use strict";
var path = require("path");
/* keys are package-relative paths, the same strings the bundle used */
var PKG_ROOT = path.resolve(__dirname, "..");
var cache = Object.create(null);
var factories = Object.create(null);
function define(name, fn) {
  if (factories[name]) { throw new Error("module defined twice: " + name); }
  factories[name] = fn;
}
function requireModule(name) {
  if (cache[name]) { return cache[name].exports; }
  /* the defining file registers itself on first load; node caches it, so a
   * cycle resolves in the same order the bundle resolved it */
  if (!factories[name]) { require(path.join(PKG_ROOT, name)); }
  var fn = factories[name];
  if (!fn) { throw new Error("module not defined: " + name); }
  var mod = { exports: {} };
  cache[name] = mod;
  fn(mod.exports, mod);
  return mod.exports;
}
module.exports = { define, requireModule, cache, factories };
