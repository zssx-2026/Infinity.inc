## 2026-11-15 关掉的标签页能按原顺序捡回来（REOPEN）

- [x] 动机：菜单里一直印着「重新打开关闭的标签页 Ctrl+Shift+T」，但 `closeTab` 直接丢弃 URL，按下毫无反应——又是一个"画在界面上、没有证据"的承诺。
- [x] `work/webview2/ui/assets/js/shell.js`：`var closedStack = [];` / `var CLOSED_MAX = 12;`；`closeTab` 内 `if (tab.kind !== "doc") { closedStack.push({ url: tab.url, title: tab.title }); if (closedStack.length > CLOSED_MAX) { closedStack.shift(); } }`（文档标签重开需重新读盘，语义不同，明确排除）。
- [x] `function reopenClosedTab()`：空栈 `toast(t("tab.noClosed"))` 返回 null；否则 `var tb = openUrl(last.url, "newTab");` + 恢复 `title` + `toast(t("tab.reopened", { title: … }))`。
- [x] 三条入口共用同一个函数：键位 `if (ctrl && e.shiftKey && (key === "T" || key === "t"))`、`menuAction` 的 `case "reopen-tab"`、`window.__InfinityShell` 的 `reopen:` / `closed: { list, max }`（探针读栈但不改栈）。
- [x] `work/webview2/ui/index.html` 菜单新增 `data-action="reopen-tab"`（Ctrl+Shift+T），`i18n.js` 双语三键（`menu.reopenTab` / `tab.reopened` / `tab.noClosed`）。
- [x] 新探针 `probeReopen`（`shell/main.js`，`INFINITY_SHELL_PROBE_REOPEN`，报告槽 `info.reopenProbe`）：本地 http 三页 alpha/beta/gamma，关闭一律点 `.tab-close`，重开一律派发真 `KeyboardEvent` 或点菜单行，每步回读 `state.tabs` + `closed.list()` + `.toast` 文本。
- [x] `work/probe-reopen.ps1`（16 条，profile `probe-reopen-profile`）→ **REOPEN-PASS 16/16**：`stack-starts-empty closed=0 max=12`、`three-tabs-open count=4 nodes=4`、`closing-remembers-one count=3 closed=…gamma`、`closing-remembers-order closed=gamma,beta`、`shortcut-not-swallowed defaultPrevented=True`、`shortcut-brings-tab-back count=3 active=…beta`、`most-recent-closed-first`、`shortcut-restores-title title=Beta Notes`、`shortcut-says-so toast=已重新打开：Beta Notes`、`second-press-restores-older count=4`、`menu-row-reopens count=4`、`empty-stack-says-empty toast=没有可重新打开的标签页`、`cap-closed-thirteen clicked=13`、`cap-keeps-twelve closed=12 max=12`。
- [x] 探针自纠：初版把"当前标签数"写死成 3，实际初始就有 1 个 about:home（4 个）→ 断言改成相对增量（`$ini.count + 3` 等）；两次关闭后最近的是 beta 而非 gamma（LIFO），断言改成 `most-recent-closed-first` 并打印真实顺序。
- [x] 真坑：`.ps1` 里含中文断言必须带 UTF-8 BOM，否则 PowerShell 5.1 按 ANSI 读导致两条断言假红；加 BOM 后转绿，产品代码未改。
- [x] 契约新增第 46 节 34 条 → **SELFTEST PASS pass=525 fail=0**。
- [x] 文档 `docs/DOWNLOADS-v1.0pre8.md` 新增四·C-28（控件-回读表、探针原文、LIFO 与 doc 排除两条口径、BOM 坑）。
- [ ] 第十八次重打包（含可读 bundle + 集锦改名 + 历史删单条 + 重开标签页）→ 重发 → 部署 → 安装态 QA。

