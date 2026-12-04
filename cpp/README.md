# Infinity.Inc — the C++ build

`cpp/` is the C++ rewrite of the Infinity.Inc suite. The suite used to be Node
plus Electron: each application weighed roughly 80 MB and would not start until
a bundled runtime had been installed beside it. Here each product is a single
executable that needs nothing but Windows itself — no Node, no Electron, no
Visual C++ redistributable, no DLL to carry along. A copy on a USB stick runs on
a machine that has never seen the software.

That claim is not a hope; it is enforced. The CMake build links everything
statically (`-static -static-libgcc -static-libstdc++ -s`), and `tools/build.mjs`
then reads each executable's import table and fails the build if anything
outside Windows appears in it. The size difference is the point: a Node build
was about 80,000,000 bytes, the C++ build of the same application is a few
hundred kilobytes.

Everything here is Windows-only on purpose. The system HTTP stack (WinHTTP), the
console and the window are all Win32. Carrying three platform backends before
the first one worked would have been weight without value.

## Products and faces

There are six products. Each is **one** executable, built once, and then copied
under several names. The program reads its own file name to decide which face to
be — there is no separate binary per face and no configuration file to keep in
step.

| Product | Directory | What it is |
| --- | --- | --- |
| Infinity Cloud | `apps/inc` | The GitHub-backed cloud: credential, manifest, upload/download, recycle bin. |
| InfinityPackageManager | `apps/ipm` | The package catalogue: browse, verify and run installers. |
| Infinity Toolbox | `apps/int` | A registry of small utilities: list, describe and run built-in and plugin tools. |

A **face** is a way of presenting a product: `cli` is a command line, `gui` is a
native Win32 window, and `launcher` is a small console menu that starts one of
the other two. Every face also has an **administrator twin**, whose name carries
an `x` suffix on the product prefix (`inx`, `ipmx`). The twin is
the same file; it only records that it was started under an administrator name
and lets the caller decide what that means — a program cannot grant itself
elevation, so pretending to be root would be dishonest.

| Product | Faces | Names produced |
| --- | --- | --- |
| Infinity Cloud | cli, gui, launcher | `inc_cli`, `inc_gui`, `inc_launcher`, `inx_cli`, `inx_gui`, `inx_launcher` |
| InfinityPackageManager | cli, gui, launcher | `ipm_cli`, `ipm_gui`, `ipm_launcher`, `ipmx_cli`, `ipmx_gui`, `ipmx_launcher` |
| Infinity Toolbox | cli, gui | `int_cli`, `int_gui`, `intx_cli`, `intx_gui` |

So Infinity Cloud and InfinityPackageManager produce six names each, and
Infinity Toolbox produces four. The rule lives in `core/include/inc/mode.hpp`: `detectMode()`
takes the executable's own base name, splits it on the first `_`, maps the
prefix to a product (and to the administrator flag) and the suffix to a face. A
name that matches nothing yields an empty mode rather than an error. Infinity
Toolbox deliberately has no launcher — it has exactly two faces and nothing to
choose between.

Each `gui` face serves its page on loopback at its own port, so two applications
can be open at once without arguing over one number:

| Application | Port |
| --- | --- |
| Infinity Cloud | 7621 |
| InfinityPackageManager | 7632 |
| Infinity Toolbox | 7653 |

Because the mode lives in the name, a copy is genuinely a different program from
the user's point of view, and the build stays a single artifact per application.
When the program is started under a name that carries no mode — which is what
happens from a source build — the first command-line word is taken as the face,
so `inc gui` still works.

### The terminal interface was removed

An earlier revision also had a `tui` face: a full-screen terminal interface.
It was dropped from **every** application. It duplicated the window without
being better at anything, and a screen that has to be redrawn by hand — cursor
positioning, key handling, colour, its own layout arithmetic — was the single
most expensive thing in the suite to keep correct. What is left is one face for
scripts (`cli`) and one for people (`gui`). The `ansi.hpp` colour set outlived
the screen it was written for, because the command line still prints colour and
a named constant survives a theme change where a bare escape code does not.

## The shared core

`core/` is one static library, linked by all six products. It is written from
scratch with **no third-party code**, because the whole point of the port is
that a build needs nothing but a compiler — pulling in a JSON library or an HTTP
library would reintroduce exactly the dependency the rewrite exists to remove.

