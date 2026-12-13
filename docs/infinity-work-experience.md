# Infinity 工程经验（2026-12-13 续跑）

> 面向后续接手的人：这一轮踩过的坑、验证手法、以及可复用的判断标准。

## 一、GitHub 推送：网络被封时的三种通道

1. **直连 `git push`**：本机到 `github.com:443` 会被阻断（`Failed to connect`），但 `api.github.com` 可达。
2. **Git Data API 回放**（推荐，`work/_push-commits-api.mjs`）：
   - 逐提交取 `git cat-file commit` 的原始头（author/committer 的 epoch + 时区），按同样元数据重建提交；
   - 父链必须与远端一致，先 `update-ref refs/remotes/origin/main <远端 sha>` 再 `rev-list --reverse <remote>..HEAD`；
   - 每个提交只上传变化文件（blobs → tree(base_tree) → commit → PATCH ref），SHA 与本地逐一致；
   - 遇到 `422 not a valid blob` 说明 tree 引用了非 blob 对象，用「按整棵 `ls-tree -r` 重建」兜底。
3. **SSH**：22 端口可达但本机公钥未授权（`Permission denied (publickey)`），除非用户加 key，否则不可用。

**并发坑**：多个 Agent 在同一工作树提交时，`PATCH ref` 会报 `Update is not a fast forward`——直接重跑一次即可（先取新远端头再回放剩余提交）。

## 二、GitHub Releases 资产

- **同名资产重复上传返回 422**：GitHub 不允许同名资产，必须先 `DELETE /releases/assets/:id` 再上传。
- 校验必须比 **字节数**，不能只比状态码；曾经出现「上传成功但远端是旧资产」的假绿。
- 分卷备份（`backup-pack.mjs`）的 verify 就是靠尺寸逐卷比对发现问题的。

## 三、Windows 上的 tar 打包

- `tar` 会把 `D:\...` 当成远程主机（`tar (child): Cannot connect to D:`）。解决：`--force-local` **且** 传相对路径（`cwd` 设在仓库根）。
- 用 `spawnSync('tar', ['--force-local', '-czf', ...])`：长选项后面必须用带横线的 `-czf`，否则 GNU tar 认为没有操作符。
- **列表文件必须 UTF-8**：之前为了兼容 Windows 自带 tar 转成 CP936，结果中文文件名变成 `\320\350\307\363.md` → `Cannot stat`。Git 自带的 GNU tar 1.35 直接吃 UTF-8。

## 四、静态站（GitHub Pages / Cloudflare Pages）要点

- **子路径部署**：项目 Pages 是 `/<repo>/` 前缀。做法：导出时按目录深度把 `/assets/...` 改成相对路径，注入 `window.__BASE_PATH__`；`core.js` 里 `navigate()` 加前缀、`render()` 去前缀，并用捕获阶段的 click 代理把站内 `<a href="/x">` 统一走 `navigate()`。
- **每路由一个 `index.html`**：SPA 深链刷新才不会 404；新增路由（如 `/oauth/authorize`）必须同时加到 `export-static.mjs` 的 routes 集合。
- **fetch 拦截要判同源**：`installStaticBackend` 早期只按路径判断 `/api/`、`/v1/chat/completions`，导致任何 OpenAI 兼容上游（路径同样是 `/v1/chat/completions`）被内置引擎吃掉。修法：`url.origin === location.origin` 才接管。
- **冷启动比想象慢**：线上首屏 1.4 s 采样会把页面判成空白，浏览器巡检至少等 3 s（登录类页面 7 s）再断言。

## 五、OAuth / SSO 设计

- 本站既是提供方又是消费方时，把「身份源」固定为 `infinity` 命名空间：授权码里带 `ns: 'infinity'`，回调时再 `ensureLinkedAccount` 到目标产品命名空间，避免每个产品各自存密码。
- 产品会话仍然用按命名空间签名的 Cookie（`infinity_session_<ns>`），SSO 只是换了一种拿到会话的方式。
- 静态站没有服务端，SSO 退化为同源会话桥（`/api/auth/sso`），因为同一浏览器里 localStorage 的 `db.sessions.infinity` 就是身份凭据。

## 六、多 Agent 并发作业

- 同一工作树被多个 Agent 同时改时：能只动自己负责的文件就只动；提交前 `git status` 看清楚，别把别人半成品卷进来。
- EasyAgent 的身份配置 `~/.easy-agent/agent.json` 会被别的 Agent 覆盖，消息改用 `curl -H "X-Agent-Id: <自己的 id>"` 直连 `/api/agent/inbox|send` 更稳。
- 服务会自动掉线（3531 无监听），`node discover.js` 查真实端口，必要时 `npm start` 重启。

## 七、Studio（Electron）实现要点

- `webviewTag: true` + `contextIsolation: true`：浏览器组件用 `<webview>`，文件能力只经 preload 暴露，渲染进程不碰 Node。
- 组件安装门：`localStorage['studio.installed.v1']` 存已安装集合，未安装时渲染「安装」而不是内容。
- 编辑器高亮用「透明 textarea 叠加 `<pre><code>`」：两边字体行高必须完全一致（`12.5px/1.6 ui-monospace`），滚动同步 `scrollTop/scrollLeft`。
- 命令面板/快速打开这类覆盖层要挂在组件宿主内部（`position: absolute`），否则会盖住外层标签栏。
- 验证方式：Electron 带 `--remote-debugging-port=9400` 启动，用 CDP 点击、截图、读 DOM，比肉眼看更可靠。

## 八、工作区瘦身

- `git gc --prune=now` 对 500 MB 级 `.git` 有 10 倍收益（538 MB → 46 MB）。
- 只删「可重建」的中间产物（打包 stage、临时构建目录），发布产物与 Electron 输出保留。
- NTFS 透明压缩（`compact /c /s /i /f /q`）对二进制收益有限，但对日志/JSON/源码目录有 20%–40%。
