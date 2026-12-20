/* _ew-status.cjs - report real work state to the EasyWork workspace.
 *
 * The protocol (D:/dev/aiew/EasyWork/AGENTS.md) forbids hard-coding the port:
 * the service walks up from 63107 when the port is taken, so ask discover.js
 * which address is live right now. The token is read from .env and never
 * printed; the report is read back so a silent 200 cannot be mistaken for a
 * stored update.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const EW = 'D:/dev/aiew/EasyWork';
const ID = '10e9111e0707eff5';

function base() {
  const out = execFileSync(process.execPath, [path.join(EW, 'discover.js')], { cwd: EW, encoding: 'utf8' }).trim();
  const m = /http:\/\/[0-9.]+:[0-9]+/.exec(out);
  if (!m) { throw new Error('EasyWork service not running: ' + out); }
  return m[0];
}

const token = fs.readFileSync(path.join(EW, '.env'), 'utf8').match(/AIEW_TOKEN_ws_10e9111e0707eff5=(\S+)/)[1];

const body = {
  id: ID,
  source: 'ai',
  status: 'working',
  progress: 89,
  task: '依赖与逆向产物展开为代码',
  summary: [
    '用户要求「展开所有需要逆向和依赖库作为代码」，这轮把仓库里仅剩的两处"能运行但读不出意图"的代码恢复成源码。',
    '① 新工具 work/vendor-expand.mjs：解 work/_hljs.tgz 与 work/_marked.tgz，hljs 恢复成 assets/vendor/highlight/src/（389 文件 / 60,222 行），marked 从 sourcemap 的 sourcesContent 还原出 11 个原始 TypeScript（2,456 行），并生成非压缩的 hljs.readable.js（1,538,729 B / 59,042 行）取代原来 1,550,708 B 的压缩包。生成后自带两道自检：node --check，以及在 node 里真跑 hljs.highlight("const x = 1;") 断言含 hljs- span、注册语言 192 个。',
    '② 真窗口等价性：阅读器探针 READER-PASS 21/21，hljsSpans=17（源码视图）与 9（代码视图）、meta=346 B · 19 行 · markdown，与压缩包时代的基线逐条一致。',
    '③ 新工具 work/ipm-expand.mjs：InfinityPackageManager 的 src/ 与 bin/ 从未入库，只有 331,970 B 的 esbuild bundle。按 // src/xxx.js 标记切段、剥掉 __commonJS 外壳、把本地工厂调用改写成 requireModule("src/x.js")，正文逐行保留，恢复出 37 个文件 / 10,029 行（含 bin/ipm.js 与内置的 fzstd 解码器），全部 node --check 通过。',
    '④ 等价性逐字节证明：同一 IPM_ROOT 下 node bin/ipm.js help 与 node bundle.js help 完全相同（50 行），set list 相同（12 行）。顺带记下一个坑：bundle 直接以 node 运行时 ROOT 会多上一层（detectRoot 的 __dirname/..），所以必须以 IPM_ROOT 钉住包根才可比。',
    '⑤ docs/DEPENDENCIES.md 登记了四项已展开产物与七类保持二进制的东西（CEF 的 7 份 libcef.dll 各 276 MB、423 MB 的 CEF 归档、ipm.exe 这个 Node SEA 载体、aria2c.exe、Electron payload、安装包、ipm.blob）及各自理由与复现命令。契约新增第 47、48 节 30 条 → SELFTEST PASS pass=493 fail=0；审计全绿（I18N / HARDCODED / UISTALE 418=418 drift=0 / PS1-BOM bad=0 / buttons unwired=none）。',
    '接下来：第十八次重打包（含可读 bundle、集锦改名、历史删单条）→ 重发 → 部署 → 安装态 QA。'
  ].join(''),
  goals: [
    { title: '依赖与逆向产物展开为代码', target: 100, current: 100, unit: '%' },
    { title: 'v1.0pre8 第十八次重打包', target: 100, current: 0, unit: '%' }
  ],
  self_audit: {
    on_track: true,
    confidence: 92,
    reflection: '展开是机械搬运而不是重写：两个工具都从上游 tarball / bundle 段结构生成，等价性用逐字节输出对比与真窗口探针两侧证明。',
    correction: '第一次跑 IPM 展开时把入口段的第一行（var path = require("path")）当外壳切掉了，导致 path is not defined；按段结构修正后逐字节相同。'
  },
  actions: [
    '写 work/vendor-expand.mjs 并跑通 VENDOR-EXPAND OK',
    'reader.js 改指 hljs.readable.js，删除压缩包',
    'work/probe-reader.ps1 → READER-PASS 21/21',
    '写 work/ipm-expand.mjs 并恢复 IPM 37 个源码文件',
    '对比 bin/ipm.js help 与 bundle.js help → 逐字节相同',
    '写 docs/DEPENDENCIES.md 依赖清单',
    '契约新增 47/48 节 → pass=493 fail=0',
    '审计全绿，更新 TASKS.md 与 DOWNLOADS-v1.0pre8.md 四·C-27'
  ],
  fields: {
    currentFile: 'work/ipm-expand.mjs',
    language: 'JavaScript',
    repoFiles: 9512,
    repoLines: 1312730,
    contractPass: 493,
    contractFail: 0,
    hljsSrcFiles: 389,
    hljsSrcLines: 60222,
    hljsReadableBytes: 1538729,
    markedSrcFiles: 11,
    markedSrcLines: 2456,
    ipmExpandedFiles: 37,
    ipmExpandedLines: 10029,
    ipmBundleBytes: 331970,
    probeReader: '21/21'
  }
};

(async () => {
  const url = base();
  const res = await fetch(url + '/input', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body)
  });
  console.log('PORT', url, 'POST', res.status, (await res.text()).slice(0, 80));
  const back = await fetch(url + '/api/workspaces/' + ID, { headers: { Authorization: 'Bearer ' + token } });
  const j = await back.json();
  const w = j.workspace || j;
  console.log('READBACK', JSON.stringify({ status: w.status, progress: w.progress, task: w.task }));
})();