| Header | Purpose |
| --- | --- |
| `str.hpp` | String helpers the suite uses everywhere: trim, split, join, case folding, size formatting, and the UTF-8 / UTF-16 bridge the Win32 API needs. |
| `json.hpp` | A complete JSON reader and writer: objects, arrays, escapes, surrogate pairs, both round trips. |
| `http.hpp` | The HTTPS client, on WinHTTP: one request with or without a body, plus streaming download and upload of whole files. |
| `github.hpp` | The GitHub API calls the suite makes, and nothing more: identity, repositories, releases, assets, catalogue tags. |
| `env.hpp` | Reading the token from wherever the machine keeps it, and writing program locations to `HKCU\Environment` so a portable copy can register itself. |
| `mode.hpp` | Which face am I? — the file-name dispatch described above, plus sibling-executable and elevation helpers. |
| `store.hpp` | The GitHub-backed cloud filesystem: the manifest is the filesystem, data lives in release assets, and the API mirrors `list`/`mkdir`/`put`/`get`/`remove`. |
| `localfs.hpp` | Local file operations over Win32: list, create, rename, copy, move, recycle-bin delete. |
| `ansi.hpp` | The named colour set the command line prints with. |

The reasons behind the two least obvious choices are worth keeping:

- **`json.hpp` keeps a number's original text alongside its parsed value.** A
  manifest carries ids and sizes that are meaningful as digits. Re-printing a
  parsed `double` would turn `387565520` into `387565520.0000000001` on some
  platforms, and an id that changes shape is a bug that only appears in
  production. Keeping the raw text means a value that was written as an integer
  is printed back as the same integer.
- **`http.hpp` uses WinHTTP rather than a hand-rolled socket client.** WinHTTP is
  part of Windows and speaks TLS through the same stack the rest of the system
  trusts, so the suite gets HTTPS with no TLS library to carry and no runtime to
  install. (The Node build had to deal with a local relay whose certificate
  could not be verified; the system stack simply follows whatever the machine
  already trusts.) The `insecure` option exists only for that relay and says so
  on the way past.

The static core is linked only as far as each program actually references it, so
Infinity Cloud — the one product that pulls in the cloud filesystem — is
noticeably the largest executable of the six.

## InfinityPackageManager

InfinityPackageManager is the catalogue. Every package it offers is a release
asset in one repository, and what it adds on top of that repository is the
index, the digest check and the launch. A build is only ever run after its
SHA-256 has been checked against the digest GitHub reports for the asset.

### The catalogue

The catalogue is a single GitHub repository, `zssx-2026/applications`. **Every
release in it is one catalogue page.** A page advertises what it holds through a
`name.txt` asset whose lines read:

```
<asset name> <version> <package> <install kind> <company> <platform>
```

For example, a line for the Infinity Cloud installer looks like:

```
InfinityCloud_1.0.0-pre5_win64_setup.exe Infinity.Inc InfinityCloud setup Infinity.Inc win64
```

Only four fields are required, and the program says what a short line means:
`<asset name> <version> <package> <install kind>` on its own leaves the platform
as `any` and takes the company field from the release rather than the line. A
leading `v` is stripped from the version, so `v1.0.0-pre5` and `1.0.0-pre5` are
the same build.

A line in `name.txt` names an asset. If that name is **not also an asset of the
same release**, the line is skipped and nothing is offered for it. This is why
the installers are attached to the catalogue page *as well as* to their own
per-application repository: a page that lists a file it does not itself hold
would advertise a download that 404s. The page keeps one copy of each installer,
which is a few hundred kilobytes for the whole suite.

A release that yields no catalogue items - because it has no `name.txt`, or
because none of its lines named an asset of that release - falls back to reading
its build assets directly, inferring a package name, version and platform from
each file name, so an older page that predates the manifest still shows
something.

The catalogue is kept current in practice by `work/ghsync.mjs`, which publishes
the built installers and rewrites the `name.txt` of the product catalogue page
(the release tagged `application-inc`, a tag that names no plugin or resource
and therefore reads as a product page).

### Where a download lands

Downloads live under one directory per user:

```
%LOCALAPPDATA%\InfinityPackageManager\downloads\
```

