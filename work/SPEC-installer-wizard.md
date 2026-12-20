# 安装包向导规格（m16712，2026-12-05）

## 全新安装（未检测到旧版）
1. (第一步) 语言选择：Please choose the setup language.
   [Language] 列表：English、中文（简体）、中文（繁体）、हिन्दी、Español、العربية الفصحى、Français、বাংলা、Português、Bahasa Indonesia、اردو、Русский、Deutsch、日本語、Naijá、مصرى、मराठी、Tiếng Việt、తెలుగు、Kiswahili、Hausa、Türkçe、پنجابی、Tagalog、தமிழ்、粵語、吳語
2. (第二步) 安装方式：仅为我安装 / 为这台电脑上的所有用户安装（使用管理员权限进行全新的安装）→ 下一步 取消
3. (第三步) 请同意我们的用户许可。... 我同意 取消
4. (第四步) 请选择你要安装的组件：... 下一步 取消
5. (第五步) 请选择你要安装的位置：(默认) C:Program Files... 浏览 → 下一步 取消
6. (第六步) 请选择应用程序数据要存放的位置：(默认) C:Program Data... 浏览 → 下一步 取消
7. (第七步) 安装后要执行的操作：运行[name]（复选框）/ 添加桌面快捷方式 / 添加开始菜单快捷方式 / 开机自启动 / 仅托盘（未选中开机自启动时锁定）→ 下一步 取消
8. (第八步) 确认你的需求：... 安装 取消
9. (第九步) 安装中/验证中：进度条（WIN原生UI）+ 日志；下一步（安装完成后解锁）
10. (第十步) 安装完成：点击"关闭"以关闭此安装包 → 关闭

## 检测到旧版本（旧版流程）
1. 检测到旧版本。请选择更新方式：仅为我更新 / 为这台电脑上的所有用户更新（使用管理员权限进行全新的更新）→ 下一步 取消
2. 第三步 许可 → 我同意 取消
3. 第四步 要更新的组件 → 下一步 取消
4. 第五步 更新后要执行的操作（运行[name]/桌面快捷方式/开始菜单/开机自启动/仅托盘）→ 下一步 取消
5. 第六步 确认：更新 取消
6. 第七步 更新中/验证中（进度条+日志，下一步完成解锁）
7. 第八步 更新完成 → 关闭
   注：旧版流程无位置/数据位置页。

## 检测到新版本
"检测到新版本，无需进行此安装。" → 关闭

## 检测到当前版本
- 检测到当前版本。→ 请选择安装方式：仅为我安装 / 为所有用户安装 → 下一步 取消
- 第三步：选择操作：重新安装 / 修复 / 卸载 → 下一步 取消
  - 重新安装：第四步 许可 → 第五步 组件 → 第六步 安装位置(默认 C:Program Files...) → 第七步 数据位置(默认 C:Program Data...) → 第八步 执行操作（复选框组）→ 第九步 确认（安装 取消）→ 第十步 安装中/验证中 → 第十一步 安装完成 → 关闭
  - 修复：第四步 许可 → 第五步 要安装的组件 → 第六步 要修复的组件 → 第七步 验证中/修复中（进度+日志）→ 第八步 安装完成 → 关闭
  - 卸载：确认"你确定要移除[name]及其相关的所有组件吗 / 此操作不可恢复！/ 删除应用数据（复选框）" → 卸载 取消 → 第四步 卸载中/验证中（进度+日志）→ 第五步 "[name]已从你的计算机中完全移除。" → 关闭

## 安装日志（英文为基准，其他语言自行翻译；自动换行）
- [YYYY-MM-DD hh:mm:ss] Extracting file: [path] n%（仅 >50ms 才记）
- [YYYY-MM-DD hh:mm:ss] Creating folder: [path] n%（仅 >50ms）
- [YYYY-MM-DD hh:mm:ss] Removing file: [path] n%（仅 >50ms）
- [YYYY-MM-DD hh:mm:ss] Removing folder: [path] n%（仅 >50ms）
- [YYYY-MM-DD hh:mm:ss] Writing to register table: [path] n%（仅 >50ms）
- [YYYY-MM-DD hh:mm:ss] Writing hash to register table: [filepath] [hash] n%（仅 >50ms）
- [YYYY-MM-DD hh:mm:ss] Install done.
- [YYYY-MM-DD hh:mm:ss] Uninstall done.

## 约束沿用
- 签名：所有 PE + setup 本体（m16467，sign-payload.mjs signTree）
- 自缓存：%ProgramFiles%Installer... m16512 已实现（保留）
- 静默 /S 默认 = 仅为我安装 + 旧默认目录（保住安装态 QA 契约）
- 中文为基准界面语言，其余语言自行翻译

## 修订建议（task-8 核对 m17434，2026-12-05 15:0x，只读分析产出）
1. **组件页语义收窄**：第一/三/四步「请选择你要安装的组件」正文改为「组件 = Studio 版本/子模块列表」，由 Installer 注册表驱动勾选态；首次安装默认勾选最新稳定版。
2. **首装 payload 定义**：全新安装第一包 = Installer 本体 + 勾选组件，非完整应用（Studio 直接装的是 Installer）；后续添加/更改/修复不再经 setup，经 Installer 内组件页完成。
3. **多版本并存**：组件树带版本维度（如 Studio 1.0.0-pre8 / pre9 可并存安装），「安装位置」页仅在 Installer 本体首装出现（保持第七步默认 C:Program Files）。
4. **重装/修复/卸载三分支对齐**：修复页「要修复的组件」与组件页同源；卸载改为「卸载组件 or 卸载 Installer 本体（级联列出全部已装组件）」，保留「删除应用数据（复选框）」。
5. **日志行扩充**：Installing component [name] [version] 替代/追加 Extracting file，与组件粒度一致（>50ms 计时阈值沿用）。
6. **Server 不进本 spec**：五变体（Max/Ultra/Pro/Default/Mini）与单选约束由 work/server-system/DESIGN.md（task-7）承接；若同一向导模板复用，变体单选页仅在 Server 包注入。
7. **四处对齐检查**：组件页文案须同步进 wiz-i18n 34 键表与 wizard-impl 状态机（task-6 正在实现，需通知）——默认值散多处即缺陷。
