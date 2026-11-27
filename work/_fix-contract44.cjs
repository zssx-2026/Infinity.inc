
const fs = require('node:fs');
const p = 'shell/verify-contract.mjs';
let s = fs.readFileSync(p, 'utf8');
s = s.replace("ok(main.indexOf('function renameCollection(id, name)') >= 0, 'the core can rename a collection');",
  "ok(uiJs.indexOf('function renameCollection(id, name)') >= 0, 'the core can rename a collection');");
s = s.replace("ok(main.indexOf('hit.name = label;') >= 0 && main.indexOf('writeList(COLL_KEY, collections);') >= 0, 'renaming rewrites the collection store');",
  "ok(uiJs.indexOf('hit.name = label;') >= 0 && uiJs.indexOf('writeList(COLL_KEY, collections);') >= 0, 'renaming rewrites the collection store');");
s = s.replace("ok(main.indexOf('renameCollection: renameCollection,') >= 0 && main.indexOf('rename: renameCollection,') >= 0, 'the rename is reachable from the core API and the parts');",
  "ok(uiJs.indexOf('renameCollection: renameCollection,') >= 0 && uiJs.indexOf('rename: renameCollection,') >= 0, 'the rename is reachable from the core API and the parts');");
s = s.split('i18nSrc.indexOf').join('i18n.indexOf');
s = s.replace("ok(cssSrc.indexOf('.internal-input {') >= 0, 'the inline editor has its own style');",
  "ok(read('work/webview2/ui/assets/css/shell.css').indexOf('.internal-input {') >= 0, 'the inline editor has its own style');");
fs.writeFileSync(p, s, 'utf8');
console.log('fixed');
