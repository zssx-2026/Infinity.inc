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

