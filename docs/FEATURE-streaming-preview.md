# Streaming preview

*A preview that draws the first screen of a huge file in milliseconds, and keeps reading as you scroll.*

Status: **implemented in the source trees of both product lines — INC (C++) and IFM (JS/SEA) — and
covered by tests** (audited 2026-10-11). The numbers quoted here are the ones the audit tool
produces, not estimates: run `node work/preview-integration-audit.mjs` to check them again.

## What it fixes

The files inside an installer or a resource repository are routinely large — install media, logs,
archives, binaries. A classic preview reads the whole file into memory before it renders anything,
which is slow and expensive; a streaming preview reads only "the first few bytes the first screen
needs", draws that, and keeps reading incrementally while the reader scrolls. The content is
visible within milliseconds, and memory stays flat no matter how large the file is.

## The interface

Both product lines expose the same HTTP endpoint:

    GET /api/preview?path=<relative path>&bytes=<upper bound>&offset=<offset>

- **Returns** a content slice (text / hex / image by type) plus the total length and whether the
  response was truncated;
- **Upper bound** is a hard per-request byte cap, so one enormous file cannot slow the service
  for everyone;
- **Cancellation-safe** — a client aborting the connection does not disturb later requests made
  by the service.

## Where it lives

| Product | Authoritative source | Notes |
|---|---|---|
| Infinity Cloud (INC) | `cpp/apps/inc/preview.hpp` (29,658 B, `b5004e1e93dc…`) | C++ backend; `main.cpp` registers the routes (5 places), `ui.hpp` calls them (6 places) |
| Infinity File Manager (IFM) | `Infinity File Manager/sourcecode/src/core/preview.js` (12,588 B, `4ffc402dd471…`) | JS core module; wired in by `src/gui/server.js` |

`preview.hpp` also exists as a build copy under `Infinity Cloud/preview/` and its `generated/`
subdirectory; the audit tool compares all three so the copies cannot drift from the authoritative
one.

## How to verify it

    # INC: 13 content / interface / boundary checks, including an 8-second stress pass
    powershell -NoProfile -File "Infinity Cloud\preview\tests\run-tests.ps1" -With8s

    # IFM: real HTTP behaviour — median first-screen latency for 256 KiB, zip directory
    # listing, 5,400-entry list, 60 aborts with the service surviving
    node "Infinity File Manager\bench\preview-http-check.mjs"

    # The fact audit for both lines, plus the single-source guard on the header
    node work/preview-integration-audit.mjs

## Known boundaries

- The site and the release notes did not describe this feature on their own; this document is the
  description, and the site hub links it. Everything else about it is in the code.
- The Electron/JS-SEA `Infinity Cloud/sourcecode` tree contains no preview implementation, and
  that is by design: the INC window UI is served by the C++ backend, so the preview belongs to the
  C++ line.

---

## 中文

*一个能在几毫秒内绘制出超大文件首屏、并随你滚动持续读取的预览。*

状态：**已在 INC（C++）与 IFM（JS/SEA）两条产品线的源码树中实现，并被测试覆盖**（审计于 2026-10-11）。这里引用的数字是审计工具产出的结果，不是估计值：运行 `node work/preview-integration-audit.mjs` 即可重新核对。

### 它修复的问题

安装包或资源仓库里的文件通常都很大——安装介质、日志、归档、二进制。经典预览会先把整个文件读进内存再渲染任何内容，既慢又费资源；流式预览只读取「首屏所需的前若干字节」，把它们画出来，然后在读者滚动时持续增量读取。内容在几毫秒内即可见，而且无论文件多大，内存占用都保持平稳。

### 接口

两条产品线暴露同一个 HTTP 端点：

    GET /api/preview?path=<relative path>&bytes=<upper bound>&offset=<offset>

- **返回**一段内容切片（按类型为文本 / 十六进制 / 图片），外加总长度以及响应是否被截断；
- **上限**是每次请求的硬性字节上限，这样一个超大文件就不会拖慢所有人的服务；
- **可安全取消**——客户端中止连接不会干扰该服务后续处理的请求。

### 它在哪里

| 产品 | 权威源码 | 说明 |
|---|---|---|
| Infinity Cloud (INC) | `cpp/apps/inc/preview.hpp`（29,658 B，`b5004e1e93dc…`） | C++ 后端；`main.cpp` 注册路由（5 处），`ui.hpp` 调用它们（6 处） |
| Infinity File Manager (IFM) | `Infinity File Manager/sourcecode/src/core/preview.js`（12,588 B，`4ffc402dd471…`） | JS 核心模块；由 `src/gui/server.js` 接线 |

`preview.hpp` 在 `Infinity Cloud/preview/` 及其 `generated/` 子目录下同样存在一份构建副本；审计工具会比对这三处，使副本无法偏离权威文件。

### 如何验证

    # INC：13 项内容/接口/边界检查，包括一次 8 秒压测
    powershell -NoProfile -File "Infinity Cloud\preview\tests\run-tests.ps1" -With8s

    # IFM：真实 HTTP 行为——256 KiB 首屏延迟中位数、zip 目录
    # 列表、5,400 条目列表、60 次中止后服务存活
    node "Infinity File Manager\bench\preview-http-check.mjs"

    # 两条产品线的事实审计，外加头文件的单源守卫
    node work/preview-integration-audit.mjs

### 已知边界

- 站点和发布说明此前并未自行描述这一特性；本文就是该描述，站点文档中心链接了它。关于它的其他一切都在代码里。
- Electron/JS-SEA 的 `Infinity Cloud/sourcecode` 树不包含预览实现，这是有意为之：INC 窗口 UI 由 C++ 后端提供服务，所以预览属于 C++ 产品线。