The directory is created when it is needed and a download writes into it under
its real name, so an installer the user already fetched is still there. Nothing
is registered anywhere: the folder *is* the record of what has been downloaded.

### The digest rule

Nothing is installed or run unless the SHA-256 of the downloaded file matches
the digest GitHub reports for the asset. The digest must be a well-formed
`sha256:` followed by 64 hex digits - 71 characters, lower-cased; anything else
counts as no digest at all.

- A **build with no digest is refused.** The file is downloaded, the digest
  cannot be confirmed, and the download is deleted rather than installed.
- A **verified product that ships a setup program** - an item whose install kind
  is `setup` - is launched after verification.
- Anything else is placed in the downloads folder instead of being run.

InfinityPackageManager applies the same rule to its own catalogue, with the same
insistence: an installer that runs without its digest checked is just a download
that happens to end in `.exe`.

The download itself is written to a temporary `.part` file on the same volume as
its destination and moved into place only once it is complete and verified, so a
half-written file never appears under the real name.



## Building

The toolchain is MinGW-w64 (UCRT) plus CMake and Ninja, all static. From `cpp/`:

```sh
NODE_OPTIONS= node tools/build.mjs            # compile, then produce the names
NODE_OPTIONS= node tools/package.mjs          # wrap the executables in NSIS installers
NODE_OPTIONS= node tools/manifest.mjs         # write name.txt and release-assets.json
NODE_OPTIONS= node tools/publish.mjs [tag]    # upload installers to GitHub
```

- `build.mjs` configures and compiles with CMake/Ninja, then copies the single
  executable of each application into `cpp/out/<app>/` under all of its names.
  It uses real file copies rather than hard links: the binaries are a few hundred
  kilobytes now instead of eighty megabytes, and a real file survives being
  copied onto a USB stick or into an installer without any question about
  whether the link came along.
- `package.mjs` builds one self-contained NSIS installer per application into
  `cpp/release/v1.0pre5/`, and `manifest.mjs` writes the `name.txt` and
  `release-assets.json` beside them. Nothing is carried beside the installer:
  the only plug-in used is `System.dll`, which ships inside NSIS itself, and it
  is reached through `System::Call` because NSIS's own `Delete` cannot remove
  an alternate data stream. The product icon is taken from
  `installers/packaging/icons/<app>.ico` (falling back to `icons/<app>.ico`);
  the same file is also compiled into the executable's own resource section, not
  only used by the installer.
- `publish.mjs` uploads each installer to that application's own repository, so a
  user downloads exactly one file. It goes through `curl` (see the environment
  notes below). `work/ghsync.mjs` is the other publication path: it pushes the
  source, uploads the per-application assets, and maintains the `applications`
  catalogue page.
- `build.mjs` runs `ninja -j 2` (override with `INC_JOBS`). Two jobs build the
  six applications quickly enough and keep the machine responsive for other
  work running beside it.
- The current pre-release is `v1.0pre5` (`1.0.0-pre5`); `package.mjs`,
  `manifest.mjs` and `publish.mjs` all default to it.

### The import-table audit

The build does not take "self-contained" on faith. After linking, `build.mjs`
runs `objdump -p` over each executable, reads the `DLL Name:` lines, and checks
them against an allow-list of Windows libraries — `kernel32`, `user32`, `gdi32`,
`winhttp`, `advapi32`, `shell32`, `ole32`, `comdlg32`, `ws2_32`, `crypt32`,
`bcrypt`, `shlwapi`, `comctl32`, `uxtheme`, `ntdll`, `kernelbase` — plus the UCRT
forwarders (`api-ms-win-crt-*`, `api-ms-win-core-*`) that are part of Windows 10
and later and are not something a user installs. Anything else is a dependency
the user would have to install, which is exactly what this build exists to
avoid, so the build **fails**.

If the import table cannot be read at all, that is treated differently from an
empty one: the build refuses to report the dependencies as checked rather than
claiming a clean audit it did not actually perform.

### The resource section

