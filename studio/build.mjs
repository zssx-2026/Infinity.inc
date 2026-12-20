/*
 * build.mjs - 把 Infinity Studio 打成可直接分发的目录与 zip。
 *
 * 不依赖任何打包器：Electron 运行时解压出来就是成品，剩下的只是改可执行
 * 文件名字、把应用放进 resources/app。运行时优先用本机缓存，缓存缺失才下载
 * （npmmirror 镜像，与 shell/build.mjs 同一来源）。
 *
 *   node build.mjs            打包 win32-x64
 *   node build.mjs --arch=ia32 --zip=no
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const NL = String.fromCharCode(10);
const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const PRODUCT = 'Infinity Studio';
const OUT = path.join(HERE, 'release');
const log = (message) => process.stdout.write(message + NL);

const args = new Map(process.argv.slice(2).map((arg) => {
  const [key, value] = arg.replace(/^--/, '').split('=');
  return [key, value === undefined ? 'yes' : value];
}));
const arch = args.get('arch') || 'x64';
const wantZip = (args.get('zip') || 'yes') !== 'no';

/* 运行时版本：优先 shell 里安装过的 electron，其次环境变量，再次从缓存 zip 文件名推断。 */
const electronVersion = () => {
  const pkg = path.join(HERE, '..', 'shell', 'node_modules', 'electron', 'package.json');
  if (fs.existsSync(pkg)) return JSON.parse(fs.readFileSync(pkg, 'utf8')).version;
  if (process.env.INFINITY_ELECTRON_VERSION) return process.env.INFINITY_ELECTRON_VERSION;
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const cacheDir = path.join(local, 'electron', 'Cache', 'infinity');
  try {
    const found = fs.readdirSync(cacheDir).filter((name) => name.startsWith('electron-v') && name.includes('win32-x64'))
      .map((name) => /electron-v([0-9.]+)-win32/.exec(name)).filter(Boolean).map((match) => match[1]);
    if (found.length) return found.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  } catch { /* 缓存目录不存在 */ }
  return '33.4.11';
};

const runtimeRoots = () => {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const tools = process.env.INFINITY_RUNTIMES || 'D:/temp/tools/runtimes';
  return [
    path.join(tools, 'win-' + arch),
    tools,
    path.join(local, 'electron', 'Cache', 'infinity'),
    path.join(local, 'electron', 'Cache'),
    path.join(os.homedir(), '.cache', 'electron'),
  ];
};

const findRuntimeZip = (version) => {
  const want = 'electron-v' + version + '-win32-' + arch + '.zip';
  for (const root of runtimeRoots()) {
    let entries = [];
    try { entries = fs.readdirSync(root); } catch { continue; }
    for (const entry of entries) {
      const direct = path.join(root, entry);
      if (entry === want && fs.existsSync(direct)) return direct;
      const nested = path.join(root, entry, want);
      if (fs.existsSync(nested)) return nested;
    }
  }
  return null;
};

const ensureRuntime = (version) => {
  const found = findRuntimeZip(version);
  if (found) { log('运行时缓存：' + found); return found; }
  const cacheRoot = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'electron', 'Cache', 'infinity');
  fs.mkdirSync(cacheRoot, { recursive: true });
  const dest = path.join(cacheRoot, 'electron-v' + version + '-win32-' + arch + '.zip');
  const target = 'https://registry.npmmirror.com/-/binary/electron/v' + version + '/electron-v' + version + '-win32-' + arch + '.zip';
  log('下载运行时 ' + arch + '：' + target);
  execFileSync('curl', ['-sSL', '--fail', '-o', dest, target], { stdio: ['ignore', 'pipe', 'inherit'] });
  const size = fs.statSync(dest).size;
  if (size < 50 * 1024 * 1024) throw new Error('运行时文件异常：' + size + ' B');
  log('  ' + size + ' B');
  return dest;
};

