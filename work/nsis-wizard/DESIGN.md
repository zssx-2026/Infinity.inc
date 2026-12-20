# NSIS 向导生成器设计（work/nsis-wizard/DESIGN.md）

依据：work/SPEC-installer-wizard.md（m16712）。目标：把 cpp/tools/package.mjs 内联的 5 页极简安装流换成规格的四态向导。本文件只定机制，不动 setup 生成正本；skeleton.nsi 为可编译验证件。

## 1. 四态判定（唯一真值 = 注册表）

读 `HKCU ${UNKEY} DisplayVersion`（现有卸载键，见 package.mjs:164）：
- 无键 → **fresh**（全新安装，10 步）
- 有键但不等于 ${VERSION} 且可比较为旧 → **update**（8 步：检测到旧版本）
- 有键但更高（比较失败/更高）→ **newer**（"检测到新版本，无需进行此安装。" → 关闭）
- 有键且相等 → **current**（重装/修复/卸载三选）
- 比较用 NSIS 版本比较插件? 不引插件：内联 `${VerCompare}`（NSIS 自带 VerStrComp/VerCompare 宏，`!include VerCompare.nsh` 不存在——用 LogicLib 的 `${If} ${Errors}` 配合 `VerStrComp`，或手写四段数字比较）。skeleton 中实现 numverCompare 宏：拆 '.' 四段逐段 IntCmp。

## 2. 翻页语义（已定，NSIS 官方约定）

- `Page custom creator [leave]`：creator 里 `Abort` = **跳过本页**，返回值正常继续；不 Abort = 显示页。
- 所有页预先按**最全顺序** `!insertmacro` 注册（fresh 全 10 页），creator 按状态机返回 Abort/不 Abort 决定显隐——这样 page 顺序表不需运行时重排，翻页只由状态位驱动。
- 每个 creator 先读 `$wizardState`（0=fresh,1=update,2=newer,3=current），逐页 switch：
  - newer：第 1 页（语言页）creator 里直接显示"检测到新版本…"并 Abort 到 finish？——newer 不进安装：用一条自定义页显示信息 + `SetAutoClose`，其余全 Abort。
  - update 跳过：安装位置页、数据位置页、组件页（update 流无组件页？规格有"要更新的组件"=组件页保留，跳过的是 位置/数据 两页）。
  - current：按 re_install/repair/uninstall 三子状态再跳相应页。
- 静默 `/S`：creator 函数检测 `$cmdline` 含 /S 时全部 Abort（不显示），默认值走 InstallDirRegKeyValue/默认路径 → 保住安装态 QA 契约（= user 级、$LOCALAPPDATAPrograms...）。

## 3. 27 语言

`!insertmacro MUI_LANGUAGE` 逐语言；NSIS 3.12 本机语言文件（实测 69 个 .nsh）覆盖规格清单：
English, SimpChinese, TradChinese, Hindi, Spanish, Arabic, French, Bengali(Bangla 无——NSIS 无 Bengali！), Portuguese, Indonesian, Urdu(无——NSIS 无 Urdu!), Russian, German, Japanese, Yoruba(无), Egyptian-Arabic(Masri 无——用 Arabic), Marathi(无——Hindi 近似?)...
**实测缺口**：NSIS 自带语言无 Bengali/Urdu/Yoruba/Masri/Marathi/Punjabi/Tagalog/Tamil/Cantonese/Wu → 需自定义 .nsh 语言文件（NSIS 支持 `!insertmacro MUI_LANGUAGE "Custom"` + 自带 Custom.nsh 模板）。skeleton 先验证"自定义语言文件 + MUI_INSERT"路径可行，再补缺失语言翻译。
已验证可用（本机存在）：English/SimpChinese/TradChinese/Hindi/Spanish/Arabic/French/Portuguese/Indonesian/Russian/German/Japanese/Vietnamese/Turkish/Hungarian/Italian/Korean/Thai/Polish/Czech/Dutch/Swedish 等。

## 4. 日志（8 种英文行，>50ms 才记）

- 安装节内每个 File/WriteRegStr 前 `System::Call 'kernel32::GetTickCount64()'` 记起点，结束算差 >50 才 `DetailPrint`（注：DetailPrint 进 Details 视图，规格要日志文件——用 ``LogWrite`/或自写 `LogLine` 到 $INSTDIRinstall.log，UTF-8）。
- 行格式（英文基准，其他语言由语言表提供模板）：
  `[YYYY-MM-DD hh:mm:ss] Extracting file: [path] n%`
  n% = 已完成项百分比。
- `ShowInstDetails show` 让用户可见 + 文件落盘双轨。

## 5. 目录与默认值

- 全新安装默认：位置 C:Program Files\\${PRODUCT}（all-users 模式）/ 用户模式 $LOCALAPPDATAPrograms；数据 C:ProgramData\\${PRODUCT}。
- 规格默认写死 `C:Program Files...`——但安装态 QA 契约 = $LOCALAPPDATA（InstallDir 现值）。矛盾处理：向导**默认值**用规格文案，静默 /S 默认保留现 InstallDir（QA 契约优先，已在 spec 约束节写明）。
- 数据位置写注册表 `HKCU ${UNKEY} DataDir`，卸载时按"删除应用数据"复选决定是否 RMDir /r。

## 6. 页面→现有 Section 的接线

现有 5 页流（package.mjs:192-196 注册）替换为：
```
!insertmacro MUI_PAGE_WELCOME? 无（规格从语言页开始）
Page custom langCreator        ; 1 语言
Page custom modeCreator modeLeave   ; 2 安装方式
!insertmacro MUI_PAGE_LICENSE license.txt   ; 3 许可
Page custom compCreator compLeave   ; 4 组件
MUI_PAGE_DIRECTORY? 规格是自绘位置页（含默认文案+浏览）→ 用 MUI_PAGE_DIRECTORY 通用化或 nsDialog 自绘；先用 MUI 目录页（中文默认文案与规格近似），文案差异在 phase 2 收。
Page custom dataDirCreator    ; 6 数据位置
Page custom postCreator       ; 7 安装后操作（复选框组）
Page custom confirmCreator    ; 8 确认
MUI_PAGE_INSTFILES            ; 9 安装中
Page custom doneCreator       ; 10 完成（或 MUI_PAGE_FINISH）
```
update/current 态各 creator 按状态位 Abort 跳过 1/4/5/6/7（update 保留 2/3/4/5/7(=post)/8/9/10 对应规格 8 步）。

## 7. 验收门

1. `makensis skeleton.nsi` exit=0（本机 v3.12 实测）
2. ```/S` 静默跑 skeleton → exit=0、默认路径装入
3. 四态各用注册表预置跑一遍 creator 状态机（逻辑单测在 package.mjs 侧做纯函数版）
4. 契约：静默默认路径 = 现 InstallDir（QA 不动）
