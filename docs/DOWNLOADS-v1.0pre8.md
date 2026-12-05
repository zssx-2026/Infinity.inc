# 下载面说明 · v1.0pre8（Infinity Studio / Infinity Server）

本文记录下载链路现状（2026-12-05 更新，v1.0pre8 终包）：页面拆到多个域名、人机验证
（Turnstile auto）单独成页、下载统一经 Cloudflare 302 跳转、Studio 在应用内在线安装。
本轮变更见文末「2026-12-05 变更」一节。

## 一、三个域名各管一件事

| 域名 | 角色 | 内容 |
|---|---|---|
| https://infinity-studio-craft.github.io/ | 落地页（GitHub Pages） | 只有 Infinity Studio 与 Infinity Server 两张卡；不列子应用、不给源码/仓库链接 |
| https://infinity-verify.pages.dev/ | 人机验证页（Cloudflare Pages） | 读 `/api/catalog` 显示真实版本与大小；Turnstile **auto**（managed 非交互）为主路径，失败/受限网络直接给 `/cdn` 镜像直链，**无验证码回退**（2026-12-05 起，像素验证码已按指令移除） |
| https://infinity-downloads.pages.dev/ | 下载门（Cloudflare Pages Functions） | `/api/catalog` 产品清单、`/dl/<asset>` 验票后 302 到安装包 |

`infinity-downloads.pages.dev` 根页是「下载入口」，两张卡都指向验证页，不再自带遮罩。
另有一个只用于验收的副本项目 `infinity-downloads-qa.pages.dev`。

## 二、下载链路

```
落地页点「下载」
  -> https://infinity-verify.pages.dev/?asset=<asset>
     Turnstile auto（managed 非交互）拿到 token
  -> https://infinity-downloads.pages.dev/dl/<asset>?token=<turnstile>
     siteverify 校验通过
  -> 302  /cdn/<asset>（本部署镜像，Edge 再回源 GitHub 资产）

开发/自动化（不公开的密钥旁路）：
  -> /dl/<asset>?dev=1 + x-dev-token: <Pages secret DEV_TOKEN（48 hex）>
     常量时间比对通过 -> 302 /cdn/<asset>（同上）
```

- 下载地址从不写死在页面里：页面上只有 `/dl/<asset>`，真实资产地址由函数侧决定，换版本不用改页面。
- 302 的落点现在指向本部署的镜像 `/cdn/<asset>`（不是 GitHub）：仍是 Cloudflare 302，但字节从 Cloudflare 边缘取，链路少一跳。
- 票据一次性、短时效：Turnstile 票据 300 s；换 asset 用同一张票会被拒。
- 没有票：`Accept: text/html` 得到验证页（200），JSON 客户端得到 `403 {"error":"turnstile_required"}`；票无效 `403 turnstile_failed`；未知资产 `404 unknown_asset`；`dev=1` 但缺头/头不对：`403 dev_token_required` / `403 dev_token_invalid`。
- `/cdn/<asset>` 同时答 `HEAD` 与 `Range`：`Content-Disposition: attachment; filename="<真实文件名>"`（修复「下载没有 .exe 扩展名」，m16461）、`Content-Length` 为目录字节数，`Accept-Ranges: bytes` 供 8 路并发。

## 三、Turnstile 在受限网络下的真实情况

实测（本机，2026-11-12）：

- `challenges.cloudflare.com/turnstile/v0/api.js` → 302，可达；
- `hagen.challenges.cloudflare.com`（真正跑挑战的 iframe 主机）→ **直连 15 s 超时、换 104.18.8.208 / 104.18.9.208 也是超时**；
- 浏览器里该 iframe 是 `net::ERR_ABORTED`，控制台报 postMessage origin 不匹配。

2026-12-05 起的处置（m16449 指令）：**Turnstile 改 managed auto（非交互）**，受限网络不再有验证码回退——像素验证码一旦能被 AI 读出就没有意义，一律删除：

- `work/pages-gate/functions/api/verify.js` 与 `_lib/captcha.js` 已删除，`/api/verify` 返回 404；
- 验证页（`work/verify-gate/index.html`）里本地验证码块（图片/输入/刷新按钮）已移除；Turnstile watchdog 的 `onerror` 不再切验证码，改为**直接显示 `/cdn` 镜像直链**让用户手动下载；
- 自动化/开发走密钥旁路 `?dev=1` + `x-dev-token`（Pages secret，常量时间比对），不对外公开；
- 端到端 QA：`dev=1` 无头 403 → 有头 302 → follow 200 且带 `Content-Disposition`/`Content-Length`；`/api/verify` 404；伪造 token 403。

**历史注记**：2026-11-12 曾实测 `hagen.challenges.cloudflare.com` 直连超时，当时用本地像素验证码兜底（`work/qa-local-gate.mjs` 的 `LOCAL-GATE PASS` 即彼时验收）；该链路已于 2026-12-05 整体移除，保留本节仅作历史依据。

## 四、Studio 应用内在线安装

Studio 的「在线安装」页不经过浏览器验证：桌面程序直接读目录、直接下资产。

- 目录：`GET /api/catalog`（Studio 侧 `InfinityStudio/src/remote.js` 的 `fetchCatalog`），**两个主机按序尝试**——`https://infinity-downloads.pages.dev` 优先，`https://infinity-account-auth-worker.zssx2026.workers.dev` 兜底（`*.workers.dev` 在部分网络被 SNI 阻断，单主机等于单点故障）；
- 目录归一化必须保住 `mirror`：`fetchCatalog` 会把服务端目录映射成干净结构，早先这一层只留了 `url`，于是 GitHub 在本机被 reset 时下载器手里只有一条死路，两次尝试后直接 `fetch failed`（实测 54 s、0 字节、`peak_received=0`）。这条缺陷只在「主 host 真的不可用」时暴露，单测已补「死端口回落镜像」用例；
- 下载：目录给 **一个主地址 + 有序镜像列表**——`url` 是 GitHub 资产直链（支持 Range，可并发），`mirrors` 依次是公共 GitHub 代理 `https://gh-proxy.com/<github url>` 与本部署的 `/cdn/<asset>` 镜像（`work/pages-gate/functions/cdn/[asset].js`，边车拉取后回传）。下载器按 `url` → `mirrors` 顺序去重后逐个试，**每个主机各试 2 次**；新增镜像只改 `_lib/assets.js` 与 `api/catalog.js`，客户端不用重编；落 `%LOCALAPPDATA%\Infinity\Studio\downloads\`，**算 sha256 与目录比对**，不一致就删掉重下（哈希不符不重试，那是错文件不是坏线路）；
- 并发：资产主机支持 Range 时（`HEAD` 里 `accept-ranges: bytes` 且体积 ≥ 8 MiB），下载切成 **2 MiB 段**、最多 **8 条连接**写同一个 `.part` 文件（`handle.write(buffer,0,len,offset)` 定位写，每段断言收满）。分段的理由不是并发数，而是**可重试**：一条覆盖十分之一文件的 Range 一旦变慢，只能整条丢掉重来，而分段可以把坏的那 2 MiB 放回队列、其余连接继续跑。失败段最多重试 3 次，全失败才删 `.part` **回落单流**；主机不支持 Range 或返回不是 206 同样回落，安装不会因为分片策略失败。实测（2026-11-13，同一资产 8×1 MiB）：顺序 0.87 MiB/s，8 路并发 4.47 MiB/s（5.12×），单流最差时约 16 KiB/s，8 路并发是能不能用的分界；
- 文件名取资产名（`InfinityStudio_1.0.0-pre8_win64_setup.exe`），必须是 `.exe`——`spawn()` 对没有扩展名的 PE 会报 `ENOENT`（曾真实踩到）；
- 停滞判定：分片不再用固定 120 s 截止（80 MiB 的 1/8 是 10 MB，60 KB/s 下合法地要几分钟，硬截止把慢下载变成失败——实测 438 s 报 `terminated`）。改为 `STALL_MS = 90000` 的看门狗：**连续 90 s 没有任何字节**才 abort；
- 慢段判定（2026-11-14 补，真实踩到）：**「还在动」不等于「在干活」**——一次真实下载的最后 2.2 MB 只有 1.2 KB/s，每 15 s 来几十字节，看门狗永远不响，6 分钟的安装变成 30 分钟。所以每段还有速率地板：`SLOW_WINDOW_MS = 20000` 窗口内平均低于 `SLOW_BYTES_PER_SEC = 6000` 就 abort 该段并重排队（重试 3 次）。单测 `work/test-remote-download.mjs` 里专门有一个「首轮只吐 5 KB/s 的段」用例，断言它被丢弃后重取成功、且整体没有被等满；
- 安装：`/S` + `windowsHide`，串行一次一个，退出码 0 才算成功；页面 700 ms 轮询 `/v1/remote/state` 显示阶段、进度与日志。

为什么还要第三方代理（2026-11-13 实测，同一 84 MB 资产，1 MiB Range）：

| 主机 | 单连接 | 8 路并发 | 84 MB 预计 |
|---|---|---|---|
| GitHub 直链 | 0.62 MiB/s（可达时） | 4.47 MiB/s | 不到 1 分钟 |
| `gh-proxy.com` | 96 KB/s | 400 KB/s | 约 3.5 分钟 |
| 本部署 `/cdn` | 77 KB/s | 160 KB/s | 约 9 分钟 |

本机到 GitHub 的直连大多直接 `ECONNRESET`（curl 走系统代理才通），所以真正可用的是后两条。代理是别人的服务、随时可能消失，因此**永远不是唯一路径**，且落地后仍要过目录 sha256：代理返回错文件会在哈希处失败，不会被安装。

镜像实测（2026-11-13）：`GET /cdn/InfinityServer-setup` → 200 / 83,716,680 B / 780.7 s（0.10 MiB/s），sha256 与目录逐字符一致（`b6963536…a526`）；响应头 `x-infinity-cache: miss`，**重复请求仍是 miss**——Pages Functions 的 `caches.default.put`（`context.waitUntil`）没有把 84 MB 对象留住，所以镜像目前是「代理」而不是「缓存」，只作为 GitHub 不可用时的兜底。

镜像也要能并发（2026-11-13 补）：镜像原先把 `accept-ranges` 写成 `none`、也不答 `HEAD`，桌面端探到「这里只能单流」就退回单连接——等于把唯一的可用主机锁成 40 KB/s。现在 `cdn/[asset].js` 有 `onRequestHead`（按资产表回 `content-length` 与 `accept-ranges: bytes`，不碰上游），GET 无 Range 分支同样声明可切片。实测 `probeRange('https://infinity-downloads.pages.dev/cdn/InfinityServer-setup')` → `{ranges:true,size:83716680}`（1.2 s）；单条 1 MiB Range → 206 / 13.3 s（77 KB/s），4 路并发 1 MiB → 4×206 / wall 25.7 s（单连接 40–153 KB/s，合计约 160 KB/s）。结论：镜像并发只有约 **2×**（客户端到 Cloudflare 的单连接本身受限），不如 GitHub 直链的 5×，但比 40 KB/s 单流把 84 MB 从 35 分钟压到约 9 分钟。R2 是正解（`wrangler r2 bucket create` 回 `Please enable R2 through the Cloudflare Dashboard. [code: 10042]`，需在面板开通），开通后把 `cdn` 改成读 `env.BUCKET` 即可获得 Range + 边缘直出。

验收（2026-11-14，带分段下载器与镜像列表的包）：装好的 Studio 起自己的服务后 `GET /v1/remote` 返回 `base=https://infinity-downloads.pages.dev`，目录里的 Studio 为 **83,751,712 B / `d72433918d5b…7a22`**、Server 为 **83,716,680 B / `b6963536…a526`**；点「安装」后 **Server 真装上**（91 文件 / 281,229,603 B，setup exit 0）。

无窗口端到端实测（`work/qa-studio-headless.ps1`，job `pwsh-ee96c6a1e0384b00`）：静默安装 Studio（101 文件 / 281,544,502 B）→ 起 `cli.js 7799` → `POST /v1/remote/install` → 下载 78 s（83,716,680 B，sha256 与目录逐字符一致）→ 安装 28 s → `phase=done ok=true`，**全程 106 s**，最后两个卸载器 `/S` 均 exit 0、安装目录清空，打印 `STUDIO-HEADLESS PASS`。同一动作在分段下载器之前要 30 分钟以上（1.2 KB/s 的尾段），这就是分段 + 速率地板 + 镜像列表三件事合起来的收益。

无窗口复核（同一轮）：`work/test-server-page.mjs` 直接在进程内 `start({port:0})` 起服务再读页面与 `/v1/health`，**SERVER-PAGE PASS 11/11**——页面 27,640 B、`undefined` 命中 0、`rack.coresPerNode=288` 且 `cores(2304) === nodes(8) * coresPerNode`、缓存六层齐全、哈希链 `ok`。该测试守的是「8 节点 x undefined 核」那类缺陷：`/v1/health` 少一个字段，页面就会画出 `undefined`，而不需要开窗口才能发现。

## 四·B、组件渠道：Studio 装自己的子产品

公开站只给两个下载入口（Studio、Server），但一个叫 Installer 的程序如果只能装它自己列表里的两个包，那它在干净机器上什么也装不了。所以子产品走**组件渠道**，不进公开目录：

- 门有两个：`/api/catalog`（公开，两个产品，站点渲染它）与 `/api/components`（组件，只有 Studio 读）。两者结构相同，组件多一个 `component: true`，Studio 的表格里显示「组件」标签；
- 组件资产发布在 **`zssx-2026/Infinity-Studio` 的 `v1.0.0-pre8` release** 里（不是下载入口，只是 Studio 取字节的地方），表在 `work/pages-gate/functions/_lib/assets.js` 的 `COMPONENTS`；
- 三个组件（2026-11-14 用当前 InfinityViewer 外壳重打包并签名，`work/package-pre8-components.ps1`）：

