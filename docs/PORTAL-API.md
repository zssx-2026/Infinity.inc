# Infinity 对外接口文档（Ologin / OAuth / 账号 / 邮件）

> 更新时间：2026-12-13
> 适用站点：`https://infinity-studio-craft.github.io`（GitHub Pages 静态站）与本地 `http://127.0.0.1:8000`（Node 服务）
> 所有接口以 JSON 交互，除特别说明外均需带 Cookie 会话。


> 部署形态：门户以 GitHub Pages 静态站为主。静态站内的接口由浏览器端后端实现（账号与数据保存在本机），Ologin/OAuth 页面、授权码流都在站点内完成，不依赖任何外部服务地址。Node 服务仅用于需要真实发信、真实 SMTP 或服务端令牌的场景。

---

## 一、通用约定

| 项目 | 说明 |
| --- | --- |
| 基础地址 | Node 服务根地址，下文以 `{BASE}` 表示 |
| 内容类型 | 请求与响应均为 `application/json; charset=utf-8` |
| 会话 | 登录成功后下发 `infinity_session_<命名空间>`，`HttpOnly; SameSite=Lax`，有效期 7 天 |
| 命名空间 | `infinity`、`mail`、`studio`、`ai`，由 `product` 参数决定 |
| 失败结构 | `{ "ok": false, "error_code": "...", "message": "..." }` |
| 特殊状态码 | `404` 令牌校验失败；`513` 账号或密码不匹配（`account_data_wrong`）；`239` Microsoft 注册需要跳转 |

`product` 与命名空间映射：

| product | 命名空间 |
| --- | --- |
| `infinity` / `infinityos` | `infinity` |
| `mail` | `mail` |
| `studio` | `studio` |
| `ai` / `platform` | `ai` |

---

## 二、登录、注册四步流程

### 2.1 申请令牌

```http
POST /api/auth/token
{ "kind": "login", "product": "infinity" }
```

`kind` 取 `login`（600 秒）或 `signup`（900 秒）。令牌格式 `ioat-<有效期>-<base64url>`，签名种子按 UTC+8 时间戳每小时段变化。

响应：

```json
{ "ok": true, "token": "ioat-600-...", "kind": "login", "ttl": 600, "expires_at": 1790000000000, "gate": "login-token" }
```

### 2.2 校验令牌

```http
GET /api/auth/verify?kind=login&token=ioat-600-...
```

有效返回 `200`，无效返回 `404`（页面侧直接展示 404）。

### 2.3 密码登录

```http
POST /api/auth/login
{ "token": "ioat-600-...", "username": "zssx", "password": "...", "product": "infinity" }
```

响应分三种：

```json
{ "ok": true, "authenticated": true, "user": { "...": "..." } }
```

```json
{ "ok": true, "two_factor_required": true, "ticket": "lot_...", "methods": ["totp", "recovery"] }
```

```json
{ "ok": false, "error_code": "account_data_wrong", "message": "用户名或密码与该账号记录不一致" }
```

`two_factor_required` 时不会下发会话，需要继续调用 2.4。同一账号可在多台设备同时登录，会话互不影响。

### 2.4 两步验证

```http
POST /api/auth/login/2fa
{ "ticket": "lot_...", "code": "123456" }
```

`code` 可以是 TOTP 六位数字，也可以是恢复码（`XXXXX-XXXXX`，一次性）。成功后下发会话；票据 5 分钟有效。

### 2.5 注册

```http
POST /api/auth/signup
{ "token": "ioat-900-...", "username": "demo", "password": "Abcd12345", "email": "demo@example.com", "display_name": "Demo", "birthday": "2000-01-01" }
```

- `birthday` 可选，仅参与密码强度校验，不写入公开资料。
- `display_name`、`birthday` 参与密码与个人信息相似度校验。
- 使用第三方注册时带上 `provider`，其中 `microsoft` 返回 `239 / Microsoft Auth`，需要走 Microsoft 认证后再回调。

### 2.6 退出

```http
POST /api/auth/signout
{ "product": "infinity" }
```

---

## 三、账号安全

### 3.1 修改密码

```http
POST /api/auth/password/change
{ "current": "旧密码", "next": "新密码", "product": "infinity" }
```

- 当前密码错误：`403 PASSWORD_WRONG`
- 新密码不合规：`422 weak_password`
- 成功后会给账号信箱发一封安全通知。

### 3.2 忘记密码（邮箱验证码重置）

```http
POST /api/auth/password/code
{ "email": "demo@example.com", "product": "infinity" }
```