The product icon and the version Explorer shows are carried by the executable
itself, not added by the installer. `build.mjs` writes one `.rc` per application
into the build directory before CMake configures - an `ICON` naming the product
`.ico` and a `VERSIONINFO` block (`Infinity.Inc`, the product name,
`1.0.0-pre5`) - and CMake hands that file to `windres`, which compiles it to an
object the link step includes. The result is checked the same way the import
table is: `build.mjs` parses each linked executable's resource directory and
fails the build if `RT_ICON` or `RT_GROUP_ICON` is missing, so a missing icon
cannot pass silently. The `.rc` files live under `cpp/build/rc/` and are build
artifacts; none of them is checked in.

### The download mark

A browser marks what it downloads with a `Zone.Identifier` stream, and a marked
program is one Windows questions before it will run. The suite's download pages
no longer hand out a script to clear it, so the programs clear it themselves:
`common/unblock.cpp` is linked by all six applications, and each `main` removes
the stream from its own executable and sweeps its own directory (two levels
deep, `.exe/.dll/.pak/.dat/.json/.txt` only) before anything else runs. The NSIS
installers clear the same stream from the files they drop, including the setup
itself. Only that stream is ever deleted - the file is never opened for writing,
and the path always comes from the running module, never from an argument.

Exact sizes and SHA-256 digests are not kept here. `tools/manifest.mjs` reads
them off disk and writes them to `cpp/release/<version>/release-assets.json`,
the file the publication step uploads - a number in that file cannot drift from
the bytes it describes. For scale: each executable and each NSIS installer is a
few hundred kilobytes.

## Environment notes

These are quirks of the machine this project is developed on, not general
recommendations. They are here so the next person does not rediscover them.

- **Prefix every `node` invocation with `NODE_OPTIONS=`.** The environment
  carries a `NODE_OPTIONS` value that this Node build refuses (it has held
  `--use-system-ca`, which Node rejects outright), so the tools clear it on the
  command line. `NODE_OPTIONS= node tools/build.mjs`.
- **`execFileSync` needs an explicit `stdio` and a large `maxBuffer`.** Every
  child process is spawned with `stdio: ['ignore', 'pipe', 'pipe']`, because
  inheriting stdin makes the spawn fail with `EBUSY`. The buffers are raised
  well above the 1 MB default (256 MB in `build.mjs` and `publish.mjs`, 64 MB in
  `package.mjs`): `objdump -p` on a statically linked binary prints more than
  1 MB, and the default failure surfaces as `ENOBUFS` — which once left the
  dependency audit reported as "skipped" while the summary still claimed the
  dependencies were Windows-only.
- **NSIS scripts are written with a UTF-8 BOM.** `package.mjs` prepends
  `\uFEFF` to the generated `.nsi` and runs `makensis` with UTF-8 input and
  output charsets; without the BOM the Chinese product strings in the script are
  mangled.
- **`curl` is called with `--ssl-no-revoke`.** This machine's schannel cannot
  reach the certificate revocation server, and an upload dies with
  `CRYPT_E_NO_REVOCATION_CHECK` before a single byte is sent. Skipping the
  revocation check is what makes uploads work here; it is not a general
  recommendation.
- **`git push` to github.com fails on this machine, so `ghsync.mjs` falls back
  to the Git Data API.** The git endpoint answers 502 here while the API is
  fine, so when a push fails the same tree is written through the API instead:
  blobs, a tree, a commit and a ref update. It is more requests and slower, but
  it is the same commit. The `git` calls also disable the proxy explicitly,
  because `~/.gitconfig` points at a local relay that is usually not running and
  the override has to name the URL-specific section (`[http "https://github.com"]`)
  to take effect.
---

## 中文

`cpp/` 是 Infinity.Inc 套件的 C++ 重写版。该套件从前是 Node
加 Electron：每个应用约重 80 MB，而且必须先在旁边装好一套随附的运行时才能
启动。这里每个产品都是单一可执行文件，除 Windows 自身外什么都不需要——
不要 Node，不要 Electron，不要 Visual C++ 运行库，不用随身携带 DLL。拷在
U 盘上的那一份，可以在从未见过这套软件的机器上直接运行。

这不是许愿，而是被强制保证的。CMake 构建把一切都静态链接
（`-static -static-libgcc -static-libstdc++ -s`），随后 `tools/build.mjs`
读取每个可执行文件的导入表，一旦其中出现 Windows 之外的任何东西就让构建
失败。体积差就是重点：Node 构建约 80,000,000 字节，同一应用的 C++ 构建
只有几百 KB。