/* Windows 自带 tar 会把 C:\... 当成远程主机（冒号），所以路径一律转成正斜杠。 */
const winPath = (value) => value.split('\\').join('/');

/* Git Bash 自带的是 GNU tar，读不了 zip；用 PowerShell 的 Expand-Archive 解压 zip，tar 只留给 tar.gz。 */
const unzip = (zipPath, dest) => {
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  if (/\.zip$/i.test(zipPath)) {
    const script = `Expand-Archive -LiteralPath '${winPath(zipPath)}' -DestinationPath '${winPath(dest)}' -Force`;
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
    return;
  }
  execFileSync('tar', ['-xzf', winPath(zipPath), '-C', winPath(dest)], { stdio: 'inherit' });
};

/* npm 安装过的 electron 已经把运行时解压好了，直接复制比再解一次 zip 快得多。 */
const electronDist = () => {
  const dist = path.join(HERE, '..', 'shell', 'node_modules', 'electron', 'dist');
  return fs.existsSync(path.join(dist, 'electron.exe')) ? dist : null;
};

const writeApp = (root) => {
  const appDir = path.join(root, 'resources', 'app');
  fs.mkdirSync(appDir, { recursive: true });
  for (const name of ['main.js', 'preload.js', 'package.json']) {
    fs.copyFileSync(path.join(HERE, name), path.join(appDir, name));
  }
  fs.cpSync(path.join(HERE, 'renderer'), path.join(appDir, 'renderer'), { recursive: true });
  if (fs.existsSync(path.join(HERE, 'vendor'))) {
    fs.cpSync(path.join(HERE, 'vendor'), path.join(appDir, 'vendor'), { recursive: true });
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    main: 'main.js',
    author: 'Infinity.Inc',
    license: 'MIT',
  }, null, 2), 'utf8');
};

/* GNU tar 会把 D: 当成远程主机，所以压缩交给 PowerShell 的 Compress-Archive。 */
const zipDir = (sourceDir, zipPath) => {
  fs.rmSync(zipPath, { force: true });
  const script = `Compress-Archive -Path '${sourceDir}' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`;
  try {
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['ignore', 'ignore', 'pipe'] });
    return;
  } catch (error) {
    log('Compress-Archive 失败，改用 tar.gz：' + (error.message || error));
  }
  const gz = zipPath.replace(/\.zip$/, '.tar.gz');
  fs.rmSync(gz, { force: true });
  execFileSync('tar', ['--force-local', '-czf', path.basename(gz), path.basename(sourceDir)], { cwd: path.dirname(sourceDir), stdio: 'inherit' });
  log('已生成 ' + gz);
};

const main = () => {
  const version = electronVersion();
  log('打包 ' + PRODUCT + ' · electron ' + version + ' · win32-' + arch);
  fs.mkdirSync(OUT, { recursive: true });
  const stage = path.join(OUT, PRODUCT);
  const dist = electronDist();
  if (dist) {
    log('运行时：' + dist);
    fs.rmSync(stage, { recursive: true, force: true });
    fs.cpSync(dist, stage, { recursive: true });
  } else {
    unzip(ensureRuntime(version), stage);
  }
  const exe = path.join(stage, 'electron.exe');
  if (!fs.existsSync(exe)) throw new Error('运行时里没有 electron.exe');
  fs.renameSync(exe, path.join(stage, PRODUCT + '.exe'));
  writeApp(stage);
  const bytes = (dir) => {
    let total = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      total += entry.isDirectory() ? bytes(full) : fs.statSync(full).size;
    }
    return total;
  };
  const size = bytes(stage);
  log('输出目录：' + stage + '（' + Math.round(size / 1048576) + ' MB）');
  if (wantZip) {
    const target = path.join(OUT, 'InfinityStudio-win32-' + arch + '.zip');
    zipDir(stage, target);
    log('压缩包：' + target + '（' + Math.round(fs.statSync(target).size / 1048576) + ' MB）');
  }
};

main();