无论邮箱是否存在都返回 `200`，避免枚举账号。验证码 900 秒有效。

```http
POST /api/auth/password/reset
{ "email": "demo@example.com", "code": "123456", "next": "新密码" }
```

### 3.3 邮箱验证

```http
POST /api/auth/email/code
{ "email": "demo@example.com", "product": "infinity" }
```

验证码会真实投递：站内地址（`@infinity.mail`、`@infinity.inc`）直接进入对方 Infinity Mail 信箱；外部地址在配置 SMTP 后走邮件发出，未配置时进入外发队列。

```json
{ "ok": true, "delivery": "local", "expires_in": 600 }
```

```http
POST /api/auth/email/verify
{ "email": "demo@example.com", "code": "123456" }
```

成功后该邮箱标记为已验证，若不是主邮箱则同时新增一条邮箱身份。

### 3.4 两步验证（TOTP）

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/auth/totp` | GET | 返回 `enabled`、`recovery_remaining` |
| `/api/auth/totp/setup` | POST | 生成密钥，返回 `secret`、`otpauth`、`account` |
| `/api/auth/totp/enable` | POST | 传入 `code` 校验，成功后返回 10 个一次性恢复码（仅此一次明文） |
| `/api/auth/totp/disable` | POST | 传入 TOTP 或恢复码后关闭 |
| `/api/auth/recovery/regenerate` | POST | 传入 TOTP 后重新生成 10 个恢复码 |

- 算法：RFC 6238，SHA-1，30 秒步长，6 位，容错 ±1 个窗口。
- 恢复码服务端只存 SHA-256 哈希，用后即删。
- 页面支持把恢复码下载为 `infinity-recovery-codes.txt`。

### 3.5 身份绑定与解绑

```http
GET /api/account/identities?product=infinity
```

```json
{
  "ok": true,
  "identities": [
    { "id": "idn_...", "type": "email", "value": "demo@example.com", "verified": true, "primary": true },
    { "id": "idn_...", "type": "password", "value": "demo", "verified": true, "primary": false },
    { "id": "idn_...", "type": "github", "value": "octocat", "verified": true, "primary": false }
  ],
  "providers": { "github": { "name": "GitHub", "configured": false } },
  "email_verified": true
}
```

`type` 取值：`password`、`email`、`github`、`discord`、`microsoft`、`infinity`，每个类型都可以有多条。

```http
POST /api/account/identities/bind
{ "type": "github", "product": "infinity" }
```

- `type=password`：直接设置新密码，返回最新身份列表。
- `type=email`：请改用 3.3 的验证码流程。
- `type=github|discord|microsoft`：返回 `{ "ok": true, "redirect": "https://github.com/login/oauth/authorize?..." }`；未配置客户端凭据时返回 `409 not_configured`。
- `type=infinity`：返回本站授权页地址。

```http
POST /api/account/identities/unbind
{ "id": "idn_...", "product": "infinity" }
```

主身份不能解绑；至少要保留一种可用登录方式，否则返回 `409 last_identity`。

### 3.6 关闭与恢复账户

```http
POST /api/account/close            // 关闭
POST /api/account/reopen           // 冷却期内恢复
```

- 关闭后进入 30 天冷却期，期间数据保留。
- 冷却期内只要本人重新登录（密码或第三方 + 两步验证）后调用 `reopen` 即可恢复。
- 会话载荷中的 `closure` 字段给出 `closed_at`、`reopen_deadline` 与 `days`；超过期限后账号不再可用。

---

## 四、第三方登录（OAuth 2.0）

### 4.1 支持的提供方

| 提供方 | 授权地址 | 需要的环境变量 |
| --- | --- | --- |
| GitHub | `https://github.com/login/oauth/authorize` | `GITHUB_OAUTH_CLIENT_ID`、`GITHUB_OAUTH_CLIENT_SECRET` |
| Discord | `https://discord.com/api/oauth2/authorize` | `DISCORD_OAUTH_CLIENT_ID`、`DISCORD_OAUTH_CLIENT_SECRET` |
| Microsoft | `https://login.microsoftonline.com/common/oauth2/v2.0/authorize` | `MICROSOFT_OAUTH_CLIENT_ID`、`MICROSOFT_OAUTH_CLIENT_SECRET` |
| Infinity | `{BASE}/api/oauth/infinity/authorize` | 内置，`INFINITY_OAUTH_SECRET` 可选 |