这里的一切都刻意只支持 Windows。系统 HTTP 栈（WinHTTP）、控制台和窗口
全是 Win32。第一个后端还没跑通就先背着三个平台后端，是没有价值的重量。

## 产品与面孔

共有六个产品。每一个都是**一份**可执行文件，构建一次，然后以若干名字
复制出去。程序读取自己的文件名来决定呈现哪个面孔——没有每个面孔单独的
二进制，也没有需要保持同步的配置文件。

| 产品 | 目录 | 是什么 |
| --- | --- | --- |
| Infinity Cloud | `apps/inc` | 以 GitHub 为底的云：凭据、清单、上传/下载、回收站。 |
| InfinityPackageManager | `apps/ipm` | 软件包目录：浏览、校验并运行安装器。 |
| Infinity Toolbox | `apps/int` | 小工具注册表：列出、描述并运行内置与插件工具。 |

**面孔**是呈现产品的一种方式：`cli` 是命令行，`gui` 是原生 Win32
窗口，`launcher` 是启动另外两者之一的小型控制台菜单。每个面孔还有一个
**管理员孪生**，其名字在产品前缀后带一个 `x` 后缀（`inx`、`ipmx`）。孪生是
同一个文件；它只是记录自己是以管理员名字启动的，并把这意味着什么交给
调用方决定——程序无法自行提权，装作 root 是不诚实的。

| 产品 | 面孔 | 产出的名字 |
| --- | --- | --- |
| Infinity Cloud | cli, gui, launcher | `inc_cli`, `inc_gui`, `inc_launcher`, `inx_cli`, `inx_gui`, `inx_launcher` |
| InfinityPackageManager | cli, gui, launcher | `ipm_cli`, `ipm_gui`, `ipm_launcher`, `ipmx_cli`, `ipmx_gui`, `ipmx_launcher` |
| Infinity Toolbox | cli, gui | `int_cli`, `int_gui`, `intx_cli`, `intx_gui` |

于是 Infinity Cloud 和 InfinityPackageManager 各产出六个名字，Infinity
Toolbox 产出四个。规则位于 `core/include/inc/mode.hpp`：`detectMode()`
取可执行文件自己的基名，在第一个 `_` 处切开，把前缀映射到产品（以及管理员
标志）、后缀映射到面孔。什么都匹配不上的名字得到空模式而不是报错。Infinity
Toolbox 刻意没有 launcher——它恰好有两个面孔，没有可选的。

每个 `gui` 面孔都在环回地址自己的端口上提供页面，所以两个应用可以同时
打开而不会抢同一个数字：

| 应用 | 端口 |
| --- | --- |
| Infinity Cloud | 7621 |
| InfinityPackageManager | 7632 |
| Infinity Toolbox | 7653 |

因为模式写在名字里，从用户视角看一份拷贝确实是另一个程序，而构建对每个
应用仍然只产出一个产物。当程序以不带模式的名字启动——从源码构建就是这样
——第一个命令行词被当作面孔，所以 `inc gui` 仍然可用。

### 终端界面已被移除

早先的修订还有一个 `tui` 面孔：全屏终端界面。它已从**每一个**应用中
删除。它重复了窗口的能力却没有任何方面更好，而一块必须手工重绘的屏幕——
光标定位、按键处理、配色、自己的布局算术——是整套套件里维持正确代价最高的
东西。留下来的是一个给脚本的面孔（`cli`）和一个给人的面孔（`gui`）。
`ansi.hpp` 的颜色集合比它为之写就的屏幕活得更久，因为命令行仍在打印颜色，
而命名常量能挺过主题更换、裸转义码不能。

## 共享核心

`core/` 是一个静态库，被全部六个产品链接。它是从零写成的，**没有任何
第三方代码**，因为移植的全部要点就是构建只需要一个编译器——引入一个 JSON
库或 HTTP 库，恰恰会把这次重写意在消除的依赖重新带回来。

