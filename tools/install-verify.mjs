// tools/install-verify.mjs - post-install per-file verification, one copy for
// both packagers (cpp/tools/package.mjs C++ suite, tools/pack-electron.mjs
// Server/Studio). Design: package time hash every file the NSIS script will
// copy into $INSTDIR (stageVerifier walks the staged payload, the same tree
// the File commands read, so manifest and script cannot drift); install time
// one powershell.exe pass re-hashes each installed file and writes
// integrity.log + integrity.ok; NSIS only tests for integrity.ok (marker is
// removed first, so a stale one cannot pass), so no nsExec stack-order trap
// and a missing powershell fails closed: SetErrorLevel 1 + Abort.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const SRC_PS1 = path.join(HERE, 'verify-integrity.ps1');

function hashFile(abs) {
  const h = createHash('sha256');
  const fd = fs.openSync(abs, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      h.update(buf.subarray(0, n));
    }
  } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

// Files the installer itself writes after verification, or the manifest
// itself: excluded from the hash list, listed in the manifest's excluded[]
// for the record.
const SKIP = new Set(['integrity.json', 'integrity.ok', 'Uninstall.exe']);

function buildManifest(payload) {
  const files = [];
  (function walk(dir) {
    for (const n of fs.readdirSync(dir).sort()) {
      const abs = path.join(dir, n);
      const rel = path.relative(payload, abs).split(path.sep).join('/');
      const st = fs.lstatSync(abs);
      if (st.isDirectory()) { walk(abs); continue; }
      if (!st.isFile() || SKIP.has(rel)) continue;
      files.push({ path: rel.split('/').join(String.fromCharCode(92)), bytes: st.size, sha256: hashFile(abs) });
    }
  })(payload);
  files.sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
  return { format: 'install-integrity/v1', excluded: Array.from(SKIP), files: files };
}

// Drop verify-integrity.ps1 into the staged payload, then hash the payload
// (verifier included) and write integrity.json. Call after staging is done and
// before the NSI is compiled.
function stageVerifier(payload) {
  fs.copyFileSync(SRC_PS1, path.join(payload, 'verify-integrity.ps1'));
  const mf = buildManifest(payload);
  fs.writeFileSync(path.join(payload, 'integrity.json'), JSON.stringify(mf, null, 1), 'utf8');
  return mf;
}

// NSIS block, placed after every File command of the install section.
// addFiles=true for generators whose File lines are explicit per-name (C++
// suite); false when a File /r already carries the whole payload
// (pack-electron). Stack order measured by work/_nsiprobe: ExecToStack pops
// exit code first, stdout second. Labels at column 0. /SD keeps the failure
// MessageBox from blocking a silent install.
function nsiVerifyLines(addFiles) {
  const out = [];
  if (addFiles) {
    out.push('  File "verify-integrity.ps1"');
    out.push('  File "integrity.json"');
  }
  out.push("  nsExec::ExecToStack '\"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe\" -NoProfile -ExecutionPolicy Bypass -File \"$INSTDIR\\verify-integrity.ps1\" -Root \"$INSTDIR\" -Manifest \"$INSTDIR\\integrity.json\" -LogPath \"$INSTDIR\\integrity.log\"'");
  out.push('  Pop $R9');
  out.push('  Pop $R8');
  out.push('  DetailPrint "integrity exit=$R9"');
  out.push('  IfFileExists "$INSTDIR\\integrity.ok" 0 verify_fail');
  out.push('  Goto verify_ok');
  out.push('verify_fail:');
  out.push('  SetErrorLevel 1');
  out.push('  DetailPrint "file verification failed, see integrity.log"');
  out.push('  MessageBox MB_ICONSTOP|MB_OK "File verification failed. See integrity.log" /SD IDOK');
  out.push('  Abort');
  out.push('verify_ok:');
  return out;
}

export { hashFile, buildManifest, stageVerifier, nsiVerifyLines };
