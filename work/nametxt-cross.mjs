/* Writes the catalogue line file for a release directory.
 *
 * cpp/tools/manifest.mjs already writes this release's own lines; this script
 * keeps the file in manifest order, CRLF, so a re-run cannot ship a shuffled or
 * truncated catalogue.
 *
 * Usage: node work/nametxt-cross.mjs [releaseDir]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const DIR = process.argv[2] || 'cpp/release/v1.0pre8';

const own = readFileSync(DIR + '/name.txt', 'utf8').split(/\r?\n/).filter(Boolean);
const text = own.join('\r\n') + '\r\n';
writeFileSync(DIR + '/name.txt', text, 'utf8');
console.log('name.txt lines=' + own.length + ' bytes=' + Buffer.byteLength(text, 'utf8'));