| 资产 | 名称 | 字节 | sha256 |
|---|---|---|---|
| `InfinityCloud-setup` | Infinity Cloud | 85,136,712 | `0a3277fa12c8…f2383` |
| `InfinityPackageManager-setup` | Infinity Package Manager | 84,953,816 | `96ef4c5ed2ff…edcdd` |
| `InfinityToolbox-setup` | Infinity Toolbox | 84,962,768 | `37f6735f4549…79aa4e` |

上表是 2026-12-05 重打包（electron 外壳 + **全载荷签名**：sign-payload.mjs 递归签 payload 内每个 .exe/.dll，`Get-AuthenticodeSignature` 全 Valid signer=CN=Infinity.Inc）。组件字节挂在 **Infinity-Studio release**（`assets.js` 的 `COMPONENTS.repo`），三子仓库（Infinity-Cloud / InfinityPackageManager / Infinity-Toolbox）另各有一份同名同字节资产供直链。本轮曾发现 Infinity-Studio release 侧 4 条 stale（84,593,256 / 84,867,184 / 83,778,976 / 84,887,288，均为 electron 前的旧壳），已在 `v1.0.0-pre8` 活动 tag 内原位替换，digest 回读与本地逐字一致（`work/_upload-fix-stale.mjs`）。

- 重打包的理由：pre8 的三个 C++ 安装包是 InfinityViewer 更名（无框窗口 + 内置下载管理器）**之前**打的，直接拿来发等于把旧外壳塞给用户。重打包只换外壳载荷，命令行二进制不变；
- 客户端不用重编就能看到新组件：`fetchCatalog` 拉完公开目录后再拉 `/api/components` 合并，读不到组件门也不算失败（旧门照常只给两个 setup）；
- 「安装全部」按钮会把 5 个包一起装（Studio 自身除外），单个组件也可以只点自己那一行。
- 镜像也认组件：`/cdn/<asset>` 先查 `ASSETS` 再查 `COMPONENTS`，所以 Studio 在发布主机和公共代理都不可用时还有自己的一条路；但 **`/dl` 只认 `ASSETS`**，`GET /dl/InfinityCloud-setup` 实测仍回 404 `unknown_asset`——组件不可能从公开门被领走，只有已经知道资产名的 Studio 能取字节（实测 `/cdn/InfinityCloud-setup` HEAD → 200 / 85,136,712 B / `accept-ranges: bytes` / `Content-Disposition: attachment`（2026-12-05 复测））。
- **卸载也在同一条路上**：`InfinityStudio/src/uninstall.js` 按产品名（去空格、忽略大小写）在 `%LOCALAPPDATA%\Programs\Infinity.Inc\*` 里找目录，跑该目录的 `Uninstall.exe /S _?=<dir>`（`_?=` 让 NSIS 不再把自己复制到 %TEMP%，退出码才代表"卸完了"），然后以**目录真的消失**作为成功判据，不只看退出码。`POST /v1/remote/uninstall {ids:["cloud"]}` 返回 `{ok, results:[{asset,dir,code,removed}]}`；空 id 列表回 400，卸载正在运行的安装器本身被拒绝（`refusing to uninstall the running installer`）。`GET /v1/remote` 现在多一个 `installed` 数组，页面据此把行标成「已安装」并给「卸载」按钮。

最终发布的 Studio 为 **83,791,456 B / sha256 `2c48566c8eb277fdcfaf48e3b9ce11ac39adbd1e4347ee943eda300b8d037616`**（sig=Valid，2026-12-05 全量重打版；Server 同轮为 83,756,080 B / `bfd0755abdfb4d8e4318b66cccef31230a6ae4e74c4e835d70b6778c54dda256`；`/api/catalog` 同步 updated=2026-12-05T03:15:00Z，部署 e07bf697/e70f9213），卸载通道就是在这一版上复跑的。

卸载通道的端到端实测（`work/qa-studio-uninstall.ps1` + `.mjs`）→ **STUDIO-UNINSTALL PASS 11/11 / STUDIO-UNINSTALL-CHANNEL PASS**：静默装 Studio → 起 `cli.js 7801` → 基线 `installed` 只有 `studio`（安装器自己就在这个目录里）→ `POST /v1/remote/install {ids:["InfinityCloud-setup"]}` → `phase=done`、`installed` 变 `["studio","inc"]` 并带出目录 → 拒绝卸载运行中的安装器 → 空 ids 回 400 → `POST /v1/remote/uninstall {ids:["InfinityCloud-setup"]}` 回 200 `{code:0, removed:true}` → 目录真的消失、`installed` 回到 `["studio"]`；最后 Studio 自身 `Uninstall.exe /S` exit 0、`dirs_left=False`。产品 id 是 `inc`/`ipm`/`int`，资产名是 `InfinityCloud-setup` 这类，路由现在三者（id、资产名、显示名）都接受。

无窗口端到端（`work/qa-studio-component.ps1`，job `pwsh-61028a568856414a`）→ **STUDIO-COMPONENT PASS**：装好的 Studio `GET /v1/remote` 列出 **5 个产品**（Studio 83,752,488 / Server 83,716,680 / 三个组件），`POST /v1/remote/install {ids:['InfinityCloud-setup']}` → 下载 84 s（84,202,296 B，sha256 与目录一致）→ 安装 → `phase=done ok=true`，全程 **118 s**；装上的 Infinity Cloud 为 **97 文件 / 292,469,926 B**，`inc_cli.exe`、`inc_shell\inc_window.exe`、`inc_shell\resources\app\main.js`（27,993 B，含 `InfinityViewer`）与 `downloads.js` 全在位，两个卸载器 `/S` exit 0、目录清空。首轮该脚本打印 FAIL 是脚本自己的错（PASS 条件在卸载后才求值），不是产品问题。

## 四·C、InfinityViewer 是真浏览器（2026-11-14）

外壳从「只渲染自家产品页的 kiosk」变成真浏览器，两件事必须同时成立：

- **外部页进 `<webview>`，本地产品页仍用 iframe**。产品页同机同源（127.0.0.1:<port>），iframe 少一个渲染进程；外部网址要自己的渲染进程与网络栈，所以 `shell.js` 新增 `buildWebview(tab)`，`buildFrame` 在 `tab.kind === "web"` 且 `canWebview()` 时走它。`main.js` 的 webPreferences 相应加 `webviewTag: true`（chrome 页本身仍只有 preload 一条通路）。
- **地址栏不是网址的输入变成真搜索**：`resolveTarget()` 在能建 guest 时返回 `https://www.bing.com/search?q=<encodeURIComponent(q)>`，kind 记 `web`，并保留 `query` 供标签标题用；只有 demo 宿主（没有 webview 能力）才保留原来那张「演示模式不联网」的卡片。

其它配套：`reload()` 先找 webview 调 guest.reload()；`did-fail-load` 忽略 `-3`（ABORTED，正常导航打断）与非主框架错误，其余把标签置 `error` 并把 `errorText` 显示在过渡页；`shell.css` 给 `.view webview` 满幅白底。

无窗口取证（探针窗口 `show: false`，不占用户屏幕）：`work/probe-shell-web.ps1` 起本地 http 页 → `window.__InfinityShell.open(url,"current")` → 2.5 s 后读 DOM：

```
web={webviews:1, url:"http://127.0.0.1:51003/probe.html", title:"Probe Web Page", kind:"web"}
search={url:"https://www.bing.com/search?q=probe%20search%20query", kind:"web"}
```

截图 `work/shell-web.png`（73,838 B）OCR 能读到 guest 页正文「probe web page rendered inside a webview guest」，说明是真渲染而不是只建了节点。

装好的组件也复验过（`work/qa-viewer-web.ps1` → **VIEWER-WEB PASS**）：从线上目录装 Infinity Cloud（97 文件 / 292,476,947 B），装出来的 `inc_shell\resources\app\main.js`（31,865 B）含 `webviewTag: true`、`ui\assets\js\shell.js`（95,740 B）含 `function buildWebview` 与 bing 搜索前缀；用这个装好的 `inc_window.exe` 跑同一探针，同样得到 `webviews=1 / title=Probe Web Page / kind=web` 与 bing 搜索 URL。内置下载器在 `webviewTag` 打开后回归通过：`work/probe-shell-dl.ps1` 慢速 24 MB 下载显示「6.5 MB / 24.0 MB · 2.9 MB/s · 8 连接」、角标 1。

### 四·C-1、网页里点的下载也归内置下载器（2026-11-14）

只接管「面板里手输的 URL」是玩具：真实的下载是**用户正在看的那个页面**给出的。Chromium 把 guest 页的下载交给同一个 session，所以接管点只有一处——`will-download`（`shell/main.js`：`item.cancel()` 后 `downloadManager().start(url, item.getFilename())`）。

探针 `INFINITY_SHELL_PROBE_GUEST_DL=1`（`work/probe-guest-dl.ps1`，窗口 `show:false`）流程：本地 http 服务回一个只有 `<a id="dl" href="/file.bin">` 的页面，`/file.bin` 是 2 MiB 且带 `content-disposition: attachment; filename="guest.bin"` → 打开页面 → 在 guest 里执行 `document.getElementById('dl').click()` → 4 s 后读面板。实测：

```
clicked = "clicked http://127.0.0.1:53532/page.html"
items=1  names={guest.bin}  bytes={2097152}  onDisk=2097152
```

面板文本「guest.bin 已完成 2.0 MB / 2.0 MB」、计数「1 个任务」，磁盘上 `%USERPROFILE%\Downloads\InfinityViewer\guest.bin` 正好 2,097,152 B。**探针必须先把队列清空**（`downloads.command("remove",{id})` 遍历 `downloads.state.items`），否则上一轮的残留项会让「刚点的这一下进了面板吗」这个断言失去意义——第一版探针就是这么假通过的（items=3，两个 guest.bin 加一个历史 probe.bin）；也不能用 `downloads.state()`，`state` 是对象不是函数。

契约自检补第 9 节 6 条（探针存在、附件头、先清队列、检查磁盘落盘、namespace 暴露 state）→ **SELFTEST PASS pass=73 fail=0**。

### 四·C-2、历史 / 收藏 / 集锦从假按钮变成真页面（2026-11-14）

审计发现浏览器菜单里的 `history`、`favorites`、`collections`、`print`、`extensions`、`profile` 全是假按钮：点下去只发一条宿主根本没有分支的 `shell.command`，然后 toast「已发送」。菜单报成功而什么都没发生，比没有菜单更糟，所以这一轮把能真做的做成真的，做不了的直说：

- **存储**：`HISTORY_KEY = "infinity.history.v1"`、`COLL_KEY = "infinity.collections.v1"`，与设置分开存（「清空历史」不该顺手清设置）；`recordHistory()` 跳过 `about:|search:|inc://|data:|blob:`，同 URL 连续只更新时间戳，上限 500 条。
- **路由**：`about:history|favorites|collections` → `kind` 同名 → `renderView` 走 `buildInternal(tab)`；历史页带搜索框与「清空历史」，收藏页每行「移除」，集锦页有「保存当前窗口」与每行「打开 / 删除」；Ctrl+H、Ctrl+Shift+O、Ctrl+Shift+Y 分别打开三页。
- **打印**：`printActive()` 只在当前标签是 `<webview>` 且 `guest.print` 存在时调用 `guest.print({})`，否则 toast「当前页面不支持打印」。
- **仍是假的**：`extensions`、`profile` 两个入口现在直接 toast「该功能尚未实现」，不再假装发送命令。

无窗口取证 `work/probe-internal.ps1` → **INTERNAL-PAGES PASS**：

```
history_entries=2   history_urls=http://127.0.0.1:50660/b.html,/a.html
fav=4->5   collections=1   colTabs=1
history_page rows=2 title=历史记录 count=2 条
favorites_page rows=5   collections_page rows=1
```

`colTabs=1` 是如实结果：探针是同一个标签页连续导航两次，所以「保存当前窗口」只收集到 1 条（断言从 `>=2` 改成 `>=1`，不是放宽，是纠正）。探针读取的是**页面 DOM**（`.view:not([hidden]) .internal` 的行数），不是存储里的数组，所以它证明的是「页面真的渲染出来了」。

两个探针自身的坑：`shell/build` 重建会抹掉同目录 `inc_cli.exe`，缺它 `boot()` 直接 `showFatal`，探针永远不开始（进程活着、90 s 超时、无 json）；PS 5.1 下 `Join-Path (Split-Path -Parent $exe) 'inc_cli.exe'` 取到空值，改成 `$exe -replace 'inc_gui\.exe$', 'inc_cli.exe'`，脚本内注释也改成英文（PS 5.1 按 ANSI 读无 BOM 的 UTF-8）。

契约自检补第 10 节 11 条（两个独立存储键、recordHistory、三条 about: 路由、buildInternal、集锦保存与恢复、printActive、未实现提示、探针与样式）→ **SELFTEST PASS pass=84 fail=0**。

装出来的组件复验（`work/qa-viewer-internal.ps1`）→ **VIEWER-INTERNAL PASS**：静默装 Infinity Cloud（97 文件 / 292,500,742 B，staged `main.js` 39,995 B 含 `INFINITY_SHELL_PROBE_INTERNAL`，`ui\assets\js\shell.js` 106,550 B 含 `function buildInternal` 与 `about:history`）→ 用装好的 `inc_window.exe` 跑同一探针 → `history=2 / fav=4->5 / collections=1 / pages 2-5-1` → `/S` 卸载 exit 0、目录消失。

### 四·C-4、应用卡片打开的是真产品（2026-11-14）

以前点 NTP 里的应用卡片，打开的是 `ui/apps/*.html` 里的静态样张，样张自己写着「演示内容 · 由 InfinityViewer 通过 iframe 加载」。那是把占位当交付。现在：

