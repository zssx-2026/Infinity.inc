# Infinity 工作进度（2026-12-13 续跑记录）

## 快照 2026-12-17 · MediaCraft 音视频与组件中心

- **MediaCraft**：音频片段自动落 A1 轨并在导入时用 `decodeAudioData` 解出峰值数组，时间线按片段入点/时长绘制真实波形；播放引擎把音频元素纳入同步（seek/播放/暂停/音量），视频取消静音；每片段新增淡入/淡出（参与合成 alpha，字幕同样生效）；SRT 字幕真实解析生成 v2 字幕片段并可导出合法 SRT；导出 WebM 时把音频元素接入 `MediaStreamDestination` 与画布流混录；新增「打开项目」（.is-mcp）与媒体池/预览区拖放导入。
- **组件中心（installer）**：删除随机进度的假安装，改为真实探测——内置组件为启用/停用（同一份 `studio.installed.v1` 状态），运行环境（Edge / WebView2 / Node / Python / GCC / Git / VirtualBox）版本全部来自 `proc:run` 实时输出，缺失时给出官网下载入口。
- `app.js` 暴露 `window.studioInstalled / persistStudioInstalled / renderStudioShell / studioInstallComponent` 供组件中心复用。

> 记录人：Infinity Main（EasyAgent 项目内的 Agent 身份，`agt_965305b8dcc7`）
> 工作目录：`D:\dev\DeepSeekHarnessWorkspace\Infinity.inc`
> 远端：GitHub `zssx-2026/Infinity.inc`（`8f2f88d`）、Gitee `zssx2026/Infinity.inc`（同提交）

## 快照 2026-12-18 · 工作区级编辑器能力、会话持久化与安装健壮性

- **CodeCraft**：新增工作区索引（跨文件搜索、大小写/整词/正则、命中分组与跳转）、全部替换直接写盘；`F12` 跳转定义、`F2` 重命名符号（可扩展到整个工作区）。实测：`addLedger` 命中 5 处（math.js 2 / report.js 3），全部替换后两个文件 5 处全部更新。
- **WebViewer**：下载目录设置，设一次后所有下载直接落盘（不再每次弹框）；`从地址下载…` 入口；文件名推导（无路径时用主机名 + .html）。实测 `https://example.com/` 落盘 `example.com.html`（577 字节，内容为真实 HTML）。
- **PaintCraft**：选区复制 / 粘贴为新图层 / 裁剪到选区（Ctrl+C/V/X/D/J）。实测裁剪后画布从 1280×800 变为 300×200，粘贴后图层数 1→2。
- **主界面**：会话持久化——项目、工作标签、分屏状态与激活项重启后恢复（实测两次重载后仍是 2 个项目、OfficeCraft 标签在位）。
- **健壮性修复**：组件挂载原来只靠 `requestAnimationFrame`，窗口不重绘时（最小化/被遮挡）组件永远不挂载；改为 rAF + 80ms 兜底并检查节点是否仍在文档中。七个组件经启动器流程冒烟测试全部正常挂载、无运行时异常。

## 快照 2026-12-18 晚 · VMCraft 转向 VMware 体系

- **放弃 VirtualBox**：VMCraft 不再依赖 VBoxManage。
- **VMware Workstation（本地）**：通过 `vmrun` 驱动——`list` 取运行中虚拟机、`.vmx` 清单扫描与手动添加、启动/关机/挂起/重启/控制台窗口、`listSnapshots`/`snapshot`/`revertToSnapshot`/`deleteSnapshot`、`listSharedFolders`/`addSharedFolder`。实测（vmrun 桩）：识别、清单、快照列表 `base/before-update` 全部正确。
- **VMware ESXi / vCenter（远程）**：主进程新增 `esx:request`（Node https，自签证书可跳过校验），渲染进程走 vSphere API：`POST /api/session` 登录、`GET /api/vcenter/vm` 列表与电源状态、`POST /api/vcenter/vm/{id}/power?action=start|stop|suspend|reset`；快照走 vim25 SOAP（`/sdk` + `Login`/`CreateSnapshot_Task`/`RetrievePropertiesEx`）。用本地 HTTPS 模拟 vSphere 实测：登录拿到会话、列出 `prod-web-01`/`db-primary`、对关机机执行 start 后状态翻转为运行中。
- **proc:run 引号修复**：带引号路径的命令之前会失败（内层引号被 shell 吃掉），改为写入临时批处理执行；这一条同时修好了所有“路径含空格”的运行/工具调用。

## 一、门户站点（portal）

### 1.1 登录体系统一为 Infinity OAuth

