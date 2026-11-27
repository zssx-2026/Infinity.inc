# 依赖与逆向产物：可读源码清单（DEPENDENCIES）

> 目的：仓库里凡是"能运行但读不出意图"的代码形态——minified bundle、打包后的 SEA 可执行文件、二进制依赖——都必须有一个条目回答三件事：**它是什么、可读源码在哪、怎么重新生成**。
> 本文件是这张表的唯一权威；条目改动时同步改这里，不要只改代码。

## 一、已展开为源码（可读、可改、可重新生成）

| 产物 | 展开前 | 可读源码 | 生成工具 | 验证 |
| --- | --- | --- | --- | --- |
| highlight.js | `assets/vendor/highlight/hljs.bundle.js` 1,550,708 B（压缩，单行大块） | `assets/vendor/highlight/src/` 389 文件 / 60,222 行 / 1,561.3 KB（core + 192 语言 + 类型声明）＋ `hljs.readable.js` 1,538,729 B / 59,042 行 | `node work/vendor-expand.mjs` | 阅读器探针 READER-PASS 21/21，`source-highlighted hljsSpans=17`、`code-highlighted hljsSpans=9`，与压缩包基线逐条一致 |
| marked | `assets/vendor/marked/marked.umd.js` 100,510 B（上游构建产物，无源码） | `assets/vendor/marked/src/` 11 个原始 TypeScript / 2,456 行 / 89.4 KB（从 `lib/marked.esm.js.map` 的 `sourcesContent` 还原） | 同上 | 同上（Markdown 预览、`meta=346 B · 19 行 · markdown`） |
| InfinityPackageManager | `InfinityPackageManager/InfinityPackageManager/bundle.js` 331,970 B（esbuild 输出，src/ 与 bin/ 从未入库） | `InfinityPackageManager/InfinityPackageManager/src/` 34 个模块 + `bin/ipm.js` + `src/vendor/fzstd/index.js`，共 37 文件 / 10,029 行 / 325,314 B | `node work/ipm-expand.mjs` | 同一 `IPM_ROOT` 下 `node bin/ipm.js help` 与 `node bundle.js help` **逐字节相同**（50 行）；`set list` 亦相同（12 行）；37 个文件全部 `node --check` 通过 |
| fzstd（zstd 解压） | 打包在 IPM bundle 的 `node_modules/fzstd/lib/index.js` 段内 | `InfinityPackageManager/InfinityPackageManager/src/vendor/fzstd/index.js` 19,288 B | 同上 | 随 IPM 展开一起验证 |

### 为什么是"机械展开"而不是"重写"

两个工具都只做**位置搬运**，不改一个字符的逻辑：

- `work/vendor-expand.mjs` 解 npm tarball，把 `lib/` 原样拷成 `src/`，再按 esbuild 的 `__commonJS` 契约拼出一个**非压缩** bundle。它自带两道自检：`node --check` 语法检查，以及在 node 里 `new Function("window", src)` 真跑一次 `hljs.highlight("const x = 1;")` 断言输出含 `hljs-` span、注册语言 ≥190（实测 `bundle-ok languages=192 valueLen=79`）。
- `work/ipm-expand.mjs` 按 `// src/xxx.js` 标记切段，剥掉 `__commonJS({...})` 外壳，把 bundle 内的本地工厂调用 `require_config()` 改写为 `requireModule("src/config.js")`，其余正文**逐行保留**（仅去掉 4 格缩进）。模块注册表与缓存由 `src/_bundle-runtime.js` 复刻，首次用到才 `require` 定义文件，循环依赖的解析顺序与 bundle 一致。

### 复现与自检

```
node work/vendor-expand.mjs --check     # 只解包与自检，不写文件
node work/vendor-expand.mjs             # 重写 src/ 与 hljs.readable.js
node work/ipm-expand.mjs --check        # 只解析段结构，报告模块数
node work/ipm-expand.mjs                # 重写 src/ 与 bin/
```

实测输出：`VENDOR-EXPAND OK`（`hljs src files=389 lines=60222` / `marked src files=11 lines=2456`）、`IPM-EXPAND OK (36 files)`（`modules=35 entries=1 bundleLines=9679`）。

### 一个必须记住的坑：IPM 的 ROOT 取决于文件深度

`src/config.js` 的 `detectRoot()` 在"以 node 运行"时返回 `path.resolve(__dirname, "..")`。bundle.js 躺在包根，于是它的 ROOT 是**上一级目录**；展开后的 `src/config.js` 深一层，ROOT 才是包根。所以直接跑 `node bundle.js help` 会打出未翻译的 key（`helpTitle`），而 `node bin/ipm.js help` 打出中文标题——**这不是行为差异**。把 `IPM_ROOT` 钉到包根后两者逐字节相同，这也是等价性验证的正确口径。

## 二、保持二进制（不展开，理由写在条目里）

| 产物 | 大小 | 为什么保留为二进制 |
| --- | --- | --- |
| `Chormium/*/libcef.dll`（7 份） | 各 276.31 MB | Chromium Embedded Framework 的运行时。上游源码树 2 GB 级、需 depot_tools 与数小时构建；仓库里放它不会让任何一行变得更可读。要审的 JS 面在 `work/webview2/ui/`，已经全是源码。 |
| `work/chromium-trim/src/cef_binary_…_minimal.tar` | 422.98 MB | 同上，CEF 发行包归档（构建期解包用）。 |
| `InfinityPackageManager/InfinityPackageManager/ipm.exe` | 93.28 MB | Node SEA 单文件可执行：里面是 node 运行时 + 已展开的 `bundle.js`。**源码已在 `src/`**，exe 只是载体。 |
| `InfinityPackageManager/InfinityPackageManager/aria2c.exe` | 5.66 MB | 上游 aria2 命令行下载器，二进制分发。 |
| `work/_pack-electron/*/payload/*.exe` | 各 180 MB | Electron 打包产物（含 Chromium），由 `shell/build.mjs` 从源码生成。 |
| `cpp/release/…`、`work/_qa-pre7/*.exe` | 数十 MB | 安装包/历史验收包，是构建产物，不是源码。 |
| `InfinityPackageManager/InfinityPackageManager/ipm.blob` | 320,905 B | 打包期中间数据（与 bundle 同量级），不参与运行；保留只为可追溯。 |

判断口径：**只展开"我们或第三方以代码形式发布、但被压掉可读性"的东西**；运行时（CEF / node / aria2）与安装包不进仓库源码树。

## 三、这条规矩以后怎么守

1. 新增第三方 JS 依赖时，先放 tarball 进 `work/`，跑一遍展开工具，再引用生成的可读 bundle；**不允许直接提交压缩产物**。
2. `shell/verify-contract.mjs` 第 47、48 节把"可读文件在位、压缩产物不再被引用、工具与自检存在"写成断言，删文件或改回压缩引用会直接红。
3. 二进制条目必须在上表登记，写清"为什么不展开"。没有条目的新二进制视为未审。