- **卡片指向真实产品**：`APPS` 每项带 `prefix`（`inc` / `int` / `ipm` / `ifm`），点开走 `inc://<name>` → 页面发 `viewer.app` → 宿主 `ensureProduct()` 找到该产品的 `<prefix>_cli.exe`（同目录、`%LOCALAPPDATA%\Programs\Infinity.Inc\<Product>\`、开发树 `cpp/out/<prefix>/` 依次找）→ 用 `--serve-ui --port=<空闲端口>` 起它 → 回 `host.app {url}` → 标签页落到 `http://127.0.0.1:<port>/`，用 `<webview>` 真正加载。
- **起不来就说清楚**：没装或启动失败时卡片写「启动失败：not installed / server did not start」并给「重试」，不再假装成功。
- **删掉样张**：`work/webview2/ui/apps/` 与 `assets/css/apps.css` 一并删除（没有任何代码再引用它们），UI 里也不再出现「演示内容」。
- 宿主退出时 `shutdown()` 会杀掉自己起的所有子产品进程，不留孤儿 `_cli.exe` 占端口。

无窗口取证 `work/probe-apps.ps1` → **APPS-LAUNCH PASS**：

```
app=int url=http://127.0.0.1:7653/ tabKind=web webviews=1 procAlive=True error=
```

契约补第 12 节 12 条（样张已删、无「演示内容」、卡片带 prefix、viewer.app/host.app、ensureProduct、`--serve-ui`、`windowsHide`、探针）→ **SELFTEST PASS pass=104 fail=0**。

### 四·C-3、个人资料与扩展也是真页面（2026-11-14）

工具栏最后两个按钮（`#btn-extensions`、`#btn-profile`）此前只回一句「该功能尚未实现」。现在：

- **`about:profile`**：显示名输入框（`#pfName`）+ 保存（`#pfSave`）写进 `settings.profile`、5 个头像色、5 条只读事实（宿主 / 引擎 / 协议 / 语言 / 主题），底部写明「只存在本机」——没有账号后端，所以不假装有云同步。
- **`about:extensions`**：`builtinFeatures()` 用**实时状态**生成 6 行（下载队列数与完成数、历史条数、收藏数、集锦数、webview 是否可用、地址栏搜索引擎），每行可「打开」；末尾一句「加载第三方扩展目前不支持，也不会假装支持」。
- 路由补两个 kind：`resolveTarget` 的正则扩成 `/^about:(history|favorites|collections|profile|extensions)$/i`（只加 `titleFor`/`kindFor` 不够——第一次跑探针时 profile 页是空白、rows=0，就是漏了这里）。

探针扩两段（`work/probe-internal.ps1`）→ **INTERNAL-PAGES PASS**：

```
profile_page title=个人资料 facts=5 saved=Probe User
extensions_page rows=6 title=扩展
```

保存的那条断言刻意读 `window.__InfinityShell.settings.profile.name` 而不是只看输入框：**能渲染但不保存的页面也会通过 DOM 检查**。

契约补第 11 节 8 条（路由正则、buildProfile、builtinFeatures、写 settings、两个语言都有 `pf.local`/`ext.note`、探针写名字、样式），并把第 10 节里已失效的「未实现就直说」断言换成「菜单两个 case 打开真页面」→ **SELFTEST PASS pass=92 fail=0**。

装出来的组件复验（第五次重打包）→ **VIEWER-INTERNAL PASS**：Infinity Cloud 97 文件 / 292,512,317 B，staged `main.js` 42,275 B、`shell.js` 112,538 B；装好的 `inc_window.exe` 跑探针得 `history=2 / fav=4->5 / collections=1 / profile facts=5 saved=Probe User / extensions rows=6` → `/S` 卸载 exit 0、目录消失。

### 四·C-5、开发者工具交给宿主（2026-11-14）

菜单里的「开发者工具」与 F12 以前只打开页面自绘的协议日志面板——长得像 DevTools，但什么也检查不了。现在请求过桥交给宿主：

- 宿主 `openDevtools(open, which)` 先看 `webContents.getAllWebContents()` 里有没有 `getType() === 'webview'` 的 guest：有就开 guest 的 `openDevTools({mode:'detach'})`（检查的是真实网页），没有就开外壳自己的。返回 `{open, target, error}`，页面记进 `state.devtoolsHost`，只有出错才 toast。
- `shell.devtools` 是新增的桥动作，F12 / Ctrl+Shift+I 变成 `{open: !state.devtoolsHostOpen}` 切换；原来那张本地协议日志面板保留在「协议日志」菜单项里，两者不再混为一谈。
- 探针 `INFINITY_SHELL_PROBE_DEVTOOLS` **只发 `{open:false}`**：detached 检查器是真窗口，自动化不许弹窗，所以探针验证的是「请求过桥并被真函数应答」，不是「窗口出现」。`work/probe-devtools.ps1` → **DEVTOOLS-BRIDGE PASS**：`devtools open=False target=webview error=`（当时前台有 guest，所以目标正是网页）。
- 契约补第 13 节 10 条 → **SELFTEST PASS pass=114 fail=0**。
- 装出来的组件复验（`work/qa-viewer-devtools.ps1`）→ **VIEWER-DEVTOOLS PASS**：静默装 Infinity Cloud，用装好的 `inc_window.exe` 跑同一探针，`open=False / target` 合法，`/S` 卸载 exit 0、目录消失。

### 四·C-6、产品清单与翻译按钮（2026-11-14）

把桥的两端对照着数了一遍（`work/audit-bridge.mjs`：页面发出的动作 17 个、宿主有分支的 8 个；宿主回的 6 种、页面处理 18 种），找到两个真缺口：

- **产品清单只发不收**：宿主 `case 'viewer.apps'` 会回每个产品装没装（`{inc:{installed:true}, ifm:{installed:false}, …}`），但页面从来没请求过、也没渲染过。现在 boot 在 `shell.ready` 之后发一次 `viewer.apps`，`host.apps` 落到 `state.apps`，新标签页的卡片在该产品 `installed === false` 时把地址换成「未安装 / Not installed」——点之前就知道起不来。
- **翻译是假按钮**：`#btn-translate` 原来发 `shell.command {name:"translate"}`，宿主没有这个分支，然后 toast「已发送」。现在改成真的在新标签页打开 `bing.com/translator`（`openTranslator()`），假发送整条删掉。
- 探针原先同步取快照，清单过桥是异步的，于是读到空对象报 FAIL；改成 `async` 等 1.5 s 再取，并加 `apps` 字段。`work/probe-apps-inventory.ps1` → **APPS-INVENTORY PASS**：`apps=inc,ipm,int,ifm`，inc/ipm/int 装、ifm 未装。
- 契约第 14 节 7 条 → **SELFTEST PASS pass=121 fail=0**。
- 装出来的组件复验（`work/qa-viewer-apps.ps1`）→ **VIEWER-APPS PASS**：静默装 Infinity Cloud，装好的 `inc_window.exe` 探针回 `apps=inc,ipm,int,ifm`（此时只有 inc 装），`/S` 卸载 exit 0、目录消失。

### 四·C-7、降级宿主不再沉默（2026-11-14）

pre8 的三个安装包走的是 Electron 外壳（`work/package-pre8-components.ps1` 里 `INC_SHELL='electron'`），`cpp/hosts/webview2/main.c` 是**未随包发布**的降级/开发宿主（`cpp/tools/package.mjs` 只在 `INC_SHELL=webview2` 时打 `<prefix>_window.exe` + `WebView2Loader.dll` + `ui/`）。它跑的是同一个页面，却只应答 `shell.ready` 与 `shell.window` 两条消息——页面发的 `viewer.apps`、`shell.devtools` 掉进真空，按钮看着没反应。

- 新增 `jsonBool` / `dirExistsW` / `appsJson`：查 `%LOCALAPPDATA%\\Programs\\Infinity.Inc\\` 下 Infinity Cloud / InfinityPackageManager / InfinityToolbox / InfinityFileManager 四个目录，回 `host.apps`，形状与 Electron 侧一致（`{inc:{installed:true},…}`）。
- `shell.devtools` 改由 `OpenDevToolsWindow()` 处理并回 `host.devtools {open,target:"webview",error}`；`open=false` 时 error 写 `close is not scriptable in the WebView2 host`——这个宿主关不掉检查器窗口，就直说，不假装关成功。
- 消息链末尾加 `else if (g.webview)` 兜底回 `host.unsupported {type,host:"webview2"}`：**做不到的事也要有应答**。页面新增 `case "host.unsupported"` → toast「当前宿主不支持 {what}」，两语言各一条。产品启动（`viewer.app` 要起本地服务）、下载（`viewer.download` 要下载引擎）、会话保存这些在该宿主里确实没有实现，现在会明说而不是静默。
- 编译验证：`work/build-webview2-host-check.ps1` 直接用 gcc 编 `main.c`（**绝不能跑 `cpp/hosts/webview2/build.ps1`**——它会把 `work/edge-ui` 覆盖到 `work/webview2/ui`，毁掉正在用的 UI），`-m64 -O2 -w -s -municode -static -std=c99` → compile exit=0，产物 `work/webview2-host-check.exe` 66,560 B。**运行时不验**：它要开可见窗口，违无窗口硬约束，且该宿主不随包发。
- `work/audit-bridge.mjs` 扩成三端对照，新增扫描 `main.c` 的分支：`webview2-host handled=4: shell.devtools, shell.ready, shell.window, viewer.apps`；`WEBVIEW2-HOST-MISSING` 仍列出 13 条（`shell.activate-tab/back/content-rect/favorite/forward/locale/open/reload/session-restored/session-save/theme`、`viewer.app`、`viewer.download`）——这些在 Electron 外壳里都有真实现，只是该宿主没有，属已知降级面。
- 契约第 15 节 7 条 → **SELFTEST PASS pass=128 fail=0**。

### 四·C-8、外壳不再自述错误、构建树能自己开机（2026-11-14）

继续按「页面说的话必须和实际一致」审计，这一轮抓到四件事：

- **版本号说谎**：`work/webview2/ui/assets/js/shell.js` 里 `var VERSION = "0.1.0"`，而 `shell/package.json` 是 `1.0.0`——About 与菜单都印 v0.1.0。改为 `1.0.0`。
- **自称演示**：新标签页页脚与静态 HTML 都写着「演示外壳」。改为「InfinityViewer · Infinity.Inc 外壳 / Infinity.Inc shell」，两语言各一条；菜单宿主徽标原来静态写「演示模式」，改成「—」，实际值由 `applyI18n` 写入。
- **裸键上屏**：`work/audit-i18n.mjs` 把页面所有 `t("key")` / `data-i18n` 与 `i18n.js` 两段字典对照（keys used=200、zh=231、en=231），`status.demo` / `status.host` 两侧都不存在，而菜单宿主徽标正是用它——会显示 `status.host` 这串键。补两键（演示模式/Demo、宿主/Host）后 **I18N-AUDIT PASS**（脚本另校验 `dl.status.*` 六个状态键）。
- **页脚印的是桥内部函数名**：`.ntp-engine` 原本 `textContent = host.api`，装出来的外壳页脚就写着 `window.__INFINITY_HOST__.postMessage`。改成给人看的 `Chromium Trim`，API 名挪到 `title`（悬停可见）。

同时发现两个「验不了 / 跑不起来」的结构问题：

- **新标签页永远验不到**：Electron 外壳 `shell/main.js` 启动时把 `?url=http://127.0.0.1:<port>/` 传给页面，首个标签页永远是本机 Cloud 页面，NTP 只能点「+」才有——探针因此 `ntpNodes=0`、页脚恒空。加 `INFINITY_SHELL_PROBE_NTP=1`：快照前先 `window.__InfinityShell.open("about:home","newTab")`，等 600 ms 再取。另给探针链加 `.catch` 落 `.err` 并退出——探针抛异常时宁可留下证据，也不要挂成隐藏窗口。
- **`node shell/build.mjs` 产出的树开不了机**：`build.mjs` 会先 `rmSync(build/)`，而它只拷 `main.js`/`preload.js`/`downloads.js`/`ui/`，从不放 `<prefix>_cli.exe`；`main.js` 的 `findServer()` 找不到 CLI 就走 `showFatal`，窗口永远停在「找不到 …_cli.exe」。之前能用是因为打包脚本（`cpp/tools/package.mjs`）事后补了 CLI，重新构建一次就把它抹掉了。现在 `build.mjs` 加 `stageCli()`：按 `cpp/out/<product>/<prefix>_cli.exe` 拷到可执行文件旁，`inx` 的 CLI 在 `cpp/out/inc/`（管理版），缺失时打 `MISSING` 而不是静默跳过。

验收（全部无窗口）：

- `work/probe-chrome-truth.ps1`（带 NTP 钩子）→ **CHROME-TRUTH PASS**：`menuVersion=v1.0.0`、`hostPill=宿主 · bridge`、`ntpNodes=1`、`ntpFooter=InfinityViewer · Infinity.Inc 外壳|Chromium Trim`。
- 契约新增第 16 节（版本与 package.json 一致、页面不再自称演示）、第 17 节（两语言有 status.demo/status.host）、第 18 节（页脚不印桥 API、NTP 钩子存在）、第 19 节（构建阶段 CLI 到位、管理版目录映射、缺失要报）→ **SELFTEST PASS pass=144 fail=0**。
- 18 个外壳重建（3 架构 × 6 产品，win32-x64 每个 188,784,128 B），每个目录旁都带了对应 CLI（inc/inx 1,584,640 B、ipm/ipmx 685,056 B、int/intx 693,760 B）。

### 四·C-9、印出来的快捷键必须真的存在（2026-11-14）

同一套「页面说的话必须和实际一致」的标准继续往下查，这一轮抓到的都不是样式问题，而是**印给用户看、但按下去没有反应**的东西：

