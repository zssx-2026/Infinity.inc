import fs from 'node:fs';
const live = await (await fetch('https://infinity-verify.pages.dev/')).text();
const loc = fs.readFileSync('work/verify-gate/index.html', 'utf8');
console.log('live-chars=' + live.length, 'local-chars=' + loc.length, 'identical=' + (live.trim() === loc.trim()));
if (live.trim() !== loc.trim()) {
  const dates = (s) => [...new Set(s.match(/20\d{2}-\d{2}-\d{2}/g) || [])].join(',');
  console.log('live-dates:', dates(live));
  console.log('local-dates:', dates(loc));
  // first divergence
  const a = live.trim(), b = loc.trim();
  let i = 0; while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
  console.log('diverge@' + i, 'live:…' + a.slice(Math.max(0,i-40), i+60).replace(/\s+/g,' '), 'local:…' + b.slice(Math.max(0,i-40), i+60).replace(/\s+/g,' '));
}
