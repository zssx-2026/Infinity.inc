import fs from 'node:fs';
const b = fs.readFileSync('work/_cov3.log');
const s = b[0] === 0xff && b[1] === 0xfe ? b.slice(2).toString('utf16le') : b.toString('utf8');
for (const l of s.split(/\r?\n/)) if (/manifest files|PARTIAL|COVERAGE files|COVERAGE-|release-binaries/.test(l)) console.log(l);