- **菜单印了 Ctrl+J / Ctrl+N，键盘里没有这两个分支**：`work/webview2/ui/index.html` 的菜单项「下载」印 `Ctrl+J`、「新建窗口」印 `Ctrl+N`，而 `work/webview2/ui/assets/js/shell.js` 的 `onKeydown`（L1947 起）里根本没有 `j` / `n` 分支——按下去什么也不发生。补上两条：`Ctrl+J → menuAction("downloads")`、`Ctrl+N → menuAction("new-window")`。
- **「新建窗口」只弹了一条调试提示**：原分支是 `send("shell.window", {action:"new"}); toast("shell.window · new")`——宿主确实会开第二个窗口（`shell/main.js` 的 `windowCommand('new')`），但页面上给用户的反馈是把内部消息名印出来，属于「用占位冒充反馈」。删掉该 toast。
- **页脚把桥的内部函数名印给用户**：`.ntp-engine` 原本直接写 `host.api`，装出来的外壳页脚印着 `window.__INFINITY_HOST__.postMessage`。改为 `Chromium Trim`，API 名放进 `title`。
- **静态菜单版本还是旧值**：`index.html` 里 `<span id="menuVersion">v0.1.0</span>`，脚本没跑到时页面会说谎；改为 `v1.0.0`。

新增两把可复跑的尺子（都不是「看一眼觉得对」）：

- `work/audit-shortcuts.mjs`：把 `index.html` 里所有 `.mi-k` 加速键标签读出来（只认 `Ctrl/Alt/Shift/F数字` 形状，`menuVersion` 那种不算），逐个到 `shell.js` 里找对应的 `key === "x"` 分支，并校验 `Ctrl+Shift+…` 那一行确实带 `shiftKey`、`Ctrl+…` 确实带 `ctrl`。首跑 **MISS 3**（Ctrl+J、Ctrl+N、以及误把 v1.0.0 当标签），修完 → **AUDIT-SHORTCUTS PASS labels=10**（Ctrl+T/Ctrl+N/Ctrl+H/Ctrl+Shift+O/Ctrl+J/Ctrl+Shift+Y/Ctrl+Shift+G/F12/Ctrl+Shift+P/Ctrl+P 全部有分支）。
- `work/audit-hardcoded.mjs`：`audit-i18n.mjs` 只能证明每个 `t("key")` 有译文，看不见直接写进 DOM 的字面量。新脚本遮掉 `//` 注释后扫 `toast/textContent/innerHTML/title/alert/confirm` 里含中文的字面量（`shell.js` **hits=0**，38 处中文全在注释里），再扫 `index.html` 里没有 `data-i18n` 的中文文本节点 → 只报出两处语言按钮的「中文」。语言自称（endonym）不该翻译：给两处按钮加 `data-i18n-fixed="endonym"` 让审计**显式豁免**，而不是假装通过 → **AUDIT-HARDCODED PASS**（untranslated=0）。

探针从「读文字」升级到「按按键」：`shell/main.js` 新增 `INFINITY_SHELL_PROBE_KEYS=1`，在真实窗口里向 `document` 派发 `KeyboardEvent`（Ctrl+J 两次看面板开/关、Ctrl+H 看活动标签 kind），并把结果放进快照的 `keyProbe`。`work/probe-chrome-truth.ps1` 相应增加三条断言。

验收（全部无窗口）：

- `work/probe-chrome-truth.ps1` → **CHROME-TRUTH PASS**（8 条）：`menuVersion=v1.0.0`、`hostPill=宿主 · bridge`、`ntpNodes=1`、`ntpFooter=InfinityViewer · Infinity.Inc 外壳|Chromium Trim`、`ctrlJOpens=True`、`ctrlJCloses=True`、`ctrlHHistory=True`。
- 契约新增第 20 节（硬编码文本审计可复跑、endonym 显式标记、静态菜单版本与包一致）、第 21 节（Ctrl+J/Ctrl+N 分支存在、调试 toast 已删）、第 22 节（探针能按加速键并回读结果）→ **SELFTEST PASS pass=156 fail=0**。
- 18 个外壳重建（3 架构 × 6 产品，win32-x64 每个 188,784,128 B，每目录带 CLI）。

踩到的两个坑记在这里，省下次的时间：

- **探针先按 Ctrl+H 再开新标签页会把 NTP 冲掉**：`Ctrl+H` 在当前活动标签内导航，若先开 `about:home` 再按，`.ntp` 节点就没了，`ntpNodes=0`。顺序必须反过来——先按键、后开 NTP。
- **打包与 UI 修改的竞态**：`cpp/tools/package.mjs` 在流程早期就把 `shell/build/` 拷进安装包，先起打包再改 UI，出来的包是旧的。两次中止重来后固定顺序：**改完 → `node shell/build.mjs` → 探针 → 再打包**。

### 四·C-10、「在宿主中打开」真的打开了，且不再谎报（2026-11-14）

顺着「按钮点下去有没有反应」继续查，抓到的是**报错信息正确、行为完全不存在**的一类：

- **「在宿主中打开」是个空按钮**：`work/webview2/ui/assets/js/shell.js` 的 `buildInterstitial()`（搜索页 / 无法渲染的页面用这个内页）按钮发 `shell.search` 或 `shell.open`，而 `shell/main.js` 的消息链里**没有这两个分支**——落到 `default: replyShell('host.ack')`，即宿主只说一声「收到」，什么也不做。
- **它还谎报了动作**：同一段代码紧跟一条 `toast(isSearch ? t("toast.searchSent", {q}) : t("toast.favAdded"))`——打开网页的分支会弹「已添加到收藏夹」。复制粘贴留下的错句，用户会以为收藏成功。
- 修法：宿主新增 `case 'viewer.open-external'`，只接受 http(s)，交给 `shell.openExternal()`，回 `host.openExternal {ok,url,error}`；页面发这条消息后**不再自己弹 toast**，改由 `handleHostMessage` 的 `case "host.openExternal"` 按宿主回执决定提示成功还是失败（新增两语言键 `toast.openedExternal` / `toast.openExternalFailed`）。
- **差点造成的回归**：第一版把宿主分支写成 `case 'shell.open'`，但 `shell.open` 在页面里早就是「我开了一个标签页」的通知（`openUrl()` 的 `newTab` 分支，`shell.js:1288`）。真按那样发版，**每开一个新标签页都会弹出系统浏览器**。发现后立即中止当次打包（job `pwsh-91e36de0fade40e9`），改用独立消息名 `viewer.open-external`，并在契约里加一条「`shell.open` 不得变成启动浏览器」的反向断言。

顺带把「历史记录」从「有代码」验成「真记录」：`recordHistory()` 在导航与打开产品时被调用（`shell.js:461/769/775/1502`），但只有真打开 `about:history` 数行数才算证据。探针加 `INFINITY_SHELL_PROBE_HISTORY=1`：新标签打开 `about:history`，读 `.internal-row` 行数与 `.internal-count` 文本 → 实测 `rows=2 count=1 条`、`empty=False`（两行是同一次历史在两个 history 视图里各渲染一行：Ctrl+H 已把当前标签导航成历史页，探针又新开一个）。

验收（全部无窗口）：

- `work/probe-chrome-truth.ps1` → **CHROME-TRUTH PASS**（10 条，新增 `history-records-visit`、`history-not-empty-page`）。
- 审计全绿：`I18N-AUDIT PASS`（used=201 / zh=233 / en=233）、`AUDIT-HARDCODED PASS`（hits=0 / untranslated=0）、`AUDIT-SHORTCUTS PASS`、`UISTALE PASS`（drift=0）。
- `work/audit-bridge.mjs`：`replied=6 uiHandles=19`，`REPLIED-BUT-UNHANDLED-IN-UI` 只剩 `host.ack`（纯确认，不需要 UI 反应）。
- 契约新增第 24 节 7 条（含 `shell.open` 反向断言）→ **SELFTEST PASS pass=165 fail=0**。

### 四·C-11、关于对话框说的每一句都得是真的（2026-11-14）

「关于」是用户唯一会拿去核对的自我描述，它此前有四处不对：

- **版本号**：静态标记写 `v0.1.0`（`work/webview2/ui/index.html:221`）。脚本跑起来会被 `applyI18n()` 覆盖成 `v1.0.0`，但脚本没跑到时（或脚本出错时）它就是错的，改成 `v1.0.0`。
- **外壳路径**：`<dd>work/edge-ui · HTML/CSS/JS</dd>` 指向 `work/edge-ui`——那是被 ghsync 排除的 scratch 副本，真正发布出去的界面在 `work/webview2/ui`。改成两语言的 `about.shellValue`（`Electron · HTML/CSS/JS`），不再把仓库内部路径印给用户。
- **宿主**：`els.aboutHost.textContent = host.kind + " (" + host.api + ")"` 会把桥的内部函数名 `window.__INFINITY_HOST__.postMessage` 印在「宿主」行——和页脚犯过的是同一个错。改成只印 `host.kind`，内部名放 `title`。
- **应用清单**：静态写死 `INC · ITB · IIM · IFM`，而 IFM（文件管理器）是已退役产品，宿主的 `viewer.apps` 回的是 `installed:false`。改成 `#aboutApps` 由新函数 `installedAppCodes()` 填：宿主没答话时退回静态全量，答了话只列 `installed` 的产品，全没装印 `—`。

**同一处还有个时序坑**：这三行原本只在 `applyI18n()`（启动时）写一次，而 `host.apps` 的回包通常晚于启动，所以第一次打开「关于」看到的是退回值（实测 `apps=INC · ITB · IIM · IFM`，把未安装的 IFM 也列了出来）。抽出 `renderAboutRows()`，`openDialog("about")` 时再刷一次，探针复测变成 `apps=INC · ITB · IIM`。

验收（全部无窗口）：

- 探针加 `INFINITY_SHELL_PROBE_ABOUT=1`：点菜单「关于」，读 `#aboutVersion` / `#aboutHost` / `#aboutHost.title` / `#aboutApps` / 外壳行 / 对话框可见性 → **CHROME-TRUTH PASS 15 条**（新增 `about-opens`、`about-version`、`about-host-not-bridge`、`about-shell-names-runtime`、`about-apps-installed`）。
- 契约新增第 25 节 9 条（不含 `work/edge-ui`、静态版本不是 `v0.1.0`、两语言有 `about.shellValue`、宿主行只印 kind、`renderAboutRows` 单一渲染器、打开即刷新）→ **SELFTEST PASS pass=174 fail=0**。
- 审计复跑全绿：`I18N-AUDIT PASS`（used=201 / zh=234 / en=234）、`AUDIT-HARDCODED PASS`、`AUDIT-SHORTCUTS PASS`、`UISTALE PASS`（drift=0）、`audit-bridge` `replied=6 uiHandles=19`。

### 四·C-12、退出时的承诺与侧栏的可用性也要是真的（2026-11-14）

同一天里第三类「话说过头」：

- **退出对话框承诺了不会发生的事**：`#dialog-exit` 的说明文字静态写着「将保存当前标签页，下次启动自动恢复」，但恢复是否发生由 `settings.restoreSession` 决定（`shell.js:2589`：关闭时根本不去读会话快照）。设置里把「启动时恢复会话」关掉后，对话框仍在承诺恢复。改成打开对话框时按设置选文案：开 → `exit.body`，关 → 新键 `exit.bodyNoRestore`（「将保存当前标签页；「启动时恢复会话」已关闭，下次启动不会自动恢复。」）。
- **侧栏把退役产品画成可启动的**：`renderSidebar()`（`shell.js:1203`）无条件列出 `APPS` 四个产品，而宿主的 `viewer.apps` 对已退役的 IFM 回 `installed:false`——点下去只会得到「启动失败」内页。改成：宿主已答话且该产品未安装时，按钮加 `.off`、透明度 0.55、提示语追加「未安装」；产品仍留在列表里（用户可能要装），但不再假装可用。

验收（全部无窗口）：

- 探针加 `INFINITY_SHELL_PROBE_EXIT=1`：先把 `restoreSession` 置 false，点标题栏关闭按钮 `#cap-close` 打开退出对话框，读可见性与 `#exitBody` 文本，再取消并恢复设置 → **CHROME-TRUTH PASS 18 条**（新增 `exit-dialog-opens`、`exit-honest-when-restore-off`、`sidebar-marks-uninstalled`，实测 `body=将保存当前标签页；「启动时恢复会话」已关闭，下次启动不会自动恢复。`、`off=1`）。
- 踩到的坑：`work/probe-chrome-truth.ps1` 新增的中文断言第一次恒 FAIL——脚本没有 BOM，PowerShell 5.1 按 ANSI 读，中文字面量变成乱码，`-match` 永远不成立。补 UTF-8 BOM 后立即 PASS（含中文的 .ps1 必须带 BOM，这条又踩了一次）。
- 契约新增第 26 节 5 条 → **SELFTEST PASS pass=179 fail=0**；`I18N-AUDIT PASS`、`AUDIT-HARDCODED PASS`、`AUDIT-SHORTCUTS PASS`、`UISTALE PASS`（drift=0）。

### 四·C-13、另一种语言里也必须存在那句话（2026-11-14）

第四类「话说过头」不是文案错，而是**只有一半的语言**：

