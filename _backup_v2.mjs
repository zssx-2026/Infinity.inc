#!/usr/bin/env node
/* infinity workspace backup v2 - rolling GitHub releases, content-addressed dedup, 8-way concurrent. */
'use strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';


const ROOT = 'D:/dev/DeepSeekHarnessWorkspace/Infinity.inc';
const STATE = path.join(ROOT, '.backup-state.json');
const REPO = 'zssx-2026/backup';
const TAG0 = 'workspace-backup';
const BIG = 64 * 1048576;
const CONC = 2;
const API = 'https://api.github.com', UP = 'https://uploads.github.com';
const TOKEN = process.env.IG_GH_TOKEN || '';
const NL = String.fromCharCode(10);
const log = m => { process.stdout.write(new Date().toISOString() + ' ' + m + NL); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const EXCLUDE = ['.git','history','temp','node_modules','build','dist','installers','Chormium','undefined','work/archive','work/chromium-trim','work/webview2','work/_retired-products','work/_retired-sea-out','work/_retired-iim','work/_pack-electron','work/_qa-pre7','work/_qa-pre8','work/_append-segment','work/_wv2test','work/session-history','work/jslayout','Infinity Cloud/sourcecode','Infinity Cloud/build','Infinity Cloud/setup-stage'];
function excluded(r) {
  r = r.split(path.sep).join('/');
  if (r === '.backup-state.json' || r === '_backup_v2.mjs' || r.indexOf('.retired-') >= 0) return true;
  for (const s of r.split('/')) if (s === '.git' || s === 'node_modules') return true;
  if (/probe-.*-profile|portable-profile|qa-session-profile/.test(r)) return true;
  for (const e of EXCLUDE) if (r === e || r.startsWith(e + '/')) return true;
  return false;
}
function walk(dir, base, out) {
  let es; try { es = fs.readdirSync(dir, {withFileTypes:true}); } catch (e) { return; }
  for (const e of es) {
    const abs = dir + '/' + e.name, rr = base ? base + '/' + e.name : e.name;
    if (excluded(rr)) continue;
    if (e.isDirectory()) walk(abs, rr, out);
    else if (e.isFile()) { try { const s = fs.statSync(abs).size; if (s > 0) out.push({rel:rr, abs, size:s}); } catch (err) {} }
  }
}
const H = () => ({'User-Agent':'infinity-backup-v2','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Authorization':'Bearer ' + TOKEN});
async function gh(method, p, body) {
  const init = {method, headers:H()};
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const r = await fetch(API + p, init);
  if (!r.ok) { let m=''; try { m=(await r.json()).message||''; } catch(e) {} const er = new Error('GH '+r.status+' '+method+' '+p+' '+m); er.status=r.status; throw er; }
  return r.json().catch(()=>({}));
}
function bodyFor(f) { return f.buffer || fs.readFileSync(f.abs); }
async function uploadAsset(relId, name, f) {
  const url = UP + '/repos/' + REPO + '/releases/' + relId + '/assets?name=' + encodeURIComponent(name);
  let last;
  for (let a = 0; a < 4; a++) {
    try {
      const r = await fetch(url, {method:'POST', headers:Object.assign(H(), {'Content-Type':'application/octet-stream'}), body: bodyFor(f)});
      if (r.ok) return await r.json();
      let m=''; try { m=(await r.json()).message||''; } catch(e) {}
      last = new Error('UP '+r.status+' '+m);
      if (r.status===422 || r.status===401) break;
      if (r.status===403 || r.status===429) { const ra=Number(r.headers.get('retry-after')||0); log('RATE-LIMIT '+r.status+' backoff '+Math.max(ra,180)+'s'); await sleep(Math.max(ra,120)*1000); continue; }
    } catch(e) { last = e; }
    await sleep(1000*(a+1));
  }
  throw last;
}
function sha(abs) { const h = crypto.createHash('sha256'); h.update(fs.readFileSync(abs)); return h.digest('hex'); }
function load() { try { return JSON.parse(fs.readFileSync(STATE,'utf8')); } catch(e) { return {repo:REPO, files:{}, uploads:{}}; } }
function save(s) { const t = STATE+'.tmp'; fs.writeFileSync(t, JSON.stringify(s)); fs.renameSync(t, STATE); }
async function releaseFor(tag) {
  try { return await gh('GET','/repos/'+REPO+'/releases/tags/'+tag); }
  catch(e) { if (e.status!==404) throw e;
    try { return await gh('POST','/repos/'+REPO+'/releases',{tag_name:tag,name:'Infinity workspace backup '+tag,body:'Rolling backup '+tag+'. Content-addressed assets; _manifest.json maps paths to assets.',prerelease:false}); }
    catch(e2) { if (e2.status===422) return gh('GET','/repos/'+REPO+'/releases/tags/'+tag); throw e2; } }
}
async function assetsOf(relId) {
  const m = new Map();
  for (let pg=1;;pg++) {
    const a = await gh('GET','/repos/'+REPO+'/releases/'+relId+'/assets?per_page=100&page='+pg);
    if (!Array.isArray(a)||!a.length) break;
    for (const x of a) m.set(x.name, x.id);
    if (a.length<100) break;
  }
  return m;
}
(async function main() {
  if (!TOKEN) { log('FATAL: no token'); process.exit(2); }
  const state = load(); state.repo=REPO; state.files=state.files||{}; state.uploads=state.uploads||{};
  const all=[]; walk(ROOT,'',all);
  const small=all.filter(f=>f.size<=BIG), big=all.filter(f=>f.size>BIG);
  log('SCOPE files='+all.length+' small='+small.length+' bigSkipped='+big.length);
  const byContent = new Map();
  for (const f of small) { try { f.sha=sha(f.abs); } catch(e) { continue; } f.aname='a_'+f.sha.slice(0,24)+'_'+f.size; if(!byContent.has(f.sha+':'+f.size)) byContent.set(f.sha+':'+f.size,f); }
  const unique=[...byContent.values()];
  const rels=[]; let creating=Promise.resolve();
  function ensureRelease(tag){ const p=creating.then(()=>releaseFor(tag)); creating=p.catch(()=>{}); return p; }
  for (let n=0;n<40;n++) {
    const tag = n===0?TAG0:(TAG0+'-'+(n+1));
    const rel = await ensureRelease(tag); if(!rel||!rel.id) break;
    const am = await assetsOf(rel.id); rels.push({tag,id:rel.id,assets:am});
    log('RELEASE '+tag+' assets='+am.size);
    if (am.size<1000) break;
  }
  for (const r of rels) for (const f of unique) {
    if (r.assets.has(f.aname)) { state.files[f.rel]={sha:f.sha,asset:f.aname,tag:r.tag,at:new Date().toISOString()}; f.done=true; break; }
    const prev=state.files[f.rel]; if(prev&&prev.sha===f.sha&&r.assets.has(prev.asset)){f.done=true;break;}
  }
  const pending=unique.filter(f=>!f.done);
  log('PENDING unique='+pending.length+' done='+(unique.length-pending.length));
  let idx=0, up=0, fail=0; const reserved=new Map();
  function takeSlot() { for (const r of rels) { const used = r.assets.size + (reserved.get(r.tag)||0); if (used < 1000) { reserved.set(r.tag,(reserved.get(r.tag)||0)+1); return r; } } return null; }
  async function worker() {
    while(true) {
      const f=pending[idx++]; if(!f) return;
      let r=takeSlot();
      if(!r){ const tag=TAG0+'-'+(rels.length+1); const nr=await ensureRelease(tag); r={tag,id:nr.id,assets:new Map()}; rels.push(r); reserved.set(tag,1); log('RELEASE created '+tag); }
      try {
        await sleep(1500); const a=await uploadAsset(r.id,f.aname,f); r.assets.set(f.aname,a.id); reserved.set(r.tag,Math.max(0,(reserved.get(r.tag)||0)-1));
        state.files[f.rel]={sha:f.sha,asset:f.aname,tag:r.tag,at:new Date().toISOString()};
        state.uploads[f.aname]={size:f.size,count:(state.uploads[f.aname]?state.uploads[f.aname].count:0)+1};
        up++; if(up%100===0){save(state);log('PROGRESS up='+up+' fail='+fail+' slot='+r.tag+' assets='+r.assets.size);}
      } catch(e){ fail++; reserved.set(r.tag,Math.max(0,(reserved.get(r.tag)||0)-1)); log('FAIL '+f.rel+' '+e.message); }
    }
  }
  await Promise.all(Array.from({length:CONC},worker));
  save(state);
  for(const r of rels){
    if(r.assets.has('_manifest.json')){ try{ await gh('DELETE','/repos/'+REPO+'/releases/assets/'+r.assets.get('_manifest.json')); r.assets.delete('_manifest.json'); }catch(e){} }
    const mf={repo:REPO,tag:r.tag,generatedAt:new Date().toISOString(),count:r.assets.size,files:Object.fromEntries(Object.entries(state.files).filter(([k,v])=>v.tag===r.tag)),restore:'asset name = a_<sha24>_<size>'};
    const buf=Buffer.from(JSON.stringify(mf));
    const a=await uploadAsset(r.id,'_manifest.json',{buffer:buf,size:buf.length}); r.assets.set('_manifest.json',a.id);
    log('MANIFEST '+r.tag+' count='+mf.count);
  }
  log('DONE up='+up+' fail='+fail+' releases='+rels.map(r=>r.tag+':'+r.assets.size).join(','));
  process.exitCode = fail?1:0;
})().catch(e=>{ log('FATAL '+(e.stack||e)); process.exit(1); });
