# Infinity Server = 系统（在线安装）设计 v1（task-7，2026-12-05）

> 依据：work/SPEC-server-studio-form.md（m17434）。Server 是操作系统，用户在 VMWare 中测试；五基底**只能安装一种模式（单选）**；**在线安装（网络拉包），无离线安装**。本任务交付设计文档，不实现构建管线。

## 1. 变体总表（五变体全部命名）

| 模式名 | alias | 基底 | 版本 | 包管理器 | 在线源（权威 mirror） | 档位 |
|---|---|---|---|---|---|---|
| Max | max | RHEL | 10.3 | dnf | subscription-manager（RHSM 在线注册） | 企业全量 |
| Ultra | ultra | openSUSE Leap | 16.0 | zypper | download.opensuse.org | 稳定长周期 |
| Pro | pro | Fedora Server | current | dnf | dl.fedoraproject.org | 前沿稳定 |
| Default | defult（用户原拼写，归一为 default） | Ubuntu | 26.10 | apt | archive.ubuntu.com | 默认推荐 |
| Mini | mini | Alpine | alpine-standard-3.24.2 | apk | dl-cdn.alpinelinux.org | 最小体积 |

命名硬规则：模式名枚举 = {Max, Ultra, Pro, Default, Mini}（大小写不敏感归一），UI 展示用模式名列，CLI 接受 alias 列。

## 2. 安装器选型

候选对比：

| 方案 | 覆盖 | 优点 | 缺点 | 结论 |
|---|---|---|---|---|
| A. 自研统一安装器（含分区/拉包） | 5/5 | 单一 UI | 自研 partitioner/文件系统风险高，违背「原生安装器为权威参考实现」准则 | 否 |
| B. 各变体原生安装器各自交互（Anaconda/YaST/subiquity/setup-alpine） | 5/5 | 原生最稳 | 四套 UI 不一致，无法做「单选一种模式」的统一入口与统一静默契约 | 否 |
| C. **统一引导层 + 每变体原生安装栈无人值守** | 5/5 | 统一单选 UI/CLI；底层走原生权威实现（kickstart/autoyast/autoinstall/apkovl），partitioner 不自研 | 需为 5 个变体各维护 1 份无人值守模板 | **选定** |

**选定 C**。分层：
- **L0 统一 bootstrap**：netboot/ISO 引导件，仅含 live 最小环境 + Infinity 选型器 + 源可达性探测，**不含目标系统软件包**（故不是离线安装介质，不违反无离线约束）。
- **L1 选型层**：单选 UI（或 --variant），生成对应无人值守配置。
- **L2 原生安装栈**按变体分发：Max/Pro→Anaconda(kickstart)、Ultra→YaST(autoyast)、Default→subiquity(autoinstall)、Mini→alpine 半自动（apk 在线流）。

## 3. 单选约束（UI/CLI 契约）

**UI**：
- 五项 radio 单选组（禁用复选/全选/多选控件）；默认选中 Default。
- 变更任一项即互斥清空其余；确认页必须回显唯一模式名与基底全名。
- 「下一步」放行前置断言：variantsSelected == 1，否则按钮禁用。

**CLI**：
- 入口：infinity-server-install --variant <max|ultra|pro|default|mini>，单值。
- 传入 0 个（缺 --variant）或 ≥2 个值 / 未知值 → 打印合法枚举 + exit 2；**不提供默认值代跑，不提供 --all / --variants 多值形式**（单选是硬约束，缺省必须显式）。
- --list-variants 只读列出五变体，exit 0。
- 机器可断言：同一进程生效变体计数恒 == 1（断言失败 exit 1）。

## 4. 在线安装流程（无离线）