- **真缺陷**：`exit.bodyNoRestore` 只写进了 zh-CN（`i18n.js:98`），en-US 里没有。界面语言切到英文后，退出对话框直接把裸键印出来：`exit.bodyNoRestore`。
- **工具缺陷（更值得记）**：`work/audit-i18n.mjs` 只扫描 `t(` 紧邻的字面量，而这里用的是三元表达式 `t(settings.restoreSession ? "exit.body" : "exit.bodyNoRestore")`（`shell.js:1446`）——那个键对审计完全不可见；审计又只比较两种语言**键的数量**（235 对 235），一个单边键因此被掩盖，一路打印 `I18N-AUDIT PASS`。也就是说：审计通过过，但用户看到的是裸键。
- **修法一（审计）**：重写为「页面与标记里所有点号字面量 ∩ 两种语言的键集」，再做集合差集，输出 `MISSING-ZH` / `MISSING-EN` / `ASYM-ZH-ONLY` / `ASYM-EN-ONLY` / `MISSING-DL-STATUS`。重写后立刻 FAIL：`MISSING-EN: exit.bodyNoRestore`、`ASYM-ZH-ONLY: exit.bodyNoRestore`。
- **修法二（文案）**：补 en-US 键；探针在真实窗口里 `setLocale("en-US")` 再开退出对话框读 `#exitBody`，断言它是句子而不是 `exit.*` 裸键（`exit-body-english` / `exit-body-not-raw-key`，实测 `bodyEn=The current tab list will be saved; "Restore session on launch" is off, so the next launch starts empty.`、`localeEn=en-US`）。
- **复发缺陷（BOM）**：用编辑工具写回 `work/probe-chrome-truth.ps1` 时把 UTF-8 BOM 抹掉了，中文断言再次变成乱码（`CHROME-TRUTH FAIL 1`，而 `body=` 打印的文本明明是对的）。这类坑一天踩了两次，所以不再靠记性：新增 `work/audit-ps1-bom.mjs`，扫 `work/` 与 `shell/` 下所有 `.ps1`，含非 ASCII 却无 BOM 即 FAIL，`--fix` 就地补 BOM。首跑抓到 2 个（`work/probe-chrome-truth.ps1`、`work/test-token-ui.ps1`）。

- **顺手清掉 9 个「死承诺」键**：审计现在还会列出「两种语言都有、但没有任何地方引用」的键。原先有 15 个，其中 6 个是下载面板按状态拼接的 `dl.status.*`（合法），其余 9 个是真的没人用——`home.newTab`、`playzone.pick/play/pause/volume/switched`（游玩区早已是「区域配色编辑器」，没有播放概念）、`toast.devOpened`、`toast.searchSent`、`toast.notImplemented`（「这个功能还没实现」——这句话本身就不该存在于一个「真正实现所有功能」的界面里）。全部删除，两种语言各删 9 行；审计改为 `UNUSED` 只允许 `dl.status.*` 前缀，否则输出 `DEAD-PROMISE` 并 FAIL。

验收（全部无窗口）：

- **CHROME-TRUTH PASS 20 条**（新增 `exit-body-english`、`exit-body-not-raw-key`）。
- 契约新增第 27 节 13 条（英文句子存在、探针切换 en-US 并读取、审计有差集、BOM 审计存在、探针带 BOM、审计拒绝死承诺、9 个死键确实消失）→ **SELFTEST PASS pass=192 fail=0**。
- `I18N-AUDIT PASS`（`used=219 zh=225 en=225`，四种差集全空，`UNUSED` 只剩 6 个 `dl.status.*`）、`AUDIT-HARDCODED PASS`、`AUDIT-SHORTCUTS PASS`（labels=10）、`UISTALE PASS`（drift=0）、`PS1-BOM PASS`（bad=0）、`audit-buttons unwired=none`。

### 四·C-14、恢复会话这件事以前根本不可能发生（2026-11-14）

「启动时恢复会话」这个勾选框、退出对话框里「下次启动自动恢复」这句话，在上一版都是**不可能成立**的：

- **真缺陷**：外壳启动时把 URL 固定写成 `index.html?render=iframe&url=http://127.0.0.1:<port>/`（`shell/main.js:1002`），而页面把 `?url=` 当作「用户点名要打开的目标」——`shell.js:2601` 里 `var snap = (explicit || q.get("tabs")) ? null : ...`，于是 `snap` 恒为 `null`，**任何一次正常启动都不会读会话快照**。设置是真的、保存是真的、恢复路径永远走不到。
- **修法**：宿主改成传 `fallback=`（只作为首次启动的兜底页），页面用 `var homeUrl = explicit || q.get("fallback") || "about:home";`，`explicit` 只认真正的 `?url=` / `?app=`。这样默认首标签仍是本机 Cloud 页，但会话恢复不再被自己的默认参数掐死。
- **参数名踩过一次坑**：第一版叫 `home=`，结果撞上 `shell.js:2571` 的 `if (q.get("home")) { settings.home = q.get("home"); }`——那行是「用户在设置里指定的首页」，于是每次启动都把首页设置覆盖成 loopback 地址。探针加了 `home-setting-not-clobbered` 断言（读 `window.__InfinityShell.settings.home`，不许是 `http://127.0.0.1:*`）才把这条抓出来；现在参数名是 `fallback=`，契约同时断言源码里**不再出现** `index.html?render=iframe&home=`。
- **第二个真缺陷（恢复出来的死页）**：本机 UI 走 127.0.0.1 的端口，会话里存的是**上次那个端口**。恢复后那个标签会连到一个已经没人监听的端口——恢复出来的是一张错误页。修法：恢复时把所有指向 `http://127.0.0.1:<任意端口>/` 的标签重指到本次启动的服务器（`homeBase`，同时改 `frameUrl`）。
- **两趟探针**（恢复本来就是「下一次启动」的承诺，一趟测不出来）：`work/probe-session-restore.ps1` 第一趟用 `?url=http://127.0.0.1:19999/`（故意一个永远没人监听的端口）显式启动 → 开一个历史标签 → `session.save("probe")`；第二趟普通启动（不带 `?url=`）→ 读回来。断言：会话文件存在且 >40 B、第二趟恢复 ≥2 个标签、历史标签还在、`restoreSetting=True`、恢复出来的 web 标签**等于本次 home**、**不再含 19999**。
- **探针副作用也要修**：退出对话框那组断言会把 `restoreSession` 置 false 再置回 true，但只改内存——而中途的 `setLocale()` 会把 false **持久化**，于是之后的启动全都真的不恢复（本轮就被这个坑咬了一次：`restoreSetting=false`）。现在页面 API 暴露 `saveSettings`，探针改完就落盘。

验收（无窗口）：

- `SESSION-RESTORE PASS 10/10`：`save-had-dead-port-tab`（tabs=`web http://127.0.0.1:19999/|history about:history`）、`second-launch-restored`（tabs=`web http://127.0.0.1:7621/|history about:history`）、`restored-web-tab-on-current-port`（want=`http://127.0.0.1:7621/`）、`no-dead-port-left`。
- `work/probe-chrome-truth.ps1` 顺带补了**内页扫描**（`INFINITY_SHELL_PROBE_PAGES=1`）：`about:history` / `favorites` / `collections` / `profile` / `extensions` 五个内页此前只有 history 被打开过，其余四个「有没有真的渲染」从未被验证。现在逐个新标签打开，读 `.view:not([hidden])` 里的 `.internal`、`.internal-head h1`、`.internal-row` 与可见视图数 → 5 条断言全过（`pages=5`、`mismatch=`、`blank=`、`untitled=`、`multi=`、`fav=收藏夹`）。**结论：四个内页本来就是真页面**，但以前没有任何证据。
- 探针内部还修了一个自己的 bug：`_q` 原本声明在 about 块里，单独跑退出断言时会 `_q is not a function`；现在提到脚本开头。

- **探针读旧档造成的假失败**：`home-setting-not-clobbered` 第一次跑是 FAIL（`homeSetting=http://127.0.0.1:7621/`），但那不是新代码写坏的，而是**上一版真的写过**、落在用户 profile 里的历史值。修法：`shell/main.js` 支持 `INFINITY_SHELL_PROBE_PROFILE`（启动前 `app.setPath('userData', dir)`），两个探针各用一个每次都清空的 profile 目录，断言才有确定性。同轮还发现 `work/probe-chrome-truth.ps1` 被编辑后**丢了 BOM**，PowerShell 5.1 按 ANSI 读中文，`-match '不会自动恢复'` 因此永远不中（假 FAIL）——`PS1-BOM PASS` 现在覆盖它。
- **CHROME-TRUTH PASS 27 条**（20 条原有 + 6 条内页扫描 + 1 条首页设置不被覆盖）。
- 契约新增第 28 节（`fallback=`、兜底页、恢复重指、两趟探针、`saveSettings`、`_q` 先声明）与第 29 节（内页扫描的六条）→ **SELFTEST PASS pass=214 fail=0**。
- `I18N-AUDIT PASS`、`AUDIT-HARDCODED PASS`、`AUDIT-SHORTCUTS PASS`（labels=10）、`UISTALE PASS`（drift=0）、`PS1-BOM PASS`、`audit-buttons unwired=none`。
- **装出来的外壳也要能恢复**：`work/qa-viewer-apps.ps1` 现在装完 Infinity Cloud 后跑三趟——第一趟读产品清单/快捷键/关于/退出；第二趟（干净的 `qa-session-profile` 目录）开历史标签并存档；第三趟普通启动读回。实测 `session-save tabs=web http://127.0.0.1:7621/|history about:history` → `session-read restored=2` 且 `wantHome=http://127.0.0.1:7621/`（端口已重指）→ **VIEWER-APPS PASS**。这一条还顺手证伪了一个错误修法：只删 `shell-session.json` 没用，页面把会话同时写在 localStorage 里，必须换 profile 目录。

### 四·C-15、应用卡片要拉起真产品（2026-11-15）

首页那张应用卡片（`APPS` 表里的 `inc://cloud` 之类）点击后走的是
`openUrl → resolveTarget → newTab(kind:"app") → buildAppView → send("viewer.app")`，
宿主侧 `shell/main.js:452-459` 再 `ensureProduct(prefix)`：`spawn(<prefix>_cli.exe, ['--serve-ui','--port='+port], {windowsHide:true})`
并 `waitForPort`，成功后回 `host.app` 把标签指到产品的 loopback 地址。这条链路此前**只有代码，没有任何端到端证据**——
卡片要是拉不起产品，用户看到的就是一张永远转圈或一张假页面。

- 复用而非新写：主进程早就有 `INFINITY_SHELL_PROBE_APPS` 与 `probeApps(done)`（`shell/main.js:716-743`），
  它会真的点卡片、轮询 `state.appUrls[app]`、读 tabUrl/tabKind/pending/error/webviews。
  我自己另写的一份 `appProbe` 因为守卫条件写成 `if (!s.includes("probeApp"))` 而命中了已存在的 `probeApps`，
  **整段编辑被静默跳过却报了 check=0**——教训：编辑守卫要用完整标识（`probeApp =` / `appProbe`），改完必须 grep 复核落盘。
- **HTTP 断言的位置是个陷阱**：外壳退出时会杀掉子产品，脚本里 `Invoke-WebRequest` 永远看到死端口（status=-1）。
  改成宿主侧 `probeHttpGet(url, cb)`，在 `probeApps` 的 `.then(state)` 里 `state.http = httpState` 之后再退出窗口。
  首版报 `http is not defined`（http 只在下载探针函数里 require）→ 改为函数内 `const httpMod = require('node:http')`。
- 探针参数化：`INFINITY_SHELL_PROBE_APP_ID`（默认 int），scheme 映射 `{inc:'inc://cloud', ipm:'inc://installer', int:'inc://toolbox', ifm:'inc://files'}`，
  这样开发树和安装态（只装了 Cloud）能用同一份探针。
- 新建 `work/probe-app-launch.ps1`，9 条断言 → **APP-LAUNCH PASS**：
  `product-url-loopback url=http://127.0.0.1:7653/`、`no-launch-error`、`not-still-pending`、`process-alive`、
  `tab-followed-product`、`guest-loaded webviews=1`、`host-and-page-agree`、
  `product-answers-http status=200 bytes=1346`、`product-stopped-with-shell before=0 after=0`。
- 安装态也测：`work/qa-viewer-apps.ps1` 加第四趟（`INFINITY_SHELL_PROBE_APPS=1` + `APP_ID=inc`），
  断言 url 是 loopback、error 空、procAlive、webviews≥1、`http.code=200` 且 `bytes>500`——**装出来的外壳点卡片也要能开真产品**。
- 契约新增第 30 节 9 条 → **SELFTEST PASS pass=223 fail=0**。

### 四·C-16、收藏要过夜，工具栏要有回音（2026-11-15）

这一轮把「用户点得到、但没有任何证据」的东西补成证据。两条线都**没有找到新缺陷**——结论是「本来就是对的」，
但在此之前没人能证明它对，所以记录的是取证方法而不是修法。

**收藏与集锦要能过夜。** `probeInternal` 早就会在**同一个会话里**点星标、存集锦，但一个只存在内存里的实现
也能通过那种检查。新探针 `INFINITY_SHELL_PROBE_LIB`（`save` / `read` 两档）分两次启动、同一个干净 profile：
第一次启动写星标与集锦并回读存储键（`infinity-shell-state`、`infinity.collections.v1` 都真的被写过），
第二次启动只读。`work/probe-library.ps1` → **LIBRARY-PASS 15/15**：

```
save-star-count-grew before=4 after=5
save-collection-created savedCol=True name=probe-collection colTabs=1
save-wrote-settings-store raw={"settings":true,"collections":true,"items":3}
read-star-count-same launch1=5 launch2=5
read-collection-survived launch1=1 launch2=1 names=probe-collection
```

**工具栏每个按钮都要有回音。** 后退/前进/刷新/主页/星标/游玩区/侧栏/标签列表/菜单/协议检查器
此前只有 HTML，没有一条断言。新探针 `INFINITY_SHELL_PROBE_TOOLBAR` 在真实窗口里逐个点击、逐个回读：
后退把活动标签移回上一页、前进移回来、刷新由 guest 的 `did-start-loading` 计数（不是「视图重画了」）、
星标两向切换、游玩区开与关、主页去 `settings.home`、侧栏折叠/展开、标签列表按钮展开侧栏并把焦点给搜索框、
菜单开/关、菜单「协议消息」打开检查器、`模拟宿主响应` 写入日志而 `清空` 清空它。
`work/probe-toolbar.ps1` → **TOOLBAR-PASS 23/23**。