| 头文件 | 用途 |
| --- | --- |
| `str.hpp` | 套件到处使用的字符串助手：trim、split、join、大小写折叠、体积格式化，以及 Win32 API 需要的 UTF-8 / UTF-16 桥。 |
| `json.hpp` | 完整的 JSON 读写器：对象、数组、转义、代理对，两个方向的往返。 |
| `http.hpp` | HTTPS 客户端，基于 WinHTTP：一次带或不带请求体的请求，外加整个文件的流式下载与上传。 |
| `github.hpp` | 套件发出的 GitHub API 调用，不多不少：身份、仓库、release、资产、目录标签。 |
| `env.hpp` | 从机器保存它的地方读取令牌，并把程序位置写入 `HKCU\Environment`，让便携副本能自我注册。 |
| `mode.hpp` | 我是哪个面孔？——上面描述的按文件名分派，外加同级可执行文件与提权助手。 |
| `store.hpp` | 以 GitHub 为底的云文件系统：清单就是文件系统，数据存放在 release 资产里，API 镜像 `list`/`mkdir`/`put`/`get`/`remove`。 |
| `localfs.hpp` | 基于 Win32 的本地文件操作：list、create、rename、copy、move、回收站删除。 |
| `ansi.hpp` | 命令行打印所用的命名颜色集合。 |

两个最不显然的选择背后的理由值得保留：

- **`json.hpp` 把数字的原始文本与解析后的值并排保存。** 清单携带的
  id 与体积是按数字有意义的。重新打印一个解析出的 `double`，在某些平台
  会把 `387565520` 变成 `387565520.0000000001`，而一个改变形状的 id 是
  只有在生产环境才会显形的缺陷。保留原始文本意味着写成整数的值打印回来
  还是同一个整数。
- **`http.hpp` 用 WinHTTP 而不是手搓 socket 客户端。** WinHTTP 是
  Windows 的一部分，通过系统其余部分同样信任的那套栈讲 TLS，于是套件
  不带任何 TLS 库、不装任何运行时就得到 HTTPS。（Node 构建不得不应付一个
  证书无法验证的本地中继；系统栈只是照机器已经信任的东西走。）`insecure`
  选项只为那个中继存在，并且在用的时候明说。

静态核心只链接到每个程序真正引用的程度，所以 Infinity Cloud——唯一拉入
云文件系统的产品——明显是六个里最大的可执行文件。

## InfinityPackageManager

InfinityPackageManager 就是目录。它提供的每个包都是同一个仓库里的一个
release 资产，而它在这个仓库之上增添的是索引、校验值比对与启动。一个构建
只有在它的 SHA-256 与 GitHub 为该资产报告的校验值核对通过之后才会运行。

### 目录

目录是一个单独的 GitHub 仓库 `zssx-2026/applications`。**其中每个
release 就是一页目录。** 一页通过其 `name.txt` 资产宣告自己装了什么，其
各行读作：

```
<asset name> <version> <package> <install kind> <company> <platform>
```

例如，Infinity Cloud 安装器的一行是：

```
InfinityCloud_1.0.0-pre5_win64_setup.exe Infinity.Inc InfinityCloud setup Infinity.Inc win64
```

只有四个字段是必需的，程序会说明短行是什么意思：单有 `<asset name>
<version> <package> <install kind>` 时平台记作 `any`，公司字段取自 release
而不是该行。版本开头的 `v` 会被剥掉，所以 `v1.0.0-pre5` 与 `1.0.0-pre5` 是
同一个构建。

`name.txt` 里的一行给一个资产命名。如果该名字**并不是同一个 release 的
资产**，该行被跳过，不为它提供任何东西。这就是为什么安装器既挂在目录页
*也*挂在各自的产品仓库上：一页如果列出一个自己并不持有的文件，就是在宣传
一个 404 的下载。每页为每个安装器保留一份拷贝，整套套件加起来几百 KB。

一个产生不出目录条目的 release——因为没有 `name.txt`，或因为没有一行命中
该 release 的资产——会回退为直接读取其构建资产，从每个文件名推断包名、版本
与平台，于是一个早于清单的老页面仍然显示些东西。

目录在实践中由 `work/ghsync.mjs` 保持最新，它发布构建好的安装器并重写
产品目录页的 `name.txt`（打标签 `application-inc` 的 release，这个标签既不
命名插件也不命名资源，因而被读作产品页）。

### 下载落在哪里

下载存放在每个用户一个的目录下：

