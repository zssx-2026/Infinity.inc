/*
 * elev.js - running a setup that asks to be elevated.
 *
 * The Studio and Server setups carry RequestExecutionLevel admin: the
 * installer-cache step copies $EXEPATH under $PROGRAMFILES64, which needs
 * admin, so CreateProcess must not spawn them directly. CreateProcess refuses
 * to elevate a child, libuv reports that refusal as EACCES with errno -4092
 * (ERROR_ELEVATION_REQUIRED = 740), and the old code read that as a transient
 * file lock and retried the same doomed spawn three times. The failures that
 * look alike are different: a file sharing lock is EBUSY (-4082), and it
 * still deserves a retry (measured: a FileShare.None lock on a copy of either
 * package raises EBUSY on both; only the elevated package free-spawn raises
 * -4092).
 *
 * ShellExecute is the documented way to launch an elevated target, and
 * cmd /c start "" /WAIT reaches it while still waiting for the elevated
 * child and carrying its exit code back through %errorlevel%. Two measured
 * details shape the launch below (work/_eacces-g7.mjs, _eacces-g9.mjs):
 *   - the file path AND the argument line travel as environment variables,
 *     because cmd re-parses the batch line after expansion and a path with
 *     spaces survives quoting that way, while an _?=<dir> argument with
 *     non-ASCII characters must never be written into a file (the batch file
 *     itself is fixed ASCII text, so nothing in it can be lossy);
 *   - start /WAIT on a path that vanished never returns, so the timeout is
 *     ours and the kill takes the tree (taskkill /T), not just cmd.exe.
 *
 * Nothing here decides whether a package needs elevation: runElevated is only
 * reached after spawn has answered errno -4092 once, because for an
 * asInvoker package the direct spawn IS the installer starting, and probing
 * first would launch it twice.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

/* ERROR_ELEVATION_REQUIRED as libuv reports it. Stable across the free and
 * locked probes measured in work/_eacces-probe; anything else keeps the old
 * transient handling. */
export const ELEVATION_ERRNO = -4092;

export function isElevationRequired(error) {
  return !!error && error.errno === ELEVATION_ERRNO;
}

/* One argument for the batch line: NSIS takes _?=<dir> with the whole
 * parameter quoted when the directory has spaces, and /S never needs quotes. */
function batArg(a) {
  const s = String(a);
  return /[\s"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function killTree(pid) {
  try {
    spawn('taskkill.exe', ['/F', '/T', '/PID', String(pid)], { windowsHide: true, stdio: 'ignore' });
  } catch (error) { /* the tree is already gone, or we never got a pid */ }
}

/*
 * Launch file with args through ShellExecute and wait for the elevated child
 * to finish. Resolves { code, timedOut, error } - never throws, because both
 * callers answer a route and a route needs a status either way.
 */
export function runElevated(file, args, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 900000;
  return new Promise((resolve) => {
    let settled = false;
    let dir = '';
    const cleanup = () => {
      if (!dir) return;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (error) { /* best effort */ }
      dir = '';
    };
    const done = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };
    let child = null;
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inf-elev-'));
      const bat = path.join(dir, 'run.bat');
      const lines = [
        '@echo off',
        'start "" /WAIT "%SETUP_EXE%" %SETUP_ARGS%',
        'exit /b %errorlevel%'
      ];
      fs.writeFileSync(bat, lines.join('\r\n') + '\r\n', 'ascii');
      const argLine = (args || []).map(batArg).join(' ');
      const env = Object.assign({}, process.env, {
        SETUP_EXE: file,
        SETUP_ARGS: argLine
      });
      child = spawn(process.env.ComSpec || 'cmd.exe', ['/c', bat], {
        windowsHide: true,
        stdio: 'ignore',
        env: env
      });
      const timer = setTimeout(() => {
        if (child) killTree(child.pid);
        done({ code: null, timedOut: true, error: 'elevated setup did not finish in ' + timeoutMs + ' ms' });
      }, timeoutMs);
      child.once('error', (error) => {
        clearTimeout(timer);
        done({ code: null, timedOut: false, error: String((error && error.message) || error) });
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        done({ code: code === null ? null : code, timedOut: false, error: null });
      });
    } catch (error) {
      done({ code: null, timedOut: false, error: String((error && error.message) || error) });
    }
  });
}