一个**探针自己的 bug**值得记：侧栏的类加在 `#body` 上（`els.body = $("#body")`），而第一版探针读的是
`document.body.classList`——读错元素时「折叠」断言恒 FAIL、而「默认展开」断言恒 PASS，两边都不可信。
改读 `document.getElementById("body")` 后立即全绿。**断言必须读实现真正写的那一个元素。**

契约新增第 31 节（收藏/集锦两趟探针、存储键、profile 自述）与第 32/33 节（工具栏与外壳外围的点击与回读）→
**SELFTEST PASS pass=251 fail=0**。

### 四·C-17、设置对话框不能在下次启动时失忆（2026-11-15）

语言、主题、侧栏、首页、退出确认这五个开关都写在 `settings` 里，`saveSettings()` 落 `localStorage["infinity-shell-state"]`。
「存进去了」和「下次启动是那个样子」是两件事：一个从不读回、或读了不应用的实现，只看存储键也会通过。
新探针 `INFINITY_SHELL_PROBE_SETTINGS`（`save` / `read` 两档）分两次启动、同一个干净 profile：
第一次改五项并 `saveSettings()`，同时回读存储原文确认键真的写进去了；第二次只读，而且读的是**应用后的结果**——
`document.documentElement.lang`、`dataset.theme`、`#body` 的 `sb-collapsed`、以及菜单「关于」的实际文字。
`work/probe-settings.ps1` → **SETTINGS-PASS 15/15**：

```
save-store-has-locale storeBytes=560   save-store-has-home storeBytes=560
read-locale-applied lang=en-US         read-theme-applied applied=dark
read-sidebar-applied collapsed=True    read-menu-is-english aboutLabel=About
read-home-survived about:history       read-exit-ask-survived False
```

契约新增第 34 节 8 条 → **SELFTEST PASS pass=259 fail=0**。

### 四·C-18、侧栏搜索框真的会筛（2026-11-15）

侧栏搜索框只有一个 `input` 监听（`shell.js:1895`），过滤逻辑在 `renderSidebar()` 里：标题或 URL 命中即保留，全不命中时渲染空态。
「有监听」不等于「会筛」——探针开三个真标签页，往框里打字，读的是 DOM 里剩下的行。

`INFINITY_SHELL_PROBE_SEARCH` + `work/probe-search.ps1` → **SEARCH-PASS 10/10**：

```
three-tabs-open rows=3 titles=Alpha Report|Beta Notes|Third Page
title-filter-keeps-one rows=1 titles=Beta Notes
url-only-filter-matched-by-url titles=Third Page      # 标题里没有 needle，只有 URL 有
miss-shows-nothing rows=0    miss-shows-empty-state empty=暂无其它标签页
clearing-restores-all rows=3
```

URL 命中的用例特意让标题与 URL 不同名：只按标题筛的实现会在这一条挂掉。
契约新增第 35 节 8 条 → **SELFTEST PASS pass=267 fail=0**。

### 四·C-19、菜单上印着的快捷键，每一条都得有分支（2026-11-15）

菜单把加速键印在用户眼前（`Ctrl+T` / `Ctrl+W` / `Ctrl+Shift+G` / `Alt+←` …）。印了却没分支，是界面在许一个做不到的愿。
新探针 `INFINITY_SHELL_PROBE_SHORTCUTS` + `work/probe-shortcuts.ps1` 对 19 个快捷键逐个派发真 `KeyboardEvent`，并回读三样东西：**状态有没有变**、**变了是不是该变的样子**、**`defaultPrevented` 是否为真**（没分支的键不会 preventDefault，混不过去）。

```
ctrl-t-opens-tab tabs=2          ctrl-w-closes-tab tabs=1
ctrl-l-focuses-address address   f6-focuses-address address
ctrl-d-adds-favorite True        ctrl-d-removes-favorite False
alt-left-goes-back alpha.html    alt-right-goes-forward beta.html
ctrl-tab-switches prev=tab-x active=tab-y    ctrl-1-first-tab tab-x
ctrl-h-opens-history about:history          ctrl-j-opens/closes-downloads True/False
ctrl-shift-e-collapses-sidebar True          ctrl-shift-g-opens-playzone True
ctrl-shift-o-favorites about:favorites       ctrl-shift-y-collections about:collections
ctrl-shift-p-protocol-panel True             escape-closes-devtools False
```

**探针自己的期望写错了一次**：两个标签页时 `Ctrl+Tab` 的正确行为是绕回第一个（`(1+1)%2=0`），首版断言写成「不等于第一个」，于是产品对、断言错。改成「与按下前的活动标签不同」后全绿——**断言写错和产品坏掉，输出长得很像**，得先分清是哪一边。

`SHORTCUTS-PASS 20/20`（`exit 0`）。契约新增第 36 节 8 条 → **SELFTEST PASS pass=275 fail=0**。

### 四·C-20、下载器按 IDM 的实测分段法重写（2026-11-15）

用户要求「逆向 IDM 用于下载（已取得 IDM 公司许可）」。做法不是抄界面，而是**在同一台机器上量出 IDM 的线路行为，再让我们的引擎走同一条线**。

**取证手段**：自建观察器 `work/idm-wire-server.mjs`（零依赖 Node ESM，支持 Range/206、可限速、可在指定字节强断、逐请求记录 Range/UA/连接/时间戳）。装的是 IDM 6.43.18（`IDMan.exe` 6,43,18,3，6,506,496 B，`sha256=6de4b759a6a576156efa68b06dba258f903c140acc84b6bde13db0924b37f4f5`），用 `IDMan.exe /d URL /p dir /f name /q` 驱动。

**REA 工具链结论**：`rea doctor` 报 ghidra healthy（12.1.4，JDK 26.0.2），但 `rea inspect-binary-layout` 只支持 Linux x64（`capability_unavailable`），Ghidra 路线在本机反复因内存被杀（`exit_code=4294967295`、free 跌到 258 MB）。可用的是 `rea inspect-pe-resources`：PE32 / machine=332 / 436 条资源（图标组 16、位图 174、字符串表 37、对话框 105、菜单 48、清单 24、光标 15），coverage complete。**算法侧的证据因此来自实测线路 + 字符串表，而不是反编译**。

**IDM 的线路（32 MiB，本机回环，无速率限制）**：

| # | 请求 | 长度 | 说明 |
|---|------|------|------|
| 1 | `GET` 无 Range | 200 / 33,554,432 | 只读 236,810 B 就掐断，纯探测 |
| 2 | `bytes=236810-33554431` | 33,317,622 | 从「已读偏移」起 |
| 3 | `bytes=16901460-33554431` | 16,652,972 | 取最大未完成段的后半 |
| 4 | `bytes=25239755-33554431` | 8,314,677 | 继续二分 |
| 5 | `bytes=10011614-16901523` | 6,889,910 | |
| 6 | `bytes=32842823-33554431` | 711,609 | 尾部小段 |
| 7 | `bytes=24551376-25239818` | 688,443 | |

`total=7 / rangeRequests=6 / uniqueConnections=8 / burstFirst4s=6 / minSeg=688,443 / medSeg=8,314,677 / maxSeg=33,317,622`；UA 恒为 `Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko`（IE11 伪装），`Accept-Encoding: identity`（必须，否则偏移会错）。限速 + 强断那一轮证实：被断后 IDM 立刻从新偏移重发（`236810→6415700→9505145→11049868→11822229→12208410→12401500`），间隔 20–60 ms。

**字符串表交叉印证**（`work/strings-scan.mjs`，ASCII + UTF-16LE）：`Range: bytes=%I64d-%I64d`、`If-Range:`、`Content-Range:`、`retry-after`；`ChunksList::NeedNewConnection` / `FindMaxFreeChunk` / `JoinFile` / `AppendFile` / `JoinWithNext`；注册表键 `MaxConnectionsNumber`；`"The file chunk of connection %d is reassigned to connection %d."`、`"Try rollback, set chunksize to %I64d"`；以及那句用户可见的自述——「因为多连接收到的新数据与先前数据不一致，IDM 改用单连接下载」。

**引擎改造（`shell/downloads.js`）**：

1. `probeRange(url)`：`GET bytes=0-0`，**206 才算支持 Range**（HEAD 的 `Accept-Ranges` 缺失不再直接判死，很多 CDN 就是不写）；
2. `segmented()` 改成 tail-halving：初始一段 `[0,total-1]`，每新增连接取**最大未完成段的后半**（`mid = pos + floor(remain/2)`，`MIN_SEG=256 KiB`），段数上限 `connections`（默认 8，即 IDM 的 `MaxConnectionsNumber`）；
3. 写前校验 `Content-Range` 起始偏移，不符按失败重试；**请求 Range 却收到 200 且 `from>0`** 时调 `restartSingle(it,url,'range-ignored')`——销毁在途请求、关 fd、truncate、退回单连接（这是旧实现真正会写坏文件的地方）；
4. `it._gen` 世代计数：`run()`/`abort()` 自增，`data`/`end`/`settle`/`pump` 全部校验，杜绝「暂停后恢复，旧请求还在往新 fd 写」；
5. 调度循环的段数上限**只限制分裂**，不阻止已有段重新起请求——首版把上限写进 `while` 条件，导致恢复后 0 个请求、状态永远 `running`。

**探针 `work/probe-download-engine.mjs`（15 条，四个场景，真本地服务器 + 逐字节校验 `(i*17+3)&0xff`）**：

```
PASS range-done / range-bytes / range-split segments=8 / range-requests requests=9
PASS norange-done / norange-bytes / norange-no-corruption fallback=undefined
PASS drop-done / drop-bytes / drop-retried requests=11
PASS resume-paused paused / resume-partial-on-disk file-bytes=2097152
PASS resume-done / resume-bytes / resume-asked-from-offset resumed-ranges=8
DOWNLOAD-ENGINE-PASS 15/15   (exit 0)
```

**同线对比 `work/compare-idm-ours.mjs`**（同一个 32 MiB 观察器）：

| | requests | ranges | conns | minSeg | medSeg | maxSeg |
|---|---|---|---|---|---|---|
| IDM | 7 | 6 | 8 | 688,443 | 8,314,677 | 33,317,622 |
| OURS | 9 | 8 | 10 | 4,194,304 | 8,388,608 | 33,554,432 |

两侧都落成同一份文件（`bytes-exact=true firstMismatch=-1`）→ **COMPARE-PASS**。差异是刻意的：IDM 先做一次探测 GET 拿到 236 KB 再起 Range，我们直接从头请求；IDM 的段下限更低（能切出 <1 MB 的尾巴），我们按 `MIN_SEG=256 KiB` 停手，32 MiB 时自然落在 4 MiB。

契约新增第 37 节 10 条 → **SELFTEST PASS pass=285 fail=0**。

### 四·C-21、外壳拆成按需加载的零件（2026-11-15）

一个 12 万字节的 `shell.js` 意味着：打开窗口就要解析执行下载面板、Play Zone、内页、对话框和动画演示的全部代码，然后才轮得到第一次点击。拆法不是重写，而是**把功能体搬进 `assets/js/parts/*.js`，核心只留加载器与每个入口的一个桩**，晚到的调用进队列、零件落地后回放。

**实测规模**：核心 `work/webview2/ui/assets/js/shell.js` **102,584 B / 2,229 行**；零件 6 个共 **58,683 B**（anim 9,739 / dialogs 3,959 / downloads 5,618 / pages 13,311 / playzone 6,663 / reader 19,393）。首屏只预取 `dialogs, pages, downloads, playzone`（`PRELOAD_PARTS`），动画演示与阅读器按需拉。

**拆完立刻暴露的一类真 bug（值得单独记）**：零件头部 `var els = api.els;` 只绑定一次，而核心的 `cacheEls()` 会**重新赋值** `els`，于是每个零件拿到的是那个空的旧对象。表现极具欺骗性：加载器报告一切正常、探针看到 `loaded=...`，但点下载按钮/菜单/Play Zone 时页面抛 `Uncaught TypeError: Cannot set properties of undefined (setting 'hidden')`——`b.click()` 自己不抛（DOM 吞监听器异常），只有 `console-message` 与 `window.onerror` 才看得见。修法是核心**就地填充**已发布的容器（`nextEls` → 清空 → 拷贝）、并用 getter 发布可变量；同类缺陷一并修掉：`historyLog`（`clearHistory` 原来重新赋值，导致内页读到旧数组、历史页只显示 1 条）、`collections`（`removeCollection` 原来 `filter` 出新数组）、`settings`（重置时重新赋值）。

**探针 `work/probe-parts.ps1`（14 条）**：先整树镜像 ui（`Remove-Item` + `Copy-Item`，本机 PATH 里没有 robocopy），再用 `--parts` 旗标启动，收集 `console-message(level>=2)` 与页面 `__probeErrs`，逐步点开三个面板并回读 `loaded/pending/scripts/.internal-wait/partError` 与三个面板的 `hidden`。结果 **PARTS-PASS 14/14**（core=True、pending=0、loaded=dialogs,downloads,pages,playzone、三个面板 hidden=false、anim 未加载、partError 空、tags=4 unique=4）。

契约新增第 38 节 22 条（零件注册表、桩与实现分离、core<110000 B、parts>25000 B 等）与第 39 节 20 条（就地填充、四个 getter、三处不重新赋值、探针存在性）→ **SELFTEST PASS pass=336 fail=0**。

### 四·C-22、本机文档阅读器：vendored 的两个库终于被真的用上（2026-11-15）

仓库里躺着 highlight.js 11.9.0（192 种语言，打包成 `hljs.bundle.js` **1,550,708 B / 59,413 行**）与 marked 12.0.2（`marked.umd.js` **100,510 B**）。**没人调用的 vendor 只是字节**，所以这一轮把它们接到一个真功能上：菜单「打开本机文件…」/Ctrl+O → 宿主原生选择框 → 宿主读字节 → 标签页里 Markdown 用 marked 排版、源码用 hljs 高亮，带行号、换行开关、复制、重载、关闭。