- 产品端（Mail / Studio / InfinityAI / Arc / InfinityOS）不再提供用户名密码表单，登录第 2 步直接发起 SSO：
  - Node 部署：`GET /api/oauth/infinity/start?product=<p>&redirect=<路径>` → 授权页 → `POST /api/oauth/infinity/decision` → `GET /api/oauth/infinity/callback` → 写产品会话 → 302 回目标页。
  - 静态站（GitHub Pages / Cloudflare Pages）：`POST /api/auth/sso`，利用同浏览器内的 Infinity 会话建立产品会话。
- 新增 `store.ensureLinkedAccount(sourceNs, username, targetNs)`：首次登录按需在产品命名空间建立无密码账号（`provider: infinity`，记录 `sso` 来源）。
- 产品注册页统一跳转到 Infinity 注册；第三方（GitHub / Discord / Microsoft）降级为账号内身份关联。

### 1.2 OAuth 应用（本站作为提供方）两端对齐

- Node 与静态站都实现了：`GET/POST /api/oauth/apps`、`/apps/rotate`、`/apps/delete`、`GET /api/oauth/authorize`、`POST /api/oauth/authorize/decision`、`POST /api/oauth/token`、`GET /api/oauth/userinfo`。
- 授权码一次性、`redirect_uri` 白名单、`client_secret` 加盐哈希、令牌 1 小时过期、每账号最多 10 个应用。
- 静态构建补了 `/oauth/authorize`、`/oauth/demo` 路由（此前 Pages 上是 404，导致「OAuth 打开的是 Trae Site」）。

### 1.3 AI 上游接口（真实模型）

- Node：`GET/POST /api/ai/upstream`（按用户保存 base_url / 密钥 / 默认模型，密钥只存不回传）、`POST /api/ai/relay`（OpenAI 兼容，SSE 转发、可中断、按 token 计数）。
- 静态站：同一套接口，密钥「留空保持不变」，非法地址 422。
- 对话页改为流式消费，控制台设置卡支持「服务端托管」状态。
- 修掉真缺陷：静态站 fetch 拦截只看路径不看域名，任何路径含 `/v1/chat/completions` 的上游都会被内置引擎吃掉 → 改为同源才拦截。

### 1.4 Arc Cloud 控制台可建实例

- `GET/POST /api/arc/instances`、`DELETE /api/arc/instances/:id`、`POST /api/arc/instances/:id/rotate`。
- 服务与区域校验、重名 409、每账号上限 20、密钥 `arcsk_` 前缀、轮换记录 `rotated_at`。

### 1.5 部署与发布

- 新增 `.github/workflows/pages.yml`：推 main 自动构建静态站并发 GitHub Pages；已启用 Pages：`https://zssx-2026.github.io/Infinity.inc/`。
- 子路径部署支持：`export-static.mjs` 接受基路径参数，资源引用按目录深度改相对路径并注入 `window.__BASE_PATH__`；`core.js` 的路由、站内链接、状态栏统一带前缀。
- Cloudflare Pages：`infinity-portal` 项目，`https://infinity-portal-bfe.pages.dev`（主域，无子路径）。
- Trae Site 依赖全部移除（代码里 traesite 引用为 0）。

### 1.6 版本

`3.3.65` 产品登录统一 Infinity OAuth → `3.3.66` Arc 实例与文案收敛 → `3.3.67` 静态站仓库/对话不再依赖服务端。

## 二、桌面端 Infinity Studio（`studio/`）

新建 Electron 运行时，按「浏览器式主界面 + 组件安装 + REA 逆向」的要求实现：

- **主界面**：项目标签页（一个项目一个标签）→ 项目内多个工作标签页 → 分屏（同一项目左右两栏）。
- **组件安装中心**：11 个组件 / 6 个分组，显示体积（500 MB–4.2 GB）与在线安装，带进度、卸载、检查更新、已安装体积统计；未安装的组件在打开时被拦截。
- **REA 组件**：
  - CodeCraft（REA: VSCode）：活动栏、资源管理器、标签页、highlight.js 语法高亮、命令面板 `Ctrl+Shift+P`、快速打开 `Ctrl+P`、状态栏。
  - WebViewer（REA: Edge / Chrome）：多标签、地址栏、前进后退刷新、书签、历史、下载面板、`Ctrl+T/W/L`。
  - Visual Studio 工作站：解决方案树（3 个项目）、属性面板、生成/启动、输出/错误列表/终端三个底部面板。
  - HBuilderX：项目管理器、uni-app 编译与发行控制台。
  - 下载管理器（REA: IDM）：任务队列与进度。
  - VirtualBox / VMware / Sandboxie：虚拟机与沙盘列表，新建、启停，状态落本地。
  - ResolveCraft（REA: DaVinci Resolve 21）：媒体池、预览、时间线切片、检查器（缩放/音量）、交付。
  - ArtCraft：图层列表与画布绘制、导出 PNG。
  - Infinity Office（REA: WPS / Microsoft 365 / LibreOffice）：功能区（开始/插入/页面布局/审阅/视图），加粗、标题、对齐、列表、插入图片/表格/链接、批注与高亮；文档/表格/演示三种模式。