```
%LOCALAPPDATA%\InfinityPackageManager\downloads\
```

目录在需要时创建，下载按其真实名字写进去，所以用户已经取过的安装器仍然
在那里。任何地方都不做注册：这个文件夹*就是*已下载内容的记录。

### 校验值规则

除非下载文件的 SHA-256 与 GitHub 为该资产报告的校验值相符，否则什么都不会
被安装或运行。校验值必须是格式良好的 `sha256:` 加 64 个十六进制数字——
71 个字符，小写；其它写法一律算作没有校验值。

- **没有校验值的构建被拒绝。** 文件已下载，校验值无法确认，下载被
  删除而不是安装。
- **携带安装程序的已验证产品**——安装类型为 `setup` 的条目——在校验
  通过之后被启动。
- 其余一律放进下载文件夹而不是运行。

InfinityPackageManager 对自己的目录应用同一条规则，同样坚持：一个不查
校验值就运行的安装器，不过是一个碰巧以 `.exe` 结尾的下载而已。

下载本身先写到与目的地同一卷上的临时 `.part` 文件，只有在完成并校验通过
之后才移入到位，于是半写完的文件永远不会以真名出现。

## 构建

工具链是 MinGW-w64（UCRT）加 CMake 和 Ninja，全静态。在 `cpp/` 下：

```sh
NODE_OPTIONS= node tools/build.mjs            # 编译，然后产出各名字
NODE_OPTIONS= node tools/package.mjs          # 把可执行文件打成 NSIS 安装器
NODE_OPTIONS= node tools/manifest.mjs         # 写 name.txt 与 release-assets.json
NODE_OPTIONS= node tools/publish.mjs [tag]    # 上传安装包到 GitHub
```

- `build.mjs` 用 CMake/Ninja 配置并编译，然后把每个应用的单一可执行文件
  以它的全部名字复制进 `cpp/out/<app>/`。它用真实文件拷贝而不是硬链接：
  这些二进制现在只有几百 KB 而不是八十 MB，真实拷贝被拷上 U 盘或装进安装器
  都活得下来，不必怀疑链接有没有跟着过去。
- `package.mjs` 为每个应用构建一个自包含的 NSIS 安装器放进
  `cpp/release/v1.0pre5/`，`manifest.mjs` 在它们旁边写出 `name.txt` 与
  `release-assets.json`。安装器旁边不携带任何东西：唯一用到的插件是
  `System.dll`，它随 NSIS 一起发行，并通过 `System::Call` 到达，因为 NSIS
  自己的 `Delete` 无法删除备用数据流。产品图标取自
  `installers/packaging/icons/<app>.ico`（回退到 `icons/<app>.ico`）；
  同一个文件也被编译进可执行文件自己的资源节，不只是被安装器使用。
- `publish.mjs` 把每个安装器上传到该应用自己的仓库，于是用户恰好下载
  一个文件。它走 `curl`（见下面的环境说明）。`work/ghsync.mjs` 是另一条
  发布通路：它推送源码、上传各应用资产，并维护 `applications` 目录页。
- `build.mjs` 跑 `ninja -j 2`（用 `INC_JOBS` 覆盖）。两个作业足够快地
  构建六个应用，同时让机器对其旁边运行的其它工作保持响应。
- 当前预发布是 `v1.0pre5`（`1.0.0-pre5`）；`package.mjs`、`manifest.mjs`
  与 `publish.mjs` 都默认它。

### 导入表审计

构建不把“自包含”当信仰。链接之后，`build.mjs` 对每个可执行文件跑
`objdump -p`，读 `DLL Name:` 行，并对照 Windows 库白名单核对——
`kernel32`、`user32`、`gdi32`、`winhttp`、`advapi32`、`shell32`、`ole32`、
`comdlg32`、`ws2_32`、`crypt32`、`bcrypt`、`shlwapi`、`comctl32`、`uxtheme`、
`ntdll`、`kernelbase`——加上属于 Windows 10 及以后、不是用户去安装的 UCRT
转发器（`api-ms-win-crt-*`、`api-ms-win-core-*`）。任何其它依赖都是用户必须
自己安装的东西，而这正是本构建要避免的，于是构建**失败**。

