
import fs from 'node:fs';
import path from 'node:path';
const html = fs.readFileSync('work/webview2/ui/index.html','utf8');
const ids = [...html.matchAll(/id="([a-zA-Z0-9_-]+)"/g)].map(m=>m[1]);
const actions = [...html.matchAll(/data-action="([a-zA-Z0-9_-]+)"/g)].map(m=>m[1]);
const probes = fs.readdirSync('work').filter(f=>/^(probe|qa)-.*\.ps1$/.test(f));
const probeSrc = probes.map(f=>fs.readFileSync(path.join('work',f),'utf8')).join('\n');
const mainSrc = fs.readFileSync('shell/main.js','utf8');
const uiSrc = fs.readFileSync('work/webview2/ui/assets/js/shell.js','utf8');
// an element counts as covered when its id appears in a probe script or in shell/main.js probe blocks
const covered = (name) => probeSrc.includes(name) || mainSrc.includes('#'+name) || mainSrc.includes('"'+name+'"');
const unIds = ids.filter(i=>!/^(view|tab|dl|col|fav|hist|ext|pz|menu|dialog|about|set|ntp)/.test(i) && !covered(i));
const unActs = actions.filter(a=>!probeSrc.includes(a) && !mainSrc.includes("'"+a+"'") && !mainSrc.includes('"'+a+'"'));
console.log('probes=' + probes.length + ' ids=' + ids.length + ' actions=' + actions.length);
console.log('UNCOVERED-IDS ' + unIds.length + ': ' + unIds.join(' '));
console.log('UNCOVERED-ACTIONS ' + unActs.length + ': ' + unActs.join(' '));