回调地址固定为 `{BASE}/api/oauth/<provider>/callback`，需要在各提供方后台登记。

### 4.2 发起登录或绑定

```http
GET /api/oauth/{provider}/start?product=infinity&mode=login
GET /api/oauth/{provider}/start?product=infinity&mode=bind
```

返回 `302` 跳到提供方授权页。`mode=bind` 需要先登录，回调后把该第三方账号追加到当前账号的身份列表。

### 4.3 回调

```http
GET /api/oauth/{provider}/callback?code=...&state=...
```

- `mode=login`：查找同名账号，不存在则创建，随后下发会话并 302 到 `/account`（Mail 为 `/mail/account`）。
- `mode=bind`：写入身份后 302 到 `/account/settings?oauth=<provider>&bound=1`。
- 失败时 302 到 `.../settings?oauth=<provider>&error=<reason>`，`reason` 可能是 `not_configured`、`denied`、`token_exchange_failed`、`identity_exists`。

### 4.4 提供方状态

```http
GET /api/oauth/providers
```

```json
{ "ok": true, "providers": { "github": { "name": "GitHub", "configured": true } }, "smtp": false }
```

---

## 五、Infinity OAuth（可作为他人接入的身份提供方）

### 5.1 授权页

```http
GET /api/oauth/infinity/authorize?client_id=infinity-portal&redirect_uri=...&state=...&scope=profile%20email&product=infinity
```

未登录会先跳登录页；已登录展示同意页面，包含当前账号与申请的 scope 列表。

### 5.2 用户决定

```http
POST /api/oauth/infinity/decision
Content-Type: application/x-www-form-urlencoded

decision=allow&client_id=infinity-portal&redirect_uri=...&state=...&scope=profile email&product=infinity
```

允许则 302 到 `redirect_uri?code=<授权码>&state=<原样回传>`；拒绝回 `error=access_denied`。授权码 5 分钟有效且只能使用一次。

### 5.3 换取令牌

```http
POST /api/oauth/infinity/token
{ "grant_type": "authorization_code", "code": "...", "client_id": "infinity-portal", "client_secret": "...", "redirect_uri": "..." }
```

```json
{ "ok": true, "access_token": "ioa_...", "token_type": "Bearer", "expires_in": 3600, "scope": "profile email" }
```

### 5.4 读取身份

```http
GET /api/oauth/infinity/userinfo
Authorization: Bearer ioa_...
```

```json
{ "sub": "demo", "name": "Demo", "email": "demo@example.com", "namespace": "infinity", "scope": "profile email", "email_verified": true }
```

---

## 六、Ologin（跨站登录）页面约定

Infinity 提供两个页面供外部系统引导用户完成登录或授权：

| 页面 | 用途 | 查询参数 |
| --- | --- | --- |
| `/login/oauth` | 在线验证：确认某人是否已登录，并把身份回传给业务方 | `redirecturl`、`token`、`from`、`timeout`、`auther` |
| `/login/ologin` | 在线登录：在 Infinity 页面上输入账号密码（含两步验证），完成后回跳业务方 | `redirecturl`、`token`、`from`、`auther`、`timeout` |

约定：

1. 业务方生成 `token`（`ioat-<有效期>-<base64>`）并拼进链接，有效期到期后页面直接跳到 `/timeout`。
2. `redirecturl` 是业务方接收结果的地址，Infinity 会在完成后附加 `infinity_user=<用户名>`、`infinity_ns=<命名空间>`、`state=<业务方 state>`。
3. `from` 记录来源页，返回按钮直接回到该地址。
4. 所有页面内的站内跳转都会自动追加 `fromurl` 参数，返回时使用该参数回跳。

---