如果导入表根本读不出来，这与空表是两回事：构建拒绝把依赖报告为已检查，
而不是声称做了一次它实际并没有做的干净审计。

### 资源节

产品图标和 Explorer 显示的版本信息由可执行文件自身携带，不是安装器加上的。
`build.mjs` 在 CMake 配置之前为每个应用写一个 `.rc` 进构建目录——一个
`ICON` 指定产品的 `.ico`，一个 `VERSIONINFO` 块（`Infinity.Inc`、产品名、
`1.0.0-pre5`）——CMake 把该文件交给 `windres`，它编译成对象，由链接步骤
纳入。结果按检查导入表同样的方式检查：`build.mjs` 解析每个已链接可执行文件
的资源目录，若缺少 `RT_ICON` 或 `RT_GROUP_ICON` 就让构建失败，于是缺失的
图标无法悄悄通过。`.rc` 文件位于 `cpp/build/rc/` 之下，是构建产物；没有一个
被提交入库。

### 下载标记

浏览器用 `Zone.Identifier` 流标记它下载的东西，带标记的程序是 Windows
运行之前会盘问的那一种。套件的下载页不再散发清除它的脚本，于是程序自己
清除：`common/unblock.cpp` 被全部六个应用链接，每个 `main` 在任何其它事情
运行之前，先从自己的可执行文件移除该流并清扫自己的目录（两层深，仅
`.exe/.dll/.pak/.dat/.json/.txt`）。NSIS 安装器也清除它们放下的文件上的同
一个流，包括安装器自身。只有那个流会被删除——文件从不为写入而打开，路径永远
来自运行中的模块，绝不来自参数。

精确的体积与 SHA-256 校验值不保存在这里。`tools/manifest.mjs` 从磁盘读出
它们并写入 `cpp/release/<version>/release-assets.json`，即发布步骤上传的那
个文件——那个文件里的数字不会与它描述的字节漂移。作为规模参考：每个可执行
文件和每个 NSIS 安装器都是几百 KB。

## 环境说明

这些是本项目开发所用机器上的怪癖，不是通用建议。写在这里是为了让下一个人
不必重新发现它们。

- **每次调用 `node` 都加 `NODE_OPTIONS=` 前缀。** 环境里带着一个本次
  Node 构建拒绝的 `NODE_OPTIONS` 值（它曾持有 `--use-system-ca`，Node 直接
  拒绝），所以工具在命令行上清掉它。`NODE_OPTIONS= node tools/build.mjs`。
- **`execFileSync` 需要显式的 `stdio` 和很大的 `maxBuffer`。** 每个
  子进程都以 `stdio: ['ignore', 'pipe', 'pipe']` 生成，因为继承 stdin
  会让 spawn 以 `EBUSY` 失败。缓冲区远高于 1 MB 默认值（`build.mjs` 与
  `publish.mjs` 用 256 MB，`package.mjs` 用 64 MB）：对静态链接的二进制跑
  `objdump -p` 打印超过 1 MB，默认失败以 `ENOBUFS` 现形——这曾经让依赖
  审计被报告为“跳过”，而汇总报告仍声称依赖仅限 Windows。
- **NSIS 脚本以 UTF-8 BOM 书写。** `package.mjs` 给生成的 `.nsi` 加上
  `\uFEFF` 并以 UTF-8 输入输出字符集运行 `makensis`；没有 BOM，脚本里的
  中文产品字符串会乱码。
- **`curl` 加 `--ssl-no-revoke` 调用。** 这台机器的 schannel 连不上证书
  吊销服务器，一次上传会在发出第一个字节之前以 `CRYPT_E_NO_REVOCATION_CHECK`
  死掉。跳过吊销检查是这里上传可行的办法；这不是通用建议。
- **这台机器上 `git push` 到 github.com 失败，于是 `ghsync.mjs` 回退到
  Git Data API。** 这里 git 端点答 502 而 API 正常，所以当一次 push 失败，
  同一棵树改由 API 写入：blob、tree、commit 与 ref 更新。请求更多、更慢，
  但提交是同一个。`git` 调用也显式禁用代理，因为 `~/.gitconfig` 指向一个
  通常没在运行的本地中继，而且覆盖必须指名 URL 专属小节（`[http
  "https://github.com"]`）才生效。