## 三、仓库备份（`zssx-2026/backup`）

- `workspace-backup-full` release：**26 个分卷、1.41 GB**，与本地逐卷尺寸一致；`_bundles-manifest.json` 重新生成上传（4.15 MB）。
- 打包器修复：tar 列表由 CP936 改回 UTF-8（中文名 stat 失败）；同名资产 422 的重传流程改成「先删旧资产再传」，另加 `work/_upload-bundles.mjs`、`work/_replace-bundle.mjs`。

## 四、工作区瘦身

- `.git` 538 MB → **46 MB**（`git gc --prune=now`）。
- 删除可重建的 `cpp/build/installer-stage`、`portable-stage`（约 1.65 GB）。
- 对 `cpp/release`、`shell/build`、`work`、`InfinityServer`、`InfinityStudio`、`infinity-os` 开 NTFS 透明压缩；整体 8.0 GB → **6.4 GB**。
- 留下 `work/compact-workspace.ps1`，随时可重复执行。

## 五、验证记录（均为实际运行）

| 项目 | 结果 |
| --- | --- |
| 静态构建 | 194 路由 / 231 文件 |
| `verify.mjs` | 53/53 → 54/54 |
| Node SSO 链路 | 13/13 |
| 静态站 SSO | 7/7 |
| 浏览器 SSO（真实 Chromium） | 7/7 |
| OAuth 应用（Node / 静态） | 11/11 · 9/9 |
| AI 上游（Node / 静态） | 17/17 · 11/11 |
| Arc 实例（Node / 静态） | 11/11 · 7/7 |
| 路由巡检 | 81 条仅剩人为构造的不存在路径 404 |
| 子路径部署 | 3/3（根页、深链、站内跳转） |
| 线上 OAuth 全流程（Cloudflare Pages） | 2/2 |

## 六、未完成 / 待办

1. `infinity-studio-craft.github.io` 组织仓库写权限被组织策略挡住（403），Pages 同步仍需有权限的令牌或 `portal/tools/publish-pages.mjs`。
2. Trae Node 部署未做（无部署入口/令牌）。
3. GitLab 令牌 401（过期或权限不符）。
4. Studio：安装中心的下载目前是进度模拟，尚未接真实下载通道；REA 深度还可继续（VS 的真实调试、Resolve 的转码、Office 的公式引擎）。

## 快照 2026-12-16 · Studio 组件深度重写

- **CodeCraft**：真实 IDE 内核。多光标（Ctrl+D 逐个选中同名符号、Alt+点击加光标、多光标同步编辑/删除）、查找替换（正则、大小写、全部替换）、大纲面板（按语言解析函数/类/方法/变量）、node --check / py_compile / gcc -fsyntax-only 真实诊断并回填行号、行号槽、自动缩进、括号配对、注释切换、移行/复制行、自定义撤销栈、真实 git status/log/commit 面板，已在真实组件流程里 CDP 验证。
- **OfficeCraft**：重建为单文件 officecraft.js。表格是真引擎：递归求值 + 环检测、递归下降公式解析、60+ 函数（SUM/AVERAGE/COUNTIF/IF/VLOOKUP/INDEX/MATCH/CONCAT/TEXT/DATE 等）、区域选择与状态栏统计、增量刷新、样式、排序、CSV 导入导出、剪贴板粘贴；文档为 A4 页面；演示支持多页与全屏放映。
- **PaintCraft**：重建为单文件 paintcraft.js。多图层（新建/复制/删除/显隐/不透明度/混合模式）、笔刷引擎（硬度渐变贴图 + 插值采样）、油漆桶洪水填充、渐变、矩形/椭圆/直线、文字、取色、矩形选区裁剪绘制、移位、8 种滤镜、缩放平移、14 步撤销栈、PNG 导出与 .is-pcp 项目。
- **VMCraft**：真实 VirtualBox 驱动（VBoxManage 检测/列表/详情/创建/启动/关机/删除/改内存）、Windows 沙盘生成 .wsb 并启动、系统镜像流式下载；移除虚构机器条目。
- 界面清理：删除 CodeCraft 覆盖编辑区的品牌欢迎层，Office 默认文档/演示改空白，不再有示例内容。