## 七、邮件接口

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/mail?folder=inbox&q=关键词` | GET | 列表与计数，返回 `address`、`smtp` 状态 |
| `/api/mail/:id` | GET | 单封详情，读取即标记已读 |
| `/api/mail/:id/action` | POST | `archive` / `trash` / `restore` / `unread` / `read` |
| `/api/mail/:id/delete` | POST | 彻底删除 |
| `/api/mail/send` | POST | 真实发信，返回 `delivery: local / smtp / queued` |
| `/api/mail/draft` | POST | 保存草稿 |
| `/api/mail/:id/translate` | POST | 邮件翻译（计入额度） |
| `/api/mail/:id/suggest` | POST | 建议回复（计入额度） |

发送示例：

```http
POST /api/mail/send
{ "to": "someone@infinity.mail", "subject": "标题", "body": "正文", "attachments": [{ "name": "a.txt", "type": "text/plain", "data": "base64" }] }
```

站内地址直接投递到收件人信箱；外部地址在配置 `SMTP_HOST`、`SMTP_PORT`、`SMTP_USER`、`SMTP_PASS`、`SMTP_FROM` 后真实发出，未配置时进入外发队列（`delivery: queued`），不会丢失。

---

## 八、用户设置云端存储（GitHub Releases）

| 接口 | 方法 | 说明 |
| --- | --- | --- |
| `/api/settings` | GET | 读取当前账号设置（`storage: releases`） |
| `/api/settings` | POST | 写入设置，`data:` 壁纸会自动上传并替换为 `release:<assetId>` |
| `/api/uploads` | POST | 上传壁纸，支持 PNG/JPEG/WebP/GIF，最大 6MB |
| `/api/uploads/asset?id=` | GET | 代理读取壁纸资产 |

Release 结构：

```text
settings-<namespace>-<username>/appearance.json
uploads-<namespace>-<username>/wallpaper-<timestamp>.<ext>
```

---

## 九、环境变量一览

| 变量 | 用途 |
| --- | --- |
| `PORT` | 监听端口，默认 8000 |
| `GITHUB_TOKEN` | 账号记录、设置与壁纸写入 GitHub Releases |
| `CHAT_REPO` | 存储仓库，默认 `zssx-2026/infinity-chat-data` |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | GitHub 登录 |
| `DISCORD_OAUTH_CLIENT_ID` / `DISCORD_OAUTH_CLIENT_SECRET` | Discord 登录 |
| `MICROSOFT_OAUTH_CLIENT_ID` / `MICROSOFT_OAUTH_CLIENT_SECRET` | Microsoft 登录 |
| `INFINITY_OAUTH_SECRET` | 本站 OAuth 客户端密钥 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` / `SMTP_SECURE` | 外部邮件投递 |

---

## 十、第三方登录（无需用户提供令牌）

### 10.1 设计

- 用户点「使用 GitHub / Microsoft / Google 登录」→ 跳转对应授权页 → 回跳 `/login/oauth2/callback?code=...&state=...` → 前端用 PKCE 或交换服务换到身份 → 在本站建立会话。
- 用户不需要粘贴任何令牌，也不需要注册任何东西。只有站点所有者需要一次性登记应用并把 client id 写进 `portal/public/assets/oauth-config.json`。

```json
{
  "github": { "clientId": "Iv1.xxx", "exchangeUrl": "https://infinity-studio-craft.github.io/api/oauth/github/exchange" },
  "microsoft": { "clientId": "00000000-0000-0000-0000-000000000000" },
  "google": { "clientId": "xxxx.apps.googleusercontent.com" }
}
```

回调地址统一登记为 `https://<站点域名>/login/oauth2/callback`。

### 10.2 各平台要点

| 平台 | 授权类型 | 是否需要 secret | 说明 |
| --- | --- | --- | --- |
| Microsoft | SPA + PKCE | 否 | 应用注册里把平台选成「单页应用」，回调填上面的地址 |
| Google | Web + PKCE | 否 | 授权类型选「Web 应用」，回调填上面的地址；PKCE 免 secret |
| GitHub | OAuth App | 是（只能放服务端） | 浏览器拿不到 secret，因此走 `exchangeUrl` 交换；`POST {code, redirect_uri}` 返回 `{login,name,email,avatar}` |

Node 服务端已实现 `POST /api/oauth/github/exchange`（带 CORS，全员可用），需要部署环境注入 `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET`。

### 10.3 GitHub 令牌登录（备用）

登录页的「用 GitHub 令牌登录」接受一个 `read:user` 权限的 PAT，服务端用 `GET https://api.github.com/user` 校验后建会话。适合企业内网或不想登记 OAuth 应用的场景。

---

## 十一、InfinityAI 上游模型接口

不再绑定任何单一厂商。控制台 → 概览里有「上游模型接口」：

```json
{ "baseUrl": "https://api.example.com/v1", "apiKey": "sk-...", "model": "genius-1" }
```

保存后对话直接 POST `${baseUrl}/chat/completions`（OpenAI 兼容格式），返回 `{ text, model, usage }`。任何兼容实现都能接：自建 vLLM、Alysis Server Mode、VibeX / RunningHub 的兼容网关、或其它云厂商。未配置时使用内置演示引擎，并明确标注。

服务端部署可用环境变量 `AI_UPSTREAM_URL` 指向同一类接口。