| # | 阶段 | 动作 | 失败码 |
|---|---|---|---|
| 1 | 引导 | 挂 bootstrap → 进入选型器 | 10 |
| 2 | 网络 | DHCP/静态获取 + 出网探测（DNS+HTTPS HEAD） | 11（**无离线回退，直接终止**） |
| 3 | 源可达性 | 对选定变体权威 mirror 做 HEAD/元数据拉取校验 | 12（源不可达即终止，不缓存不降级） |
| 4 | 变体选择 | 单选 UI 或 --variant；断言计数==1 | 2（契约失败） |
| 5 | 确认回显 | 回显唯一模式 + 目标盘 + 源地址 | — |
| 6 | 分区 | 下发对应无人值守模板（原生安装栈默认分区方案） | 13 |
| 7 | 在线拉包 | 从权威 mirror 流式安装基底 + Infinity Server 组件包 | 14（断点即失败，无本地包源） |
| 8 | 引导器 | grub/efi 安装 + 首启项 | 15 |
| 9 | 注入 | Infinity Server 服务注册 + 管理面板端口/凭据初始化 | 16 |
| 10 | 首启验证 | os-release/包管理器/服务三断言，输出管理面板访问信息 | 17 |

**无离线硬约束（机器可断言）**：
- 不提供离线包目录、离线 ISO 模式、--offline 开关；源不可达时 exit 12 而非切换本地缓存。
- 负向用例：拔网线/防火墙封 mirror → 安装必须在阶段 2/3 终止，不得进入阶段 6。

## 5. VMWare 手动测试步骤

**前置**：VMware Workstation（本机已有 VM 测试面）；网络 NAT 或桥接且可出网；五变体各一 VM 模板。

**VM 模板规格**：
- Max / Ultra / Pro / Default：2 vCPU、4 GB RAM、40 GB 磁盘、UEFI。
- Mini（alpine-standard）：1 vCPU、1 GB RAM、8 GB 磁盘（VMware 兼容性 17.x+）。

**逐步（每变体重复 5 轮）**：
1. 新建 VM（规格如上）→ 挂 bootstrap ISO/netboot。
2. 开机进入选型器 → 断言五项 radio 齐全且仅 Default 预选。
3. 选择目标变体 → 确认页断言回显唯一模式名与基底全名。
4. 开始在线安装 → 观察阶段 2-10 依次通过（记录 mirror 域名与拉包时长）。
5. 完成后移除 ISO → 重启 → 首启验证。
6. 首启断言：
   - cat /etc/os-release 的 ID/VERSION_ID 与变体表一致（rhel-10.3 / opensuse-leap-16.0 / fedora / ubuntu-26.10 / alpine-3.24.2）。
   - 包管理器可用：dnf/zypper/apt/apk 对应其一，且 Infinity Server 服务 systemctl is-active == active。
   - 管理面板端口监听 + 页面 200。

**负向用例（每变体至少 1 轮）**：
- 断网启动安装 → 必须 exit 11/12 终止，磁盘不得出现分区写入（未进阶段 6）。
- CLI 传两个变体（--variant max --variant mini 或 --variant max,mini）→ exit 2，不落盘。
- CLI 未知变体（--variant enterprise）→ exit 2 + 打印合法枚举。

**验收断言表**：
| 断言 | 期望 |
|---|---|
| 五变体 os-release 匹配 | 5/5 |
| 单选计数恒==1（UI+CLI） | PASS |
| 断网安装被拒 | exit 11/12，零分区写入 |
| 双值/未知变体 CLI 拒绝 | exit 2 |
| Infinity Server 服务首启 active | 5/5 |

## 6. 待确认项（不自行拍板）
1. **catalog 冲突**：线上 /api/catalog 的 InfinityServer-setup（83,756,080 B，Windows NSIS，sha bfd0755a，task-5 已验绿）与「Server=Linux 系统」并存——A=保留为 Server 管理面板 Windows 组件；B=退役/改名。**待用户确认**。
2. RHEL-10.3 在线安装的 RHSM 订阅：是否内建免费 Developer 订阅密钥注入（无密钥则 Max 变体阶段 3 即失败）。
3. Ubuntu 26.10 / Leap 16.0 / Fedora current 的源在测试时点的实际可用性——阶段 3 探测结果为准。
4. 变体档位（Max/Ultra/Pro/Default/Mini）与组件授权/配额是否挂钩（未在 m17434 声明）。
