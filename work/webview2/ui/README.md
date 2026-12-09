# InfinityViewer UI（shell chrome）

InfinityViewer 窗口外壳的界面源码。Electron 壳（`shell/build.mjs`）与 WebView2
打包（`cpp/tools/package.mjs`，`INC_SHELL=webview2`）都从这里取 `ui/` 目录，
原样放进产物的 `resources/app/ui`（Electron）或安装目录的 `ui/`（WebView2）。

## 结构

```
ui/
  index.html            主页面（预渲染脚本：主题/语言/宿主强制在首绘前生效）
  newtab.html           新标签页
  assets/css/shell.css  全部样式
  assets/js/i18n.js     zh-CN（默认）/ en-US 文案字典
  assets/js/icons.js    图标
  assets/js/shell.js    外壳逻辑（标签、菜单、地址栏、宿主桥）
  assets/js/parts/      分块：anim / dialogs / downloads / pages / playzone / reader
  assets/vendor/        第三方：highlight.js、marked（含各自 LICENSE/README）
```

## 宿主桥协议

`shell.js` 是普通经典脚本（无构建步骤、无 ES 模块，`file://` 安全），按以下
顺序探测宿主，并把帧发回宿主：

1. `window.__INFINITY_HOST__.postMessage(frame)` —— 自定义桥（CEF / 原生）
2. `window.chrome.webview.postMessage(frame)` —— WebView2
3. `window.parent.postMessage(frame, "*")` —— iframe 宿主 + `window.postMessage`
4. 演示模式 —— 内置演示宿主 + `<iframe>`

UI 发出的帧（`shell.*`）：`shell.ready`、`shell.open`、`shell.navigate`、
`shell.command`、`shell.search`、`shell.content-rect`、`shell.openfile`、
`shell.readfile`、`shell.copy`、`shell.window`。

宿主回发的帧（`host.*`）：`host.info`、`host.apps`、`host.app`、`host.doc`、
`host.copy`、`host.tab`、`host.tab-update`、`host.close-tab`、`host.activate-tab`、
`host.theme`、`host.locale`、`host.navigate`、`host.favorite-list`、`host.config`、
`host.command-result`、`host.search-result`、`host.session-restore`、`host.playzone`、
`host.download`、`host.devtools`、`host.unsupported`、`host.openExternal`。

## 约定

- 本目录是**源码**，不是产物：`shell/build/` 与 `cpp/build/installer-stage/`
  里的 `ui/` 都是构建时复制出来的副本，改界面只改这里。
- `shell.js` 顶部 `VERSION` 必须与 `shell/package.json` 保持一致（关于框与
  菜单会打印它）。
- 文案改动同时更新 `i18n.js` 的 zh-CN 与 en-US 两个字典；键缺失时界面回退
  到 en-US。
- 第三方 vendor 目录（highlight、marked）保持上游原样，升级时连同其
  LICENSE/README 一起替换。