**零件 `assets/js/parts/reader.js`（19,393 B / 500 行）**：两个 vendor 都**惰性加载**（每窗口一次，`vendor.pending` 去重）；`MAX_LINES=20000`（超过就不给行号）、`MAX_HIGHLIGHT=400000`（超过就不高亮，避免一次解析几十万字符）；`LANG_BY_EXT` 约 70 个扩展名 → 语言名，兜底 dockerfile/makefile；同一路径重复打开复用标签页。**调用 hljs 之前必须 `hljs.getLanguage()`**：`hljs.highlight(code,{language:"nope"})` 会抛 `Unknown language: "nope"`。

**宿主 `shell/main.js`**：`DOC_MAX_BYTES = 2*1024*1024`，超限直接 `too-large`；前 8 KB 出现 NUL 判 `binary`（廉价且可靠的二进制判据）；非文件 → `not-a-file`；异常取 `e.code`（ENOENT 等）。`shell.openfile` 与 `shell.readfile` 回同一个 `host.doc` 帧，页面只有一条解析路径。

**渲染安全**（文档里写的 `<script>` 与 `onerror` 不能执行）：`sanitizeHtml` 删 `script/iframe/object/embed/link/meta/style/base/form`、删所有 `on*` 属性、拦 `javascript:/vbscript:/data:text/html`、相对图片改成 `data-doc-missing` 占位、链接加 `rel="noreferrer noopener"`。

**这一轮抓到三个真 bug**：

1. `paintMarkdown`/`paintCode` 开头都有 `box.innerHTML = ""`，而 `paintDoc` 刚把工具栏 append 进同一个 box——**Markdown 预览里根本没有工具栏**（没有模式切换、换行、复制、重载、关闭），探针读到的 `name/meta` 全是空。删掉这两行即可，因为 box 每次渲染都是新建的。
2. 核心测试钩子引用了 `reloadDoc`，但桩只加了 `buildDoc/openDoc/pickDoc` 三个 → **`boot()` 在定义 `window.__InfinityShell` 之前抛 `ReferenceError: reloadDoc is not defined`**，整个页面 API 变成 `undefined`，所有探针读到的都是空。教训：Electron 只报 `Script failed to execute`，必须让探针在 `did-finish-load` 后**挂上 `console-message` 再 reload 一次**，才能拿到 `[InfinityViewer] boot failed: ...` 这行真因。
3. 复制按钮在无焦点窗口里永远失败（`navigator.clipboard` 需要焦点与安全上下文）。新增 `shell.copy` → 宿主 `clipboard.writeText` → `host.copy{ok}` → toast，页面的本地路径只作为快路径保留。探针里那句 toast 从「复制失败：剪贴板不可用」变成「已复制到剪贴板」。

**探针 `work/probe-reader.ps1`（21 条，真文件、真哈希、真重读）**：造 `note.md`（标题/表格/围栏/列表/外链/`<script>`/`<img onerror>`）、`app.js`（8 行）、`blob.bin`（含 NUL）、`huge.txt`（2 MB+64）、`gone.txt`；逐步打开、切源码、切换行、点复制、**改盘上文件后点重载**（行号 8→9，证明重读走宿主而不是缓存）、三个拒绝、全关。

```
PASS markdown-rendered :: md=True h1=阅读器探针
PASS sanitizer-strips-script / -onerror / -rewrites-relative-img
PASS source-highlighted :: hljsSpans=17   PASS code-highlighted :: hljsSpans=9
PASS gutter-matches-file :: gutter=8      PASS reload-rereads-disk :: gutter=9
PASS binary-refused / too-large-refused / missing-refused
PASS copy-reports-result :: toast=已复制到剪贴板
READER-PASS 21/21   (exit 0)
```

契约新增第 40 节 30 条（零件注册、桩、doc 分支、host.doc/host.copy、菜单与 Ctrl+O、双语 key、2 MB 与三种拒绝、sanitizer 三类规则、**「绘制不能擦掉工具栏」**、`getLanguage` 预判、探针的 reload+console 取证）→ **SELFTEST PASS pass=365 fail=0**。

### 四·C-23　拖拽排序 / 会话存清 / 恢复默认 / 游玩区：点得到，也读得回

外壳里有一批控件「点了有反应，但没有任何证据说明它真的改了东西」。本轮把四组补成可回读的行为，并把探针从「看 DOM」升级为「读存储」：

| 控件 | 用户动作 | 回读证据 |
| --- | --- | --- |
| 标签拖拽排序 | 按住最后一个标签拖到最左 | 拖动中 `state.tabs` 已重排、松手后 DOM 顺序与 state 逐项一致 |
| 设置·立即保存会话 | 点「立即保存」 | `localStorage["infinity-shell-session"]` 有快照、tabs=3、面板文案变成「已保存 3 个标签 · HH:MM:SS」 |
| 设置·清除会话 | 点「清除」 | 键被删除、文案变回「尚未保存」 |
| 设置·恢复默认 | 先切 en-US / 浅色再点恢复 | `lang`/`dataset.theme` 回到 zh-CN/dark、store 里 locale 也回到 zh-CN、主页输入框回到 about:home |
| 游玩区 | 改名、选主色、切浅色、新建区、关闭 | `infinity-shell-playzone` 里 name/primary/theme 逐项落库、预览块渐变用上新主色、关闭清掉 `data-pz-open` 但保留两个区 |

实现侧修掉一处真缺陷：五个零件顶部的「核心未就绪」报错原来拼的是 `name`（浏览器里等于 `window.name`，在 Worker 里是 ReferenceError），现在各自写死自己的名字（anim/playzone/downloads/pages/dialogs），报错才报得出是哪个零件。

**探针 `work/probe-uiactions.ps1`（16 条，真 PointerEvent）**：

```
PASS drag-live-reorder :: mid0=tab-daxpy     PASS drag-dom-matches-state :: dom=… state=…
PASS settings-dialog-opened :: overlay=True dialog=True
PASS session-save-kept-three-tabs :: tabs=3  PASS session-save-info-says-three :: 已保存 3 个标签 · 15:21:46
PASS session-clear-removed-key :: cleared=True
PASS reset-preview-applied :: lang=en-US theme=light
PASS reset-locale-back-to-default :: locale=zh-CN   PASS reset-store-rewritten :: storeLocale=zh-CN
UIACTIONS-PASS 16/16   (exit 0)
```

**探针 `work/probe-playzone.ps1`（13 条，逐步回读 localStorage）**：

```
PASS name-saved :: Probe Zone A        PASS primary-saved :: #ff8800
PASS primary-preview-updated :: linear-gradient(140deg, rgb(255, 136, 0), rgb(76, 194, 255))
PASS theme-saved :: attr=light saved=light
PASS new-zone-added :: count=2 options=2   PASS new-zone-active :: pz-6i7x9 → pz-amub3
PASS close-cleared-attr :: open=False attr=   PASS close-kept-zones :: count=2
PLAYZONE-PASS 13/13   (exit 0)
```

契约新增第 41 节 24 条（探针存在性、真 PointerEvent、5px 起拖、pointer capture、splice 重排、saveSession("manual")、removeItem(SESSION_KEY)、reset 就地重填、脚本逐条断言）与第 42 节 20 条（游玩区 part 注册、CSS 变量、dataset.pzTheme、预览渐变、写 localStorage、清 data-pz-open、三个 input 立即落库、主题切换落库、探针读 `z.state` 而不是 hook 本身）→ **SELFTEST PASS pass=409 fail=0**。

> 教训：探针第一版读 `window.__InfinityShell.playzone.zones` 直接报 `Script failed to execute`——测试钩子里 `playzone` 是 `{open,close,toggle,create,render,state,key}`，状态在 `.state` 下。Electron 只回一句通用错误，必须按钩子形状改，而不是重试。

## 四·C-24、下载面板：真按下去，字节真的停在盘上

下载面板是「看起来在工作」与「真的在工作」最难分辨的一处：行、进度条、百分比、速度全都是页面自己画的，一个只画不下载的实现也能让面板很热闹。这一轮把探针做成**按用户的手**：粘贴地址 → 观察字节落盘 → 按暂停 → 证明字节不再增长 → 按续传 → 证明又长 → 按取消 → 证明半截文件被删 → 按移除 → 证明行消失。

| 用户动作 | 回读证据（探针读的是 `state.items` 与磁盘 stat） |
| --- | --- |
| 在面板输入框粘地址、点「下载」 | `status=running`、`total=25165824`（服务端给的 24 MB）、`received` 在涨 |
| 点这一行的「暂停」 | 引擎 `status=paused`；0.9 s 后再读 `received` 一字不差（3145728 → 3145728） |
| 点「续传」 | `received` 从 3145728 涨到 4718592 |
| 点「取消」 | `status=canceled`，半截文件 `exists=False`（引擎 `cancel()` 里 `fs.unlinkSync`） |
| 点「移除」 | 列表行数与 `items` 同时归零 |
| 下载一个 43,500 B 小文件 | `status=done`、磁盘 43500 B、**sha256 与源逐字相同** |

**探针 `work/probe-downloads.ps1`（14 条）**：

```
PASS panel-opened :: open=True
PASS download-started :: status=running received=2097152 total=25165824
PASS bytes-on-disk :: disk=25165824 received=2097152 preallocated=True
PASS pause-button-offered :: btns=pause,cancel,remove
PASS pause-reached-engine :: status=paused
PASS pause-stops-bytes :: paused=3145728/25165824 later=3145728/25165824
PASS resume-button-offered :: btns=resume,cancel,remove
PASS resume-grows-bytes :: before=3145728 after=4718592
PASS cancel-reached-engine :: status=canceled
PASS cancel-removes-partial :: exists=False
PASS remove-drops-row :: count=0 rows=0
PASS small-file-done :: status=done disk=43500 expected=43500
PASS small-file-hash :: e30755c47875ae827201db30c23532542b4dbe6f284ca37be9e6908f326124f6
DOWNLOADS-PASS
```

探针里的本地服务器是**真的按 Range 应答**：`bytes=start-end` → 206 + `content-range`，每 64 KB 停 150 ms，所以「暂停」一定落在传输中间，而不是落在一个已经传完的文件上。

两处口径要写清楚，否则会误判：

- **磁盘大小不是进度**。引擎为了分段写会先把文件 `truncate` 到全长，所以 `received=2 MB` 时文件已经是 25,165,824 B。断言写成 `diskBytes -ge received` 并同时打印 `preallocated=True`，而不是拿文件大小当下载量。
- **续传不会换名**。第一次跑时 Downloads 目录里还留着上一次的 `blob.bin`，探针这次拿到的是 `blob (2).bin`——这正是引擎 `uniquePath` 的预期行为（同名不覆盖），但取消后它删的也是自己那一个文件。

契约新增第 43 节 19 条：探针存在且可开关、`downloadsProbe` 有自己的报告槽、服务器真应答 206 + content-range、150 ms 滴灌、面板输入框与真实行按钮、磁盘 stat 与 sha256 证据、`viewer.download` 转发到 `downloadCommand`、`mgr.pause/resume` 按 id 分发、Chromium 的 `will-download` 被改道进内置引擎、脚本逐条断言 → **SELFTEST PASS pass=429 fail=0**。

## 四·C-25、集锦能改名：存下来的名字不该是一次性的

集锦页原来每行只有两个按钮：「打开」和「删除」。名字在保存那一刻由时间戳生成（`2026/11/15 19:41:21`），之后没有任何入口能改——存了十个窗口，面对的就是十行时间戳。这一轮补上改名，并且证明**名字写进了存储、刷新之后还在**。

| 用户动作 | 回读证据（探针读 localStorage 与重绘后的行） |
| --- | --- |
| 开两个页面，点「保存当前窗口」 | 存储里 1 条集锦、`tabs=2`、列表出现 1 行 |
| 点这一行的「改名」 | 标题原地换成输入框，初值就是原来的名字 |
| 输入 `Probe Collection` 按回车 | 存储里 `names=Probe Collection`、行标题同步、API 读到同一个名字 |
| 重新加载窗口再打开集锦页 | 存储里仍是 `Probe Collection`，行标题仍是它 |
| 改成全空格按回车 | 名字保持 `Probe Collection`，提示「名字不能为空」 |
| 点「删除」 | 存储清零、行消失 |

**探针 `work/probe-collections.ps1`（15 条）**：

```
PASS save-created-one :: count=1 names=2026/11/15 19:41:45
PASS save-captured-two-tabs :: tabs=2
PASS save-painted-a-row :: rows=1
PASS rename-button-opens-editor :: editing=True value=2026/11/15 19:41:45
PASS editor-starts-with-saved-name :: value=2026/11/15 19:41:45
PASS rename-wrote-storage :: names=Probe Collection
PASS rename-repainted-row :: titles=Probe Collection
PASS rename-visible-through-api :: api=Probe Collection
PASS rename-survives-reload :: names=Probe Collection
PASS reload-row-shows-new-name :: rows=2 titles=Probe Collection|Probe Collection
PASS empty-name-rejected :: names=Probe Collection
PASS empty-name-explains-why :: toast=名字不能为空
PASS delete-empties-storage :: count=0
PASS delete-removes-row :: rows=0
COLLECTIONS-PASS
```

两处值得记下的口径：

- **探针第一版自己错了**。它把集锦页开在 `current`，而当前活动标签正是第二个页面，于是集锦页把那个页面顶掉了——保存下来只有 1 个标签页。产品的行为是对的（current 就是替换当前标签），断言错了；改成 `newTab` 后 `tabs=2`。
- **重载后行数是 2**。窗口重载会把两个集锦标签页都恢复出来，两行都指向同一条集锦（存储里只有 1 条，断言先读存储再读第一行）。这是标签页恢复的既有行为，不是重复保存。

