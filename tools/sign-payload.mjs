/* sign-payload.mjs - Authenticode-sign every PE (.exe/.dll) under a payload
 * tree with the Infinity.Inc code-signing certificate, per the standing
 * directive that all shipped applications and files carry the company
 * signature (m16467). Signing happens BEFORE the integrity manifest is
 * generated so the manifest hashes the signed bytes, and it hard-fails the
 * pack when any file cannot reach status Valid - a half-signed payload must
 * never ship. */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const THUMBPRINT = process.env.INC_CERT_THUMBPRINT || '3C626CCE1DFA8833F844BA176DB1922B7B4069C2';

function signPe(file) {
  const script = [
    '$cert = Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.Thumbprint -eq "' + THUMBPRINT + '" }',
    'if (-not $cert) { "NO_CERT"; exit 3 }',
    '$sig = Set-AuthenticodeSignature -FilePath "' + file.split('\\').join('\\\\') + '" -Certificate $cert -TimestampServer "http://timestamp.digicert.com" -HashAlgorithm SHA256',
    '$sig.Status'
  ].join('; ');
  let out = '';
  try {
    out = execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || '') + (e.message || ''));
  }
  const status = String(out).trim().split(/\r?\n/).pop();
  if (status !== 'Valid') {
    throw new Error('sign failed (' + status + '): ' + file);
  }
  return status;
}

/* Sign every PE under dir (recursive). Returns the signed file list so the
 * packer log can quote what it stamped. */
export function signTree(dir) {
  const signed = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) { walk(p); continue; }
      if (/\.(exe|dll)$/i.test(entry.name)) {
        signPe(p);
        signed.push(path.relative(dir, p));
      }
    }
  };
  walk(dir);
  return signed;
}
