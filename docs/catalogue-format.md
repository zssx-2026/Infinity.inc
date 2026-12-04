# Catalogue format

*A catalogue is how Infinity Package Manager (IPM) learns that a build exists.*
*This page is the format the code enforces, not a proposal.*

## Where a catalogue lives

The catalogue is the `applications` repository. **Every Release in that repository is one
catalogue page**; IPM lists those Releases and shows one entry per page. The page for the C++
suite is the Release tagged `application-inc`.

A catalogue page does not need a custom file format. It advertises builds through two ordinary
Release assets:

| Asset | Role |
|---|---|
| `name.txt` | the index: one line per installer |
| the installers themselves | the payload, attached to the catalogue page *and* to their own repository |

## `name.txt`

One line per installer, six whitespace-separated fields:

    <asset name> <company> <package> setup <company> <platform>

A real line, character for character:

    InfinityCloud_1.0.0-pre8_win64_setup.exe Infinity.Inc InfinityCloud setup Infinity.Inc win64

| Field | Example | Meaning |
|---|---|---|
| asset name | `InfinityCloud_1.0.0-pre8_win64_setup.exe` | must also be an asset of this same Release |
| company | `Infinity.Inc` | shown as the publisher |
| package | `InfinityCloud` | the package the installer installs |
| install kind | `setup` | `setup` is the only kind in use |
| company (again) | `Infinity.Inc` | the company field of the installer itself |
| platform | `win64` | the only platform currently published |

**Rule:** a line whose asset name is not also an asset of the same Release is skipped.
That is why the installers are attached to the catalogue page as well as to their own repository.

## `release-assets.json`

`cpp/release/<version>/release-assets.json` is the manifest the publishing tool uploads from; the
catalogue page mirrors it asset for asset. Its shape:

    {
      "tag": "v1.0.0-pre8",
      "version": "1.0.0-pre8",
      "generated": "2026-10-25T00:00:00.000Z",
      "assets": [
        {
          "name": "InfinityCloud_1.0.0-pre8_win64_setup.exe",
          "size": 84568176,
          "sha256": "0a7f4050434ce141e52dc27f2a1de13963589d7c95d1c70e59ec11d4c758a8c3",
          "fnv1a": "0d97b1ea",
          "repo": "zssx-2026/Infinity-Cloud",
          "url": "https://github.com/zssx-2026/Infinity-Cloud/releases/download/v1.0.0-pre8/InfinityCloud_1.0.0-pre8_win64_setup.exe"
        }
      ]
    }

Both `sha256` and `fnv1a` are recorded: the strong hash is what download pages and the checksum
file use, the short FNV-1a is a cheap identity for listings.

## What the publishing tool refuses to do

The catalogue is written only after the release directory passes validation, so a page can never
advertise a file that does not exist or does not match its hash:

- every asset named by `name.txt` must be listed in `release-assets.json`, and vice versa;
- each file on disk must match the `size` and `sha256` the manifest claims;
- a line still naming an older `pre<N>` build makes the run **refuse** to write the catalogue
  (`REFUSING catalogue write: outdated pre<N> names`) rather than roll the download page back.

## Size

The whole suite is one copy of each installer: **254,244,064 bytes (242.47 MiB)** for the three
`v1.0.0-pre8` builds (InfinityCloud 84,568,176 + InfinityPackageManager 84,829,560 +
InfinityToolbox 84,846,328). Keeping the catalogue page small is deliberate — it is a listing,
not a second download site.

---

## 中文

*目录是 Infinity Package Manager (IPM) 得知某个构建存在的方式。*
*本页记录的是代码实际强制执行的格式，而不是一份提议。*

## 目录所在位置

目录就是 `applications` 仓库。**该仓库中的每一个 Release 都是一页目录**；IPM 列出这些
Release，并在每一页上显示一条条目。C++ 套件对应的那一页是打了 `application-inc` 标签的
Release。

目录页不需要自定义文件格式。它通过两个普通的 Release 资产来公示构建：

| 资产 | 作用 |
|---|---|
| `name.txt` | 索引：每个安装包一行 |
| 安装包本体 | 载荷，既挂在目录页上 *也* 挂在它们各自的仓库上 |

## `name.txt`

每个安装包一行，共六个以空白分隔的字段：

    <asset name> <company> <package> setup <company> <platform>

一行真实数据，逐字符照录：

    InfinityCloud_1.0.0-pre8_win64_setup.exe Infinity.Inc InfinityCloud setup Infinity.Inc win64

| 字段 | 示例 | 含义 |
|---|---|---|
| 资产名 | `InfinityCloud_1.0.0-pre8_win64_setup.exe` | 必须同时也必须是本 Release 的一个资产 |
| 公司 | `Infinity.Inc` | 显示为发布者 |
| 包名 | `InfinityCloud` | 该安装包所安装的包 |
| 安装种类 | `setup` | `setup` 是当前唯一在用的种类 |
| 公司（再次） | `Infinity.Inc` | 安装包自身的 company 字段 |
| 平台 | `win64` | 当前唯一发布的平台 |

**规则：** 某一行的资产名若不是同一个 Release 的资产，该行会被跳过。
正因如此，安装包既要挂在目录页上，也要挂在它们各自的仓库上。

## `release-assets.json`

`cpp/release/<version>/release-assets.json` 是发布工具据以上传的清单，目录页逐个资产地镜像
它。它的结构：

    {
      "tag": "v1.0.0-pre8",
      "version": "1.0.0-pre8",
      "generated": "2026-10-25T00:00:00.000Z",
      "assets": [
        {
          "name": "InfinityCloud_1.0.0-pre8_win64_setup.exe",
          "size": 84568176,
          "sha256": "0a7f4050434ce141e52dc27f2a1de13963589d7c95d1c70e59ec11d4c758a8c3",
          "fnv1a": "0d97b1ea",
          "repo": "zssx-2026/Infinity-Cloud",
          "url": "https://github.com/zssx-2026/Infinity-Cloud/releases/download/v1.0.0-pre8/InfinityCloud_1.0.0-pre8_win64_setup.exe"
        }
      ]
    }

`sha256` 与 `fnv1a` 都会被记录：强哈希是下载页和校验文件所使用的那个，短小的 FNV-1a 则是
列表所用的廉价身份标识。

## 发布工具拒绝做的事

只有在发布目录通过校验之后才会写目录，因此某个页面绝不可能公示一个并不存在、或与自身哈希
不相符的文件：

- `name.txt` 点名的每个资产都必须出现在 `release-assets.json` 里，反之亦然；
- 磁盘上的每个文件都必须与清单所声明的 `size` 和 `sha256` 相符；
- 某一行仍写着更早的 `pre<N>` 构建时，本次运行会 **拒绝** 写目录
  （`REFUSING catalogue write: outdated pre<N> names`），而不是把下载页回滚。

## 体积

整套套件就是每个安装包的一份副本：三个 `v1.0.0-pre8` 构建合计 **254,244,064 字节
（242.47 MiB）**（InfinityCloud 84,568,176 + InfinityPackageManager 84,829,560 +
InfinityToolbox 84,846,328）。让目录页保持小巧是刻意为之——它是一份列表，而不是第二个
下载站。