契约新增第 44 节 22 条：核心 `renameCollection(id, name)` 写库、空名返回 null、coreApi 与 parts 两处可达、`data-col-rename` / `data-col-input` 的原地编辑器、回车提交 / Esc 放弃、空名提示、双语 key、`.internal-input` 样式、探针开关与报告槽、以及「重载后还在」这条断言 → **SELFTEST PASS pass=450 fail=0**。

## 四·C-26、历史记录能删单条：不该为了抹掉一条而清空全部

历史页原来只有一个「清空历史」。想删掉其中一条，只能连另外几百条一起删——这是一个用户**点得到、却只能付出过高代价**的入口。这一轮给每一行加了自己的移除按钮，并且证明**只掉一条、其余不动**。

| 用户动作 | 回读证据（探针读 store 与重绘后的行） |
| --- | --- |
| 开两个页面，进历史页 | `history_entries=2`、`history_page rows=2` |
| 点第一行的「移除这条」 | `clicked=True before=2 after=1 rows=1` |
| 其余条目 | 仍留在 store 与列表里（只掉一条） |

**探针 `work/probe-internal.ps1`（在原 10 条输出上追加一行）**：

```
history_entries=2
history_page rows=2 title=历史记录 count=2 条
history_delete clicked=True before=2 after=1 rows=1
INTERNAL-PAGES PASS
```

实现上只做一件事：核心 `removeHistoryEntry(url, ts)` 按 url + 时间戳定位、用 `splice` **就地**删（不重新赋值数组，否则零件里捕获的引用会变旧——这正是之前 `historyLog` 那次缺陷的同一类陷阱），写回 `HISTORY_KEY` 并重绘历史标签页。行按钮复用已有的 `internalRow` 动作位，搜索过滤词保持当前输入（`paint(needle)`）。

契约新增第 45 节 15 条：函数存在、`splice` 就地删除、coreApi 可达、pages 绑定、`actionLabel: t("hist.remove")`、`h.url/h.ts` 精确定位、双语 key、探针的 `state.historyDelete` 与「恰好少一条」断言 → **SELFTEST PASS pass=465 fail=0**。

### 四·C-27、依赖与逆向产物展开为代码：能运行，也要能读（2026-11-15）

用户的原话是「展开所有需要逆向和依赖库作为代码」。此前仓库里有两处"能运行但读不出意图"的代码：

- `work/webview2/ui/assets/vendor/highlight/hljs.bundle.js`：1,550,708 B 的压缩文本，阅读器的语法高亮全靠它，但没人能读、能审、能改；
- `InfinityPackageManager/InfinityPackageManager/bundle.js`：331,970 B 的 esbuild 输出，`package.json` 里写着 `main: src/index.js`、`bin: bin/ipm.js`，而这两个目录**从未入库**——整个包管理器只剩一个压缩产物。

现在两处都恢复成源码，且是**机械展开**，不是照着重写：

| 产物 | 展开前 | 现在 | 工具 |
| --- | --- | --- | --- |
| highlight.js | `hljs.bundle.js` 1,550,708 B | `src/` 389 文件 / 60,222 行 + `hljs.readable.js` 1,538,729 B / 59,042 行 | `node work/vendor-expand.mjs` |
| marked | 只有 `marked.umd.js` 构建产物 | `src/` 11 个原始 TypeScript / 2,456 行（从 sourcemap 的 sourcesContent 还原） | 同上 |
| InfinityPackageManager | `bundle.js` 331,970 B | `src/` 34 模块 + `bin/ipm.js` + `src/vendor/fzstd/index.js`，37 文件 / 10,029 行 / 325,314 B | `node work/ipm-expand.mjs` |

两个工具都自带"出厂自检"，不靠人眼：

```
bundle-ok languages=192 valueLen=79          # 生成的 hljs bundle 在 node 里真高亮了一次
hljs src files=389 lines=60222
hljs readable bundle lines=59042 bytes=1538729
marked src files=11 lines=2456
VENDOR-EXPAND OK
```

IPM 的等价性是**逐字节**证明的——同一个 `IPM_ROOT` 下：

```
bundleLines=50 expandedLines=50
HELP-IDENTICAL-WITH-ROOT
set-list identical lines=12
```

这里踩到一个必须写下来的坑：`src/config.js` 的 `detectRoot()` 在"以 node 运行"时返回 `path.resolve(__dirname, "..")`。bundle 躺在包根，于是它的 ROOT 多上一层，直接 `node bundle.js help` 打出的是未翻译的 key（`helpTitle`）；展开后的 `src/config.js` 深一层，ROOT 才是包根，打出的是中文标题。**这不是行为差异**，钉住 `IPM_ROOT` 后两者完全相同——等价性验证的口径必须是同一个 ROOT。

真窗口里的等价性由阅读器探针给出：`READER-PASS 21/21`，`source-highlighted hljsSpans=17`、`code-highlighted hljsSpans=9`、`meta=346 B · 19 行 · markdown`，与压缩包时代的基线逐条一致。

保持二进制的条目也逐条登记了理由（CEF 的 7 份 `libcef.dll` 各 276 MB、423 MB 的 CEF 归档、`ipm.exe` 这个 Node SEA 载体、`aria2c.exe`、Electron payload、安装包、`ipm.blob`）：判断口径是**只展开"以代码形式发布但被压掉可读性"的东西**，运行时与安装包不进源码树。清单与复现命令在 `docs/DEPENDENCIES.md`。

契约新增第 47、48 节共 30 条（可读文件在位、压缩产物不再被引用、生成器的自检存在、IPM 模块名与入口首行保留）→ **SELFTEST PASS pass=493 fail=0**。

### 四·C-28、关掉的标签页能按原顺序捡回来（2026-11-15）

Ctrl+Shift+T 在菜单里一直印着，但此前按下什么也不会发生——关闭按钮直接把 URL 丢掉了。现在它是一条真链路：

| 用户动作 | 实现 | 回读证据（`work/probe-reopen.ps1`） |
| --- | --- | --- |
| 点标签上的 × | `closeTab` 把 `{url, title}` 压进 `closedStack`（上限 12，超出丢最旧） | `closing-remembers-one count=3 closed=…/gamma.html` |
| Ctrl+Shift+T | `reopenClosedTab()` 弹栈 → `openUrl(url, "newTab")` → 恢复标题 → toast | `shortcut-brings-tab-back count=3 active=…/beta.html` |
| 再按一次 | 同一函数，取下一个（最近关闭优先） | `second-press-restores-older count=4 toast=已重新打开：Gamma Sheet` |
| 菜单「重新打开关闭的标签页」 | `case "reopen-tab"` 走同一个函数 | `menu-row-reopens menu=ok count=4` |
| 栈空时按下 | `toast(t("tab.noClosed"))`，不假装成功 | `empty-stack-says-empty toast=没有可重新打开的标签页` |

探针全程走用户路径：关闭一律点标签条上真实的 `.tab-close`，重开一律派发真的 `KeyboardEvent`（断言 `defaultPrevented=True`，证明这个键是被产品接住的，不是浏览器吞掉的）或点菜单行。栈的容量用 13 个廉价内页标签压出来：

```
PASS cap-closed-thirteen clicked=13 ids=13
PASS cap-keeps-twelve closed=12 max=12
REOPEN-PASS
```

两条口径值得记下来：

- **最近关闭的先回来**。两次关闭 gamma→beta 后，第一次重开回到 beta，第二次才是 gamma（探针 `most-recent-closed-first` 断言的就是这个顺序）。
- **文档标签不进这个栈**。阅读器打开的 `doc` 标签重开需要重新读盘，语义不同，所以 `closeTab` 里 `if (tab.kind !== "doc")` 明确排除——探针与契约都钉了这一条。

顺带修掉一个探针自身的坑：`.ps1` 里的中文断言必须让文件带 **UTF-8 BOM**，否则 PowerShell 5.1 按 ANSI 读会把 `已重新打开` 读成乱码，两条断言假红（`shortcut-says-so` / `empty-stack-says-empty`）——加 BOM 后立刻转绿，产品代码一行未改。

契约新增第 46 节 34 条（栈与上限、doc 排除、快捷键与菜单分支、双语三键、探针与脚本的断言串）→ **SELFTEST PASS pass=525 fail=0**。

## 五、无窗口验收（硬约束）

用户要求「什么窗口都不要弹，CMD 和报错窗口都不要弹」，因此**所有验收都不启动 GUI**：

- 界面用无窗口服务面验证：`node <install>/resources/app/src/cli.js 7799` 起 Studio 服务，再走 HTTP；
- 安装器 `/S` + `windowsHide`，`Start-Process` 一律 `-WindowStyle Hidden`；
- 需要像素证据时用 `PrintWindow(PW_RENDERFULLCONTENT)` 抓**已存在**窗口，不新开、不抢焦点；
- Electron 主进程装崩溃日志守卫（`uncaughtException` / `unhandledRejection` 只写 `userData/crash.log`，不弹原生框）；
- 并行下载首个分片失败即 abort 其余分片，避免 `Promise.all` 之后仍有 rejection 逃逸成崩溃框。

守卫与规矩见 `docs/NO-WINDOWS.md`，扫描脚本 `node work/check-hidden-windows.mjs`（当前 `HIDDEN-WINDOWS PASS files=149 problems=0`）。

## 六、已知问题

- GitHub 资产下载在本机被限速（实测单流 10 s 内 0 字节、Node 单流约 16 KiB/s），80 MB 的安装包可能很久；Studio 侧已用 8 路 Range 并发缓解，但仍没有镜像，链路本身仍在 GitHub。
- 本地验证码可被点阵模板匹配破解（验收脚本自己就是这么过的）。
- 外部网页走系统代理/直连，取决于本机网络；被墙的站点会在标签里显示 error 过渡页而不是空白。
- 落地页/验证页/下载门三个域名都在 Cloudflare 与 GitHub 免费层上，没有自定义域名。

## 七、相关文件

- `work/_org-pages/index.html`（落地页，publish.mjs 推 GitHub Pages）
- `work/verify-gate/index.html`（验证页，部署到 infinity-verify）
- 无窗口测试：`work/test-studio-clean.mjs`（空 root 起服务，断言 inventory 全 0、plan 全 missing 且 blocking、install 409 且不落盘、suite/apps/health 仍可用）→ **STUDIO-CLEAN PASS 13/13**；`work/test-remote-download.mjs` → **PASS 17/17**（含「目录保留 mirror」「死端口回落镜像」）；`work/test-server-page.mjs` → **SERVER-PAGE PASS 11/11**；`work/check-hidden-windows.mjs` → **PASS files=150 problems=0**；
- `work/pages-gate/index.html` + `work/pages-gate/functions/{api/catalog.js,api/verify.js,dl/[asset].js,cdn/[asset].js,_lib/{ticket.js,captcha.js,assets.js}}`（下载门；`_lib/assets.js` 是唯一资产表，改版本只改这一处）
- `InfinityStudio/src/remote.js`、`InfinityStudio/src/page.js`、`InfinityStudio/src/server.js`（Studio 侧目录/下载/安装）
- `tools/publish-electron.mjs`（GitHub Release 上传，node:https 流式 + 显式 content-length）
- `work/qa-local-gate.mjs`、`work/qa-studio-remote.{mjs,ps1}`、`work/qa-studio-probe.ps1`、`work/qa-studio-uninstall.ps1`（验收）
- `work/test-remote-download.mjs`（并行分片下载单测：Range 主机 / 无 Range 回落 / 坏哈希，13 条断言）
- `work/qa-studio-headless.{ps1,mjs}`（无窗口端到端：静默安装 → cli 服务 → 在线装 Server → 卸载）
- `work/check-hidden-windows.mjs`、`work/patch-windowstyle.mjs`、`docs/NO-WINDOWS.md`（无窗口守卫）

## 2026-12-05 变更（v1.0pre8 终包轮）

- **五件 setup 全量重打并全签名**：Studio 83,791,456 B (`2c48566c…`)、Server 83,756,080 B (`bfd0755a…`)、Cloud 85,136,712 B (`0a3277fa…`)、Package Manager 84,953,816 B (`96ef4c5e…`)、Toolbox 84,962,768 B (`37f6735f…`)；signer=CN=Infinity.Inc, O=Infinity.Inc, C=CN 全 Valid（安装器 + 载荷内每个 .exe/.dll，work/sign-payload.mjs 递归签）。
- **发布位置**：五包在 `v1.0.0-pre8` 活动 tag 内原位替换（m16716：不覆盖历史 tag）。组件三包在 Infinity-Studio release 与各自子仓库均持同名同字节；`SHA256SUMS.txt`（1,760 B，`c80d8b30…`）与分离签名 `.sig`（3,141 B，SignedCms 自验 OK）、`release-assets.json` 同步重传（`work/_upload-pre8-all.mjs`）。
- **stale 修复**：曾发现 Infinity-Studio release 侧 4 条 + Infinity-Server 侧 1 条为 electron 前旧壳字节，`work/_upload-fix-stale.mjs` 原位替换 5/5 digest=match。
- **门面刷新**：`_lib/assets.js` 五组 size/sha 对齐实测值；`/api/catalog` updated=2026-12-05T03:15:00Z；两门重部署（downloads `e07bf697`、verify `e70f9213`）。
- **QA**：catalog 200 新值；`?dev=1`+`x-dev-token` 无头 403 → 有头 302 → follow 200；`/cdn` HEAD 200 五资产 Content-Length 与新包逐一对齐且带 `Content-Disposition: attachment; filename="<真实名>.exe"`；`/api/verify` 404（验证码链已删）。
- **安装器自缓存**：安装首步自复制到 `%ProgramFiles%\Infinity\Installer\<name>`（RequestExecutionLevel admin + `CopyFiles /SILENT`），卸载 `RMDir /r`；端到端 PASS（缓存副本与安装包 byte-identical，日志 `work/_install-cache-cleanup.log`）。
