# 产品形态规格（m17434，2026-12-05 14:40）

## 1. Studio = Installer（安装器）
- Studio 直接安装的是 **Installer 本体**，不是完整应用。
- 之后通过 Installer **添加、安装、更改或修复组件和 Studio 各个版本**。
- 即：组件 = 各 Studio 版本/子模块，由 Installer 统一管理（对应向导规格的组件页 + 重装/修复/卸载三分支，task-6 正在实现）。
- 与既有自缓存（%ProgramFiles%\Infinity\Installer\<name>，m16512）一致：Installer 落地后成为组件管理中枢。

## 2. Server = 系统（Linux 发行版，VMWare 手动测试）
- Server 是**操作系统**，用户在 VMware 中测试。
- 五个构建基底（只能安装**一种**模式/变体，单选）：

| 模式名 | 基底 |
|---|---|
| Max | RHEL-10.3 |
| Ultra | openSUSE Leap-16.0 |
| Pro | Fedora Server |
| Default | Ubuntu 26.10 |
| Mini | alpine-standard-3.24.2 |

- **Server 是在线安装，没有离线安装**：安装过程从网络拉包，不提供离线镜像/离线介质。

## 3. 约束沿用
- 安装方式单选（仅我 / 所有用户）与变体单选互不冲突：变体页单选，方式页单选。
- 静默 /S 契约（$LOCALAPPDATA、task-5 验收）不变。
