// Infinity.Inc 门户服务：静态站点 + 令牌 / 账号 / 邮件 / 项目 / 发布 / 推理接口。
// Node.js 20，零外部依赖，监听 PORT（默认 8000）并绑定 0.0.0.0。

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import * as tokens from './lib/tokens.mjs';
import * as store from './lib/store.mjs';
import * as mail from './lib/mail.mjs';
import * as ai from './lib/ai.mjs';
import * as oauth from './lib/oauth.mjs';
import * as security from './lib/security.mjs';
import {
  PRODUCTS,
  PLAN_IDS,
  PLAN_NAMES,
  PLAN_HIGHLIGHTS,
  MODEL_CATALOG,
  QUOTAS,
  modelsForPlan,
  modelById,
  publicModel,
  planOf,
} from './lib/catalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 8000);
const HOST = '0.0.0.0';
const DATA_ROOT = path.join(process.env.TMPDIR || os.tmpdir(), 'infinity-portal');
const SESSION_COOKIE = 'infinity_session';
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

/* ---------------------------------------------------------------- 会话密钥 */

const secret = (() => {
  try {
    const file = path.join(DATA_ROOT, 'session.key');
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch {
    /* 首次运行 */
  }
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    fs.writeFileSync(file, generated, { mode: 0o600 });
  } catch {
    /* 只保存在内存也够用 */
  }
  return generated;
})();

function signSession(username, ns) {
  const payload = Buffer.from(JSON.stringify({ u: username, ns, exp: Date.now() + SESSION_TTL_MS })).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

const NAMESPACE_OF = {
  infinity: 'infinity', infinityos: 'infinity',
  mail: 'mail', studio: 'studio', ai: 'ai', platform: 'ai',
};

function namespaceOf(product) {
  return NAMESPACE_OF[product] || 'infinity';
}

function readSession(req, ns = 'infinity') {
  const cookie = req.headers.cookie || '';
  const name = `${SESSION_COOKIE}_${ns}`;
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(cookie);
  if (!match) return null;
  const [payload, mac] = decodeURIComponent(match[1]).split('.');
  if (!payload || !mac) return null;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!data.exp || data.exp < Date.now()) return null;
  if (data.ns && data.ns !== ns) return null;
  return store.findUser(ns, data.u);
}

/* ------------------------------------------------------------------ 工具函数 */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function fail(res, status, code, message) {
  sendJson(res, status, { ok: false, error_code: code, message });
}

function readBody(req, limit = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      if (/application\/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) {
        return resolve(Object.fromEntries(new URLSearchParams(raw)));
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function setSessionCookie(res, username, ns = 'infinity') {
  const value = encodeURIComponent(signSession(username, ns));
  return {
    'Set-Cookie': `${SESSION_COOKIE}_${ns}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  };
}

function clearSessionCookie(ns = 'infinity') {
  return { 'Set-Cookie': `${SESSION_COOKIE}_${ns}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` };
}

function bearerUser(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? store.userByKey(match[1].trim()) : null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* -------------------------------------------------------------------- 静态站 */

async function serveStatic(req, res, pathname) {
  const clean = pathname.replace(/\\/g, '/');
  const relative = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const target = path.join(PUBLIC_DIR, relative);
  if (!target.startsWith(PUBLIC_DIR)) return fail(res, 403, 'FORBIDDEN', 'Forbidden');

  let filePath = target;
  let stat = null;
  try {
    stat = await fsp.stat(filePath);
    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = await fsp.stat(filePath);
    }
  } catch {
    stat = null;
  }

  if (!stat) {
    const hasExtension = /\.[a-z0-9]{2,8}$/i.test(relative);
    if (hasExtension) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return undefined;
    }
    filePath = path.join(PUBLIC_DIR, 'index.html');
    try {
      stat = await fsp.stat(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return undefined;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    return undefined;
  }

  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    ETag: etag,
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  if (req.method === 'HEAD') {
    res.end();
    return undefined;
  }
  fs.createReadStream(filePath).pipe(res);
  return undefined;
}

/* ------------------------------------------------------------------ 业务接口 */

function catalogPayload() {
  return {
    products: PRODUCTS.map((p) => ({ id: p.id, name: p.name, short: p.short, tagline: p.tagline, entry: p.entry })),
    plans: PLAN_IDS.map((id) => ({ id, name: PLAN_NAMES[id], highlights: PLAN_HIGHLIGHTS })),
    models: MODEL_CATALOG.map(publicModel),
  };
}

function quotaTable(user, product) {
  const plan = user && user.plans ? user.plans[product] || 'free' : 'free';
  const table = QUOTAS[product] || {};
  const base = table[plan] || table.free || {};
  const overrides = user && user.quotaOverrides ? user.quotaOverrides[product] : null;
  return overrides ? { ...base, ...overrides } : { ...base };
}

function quotaPayload(user) {
  if (!user) return null;
  const usage = user.usage || {};
  const ai = usage.ai || {};
  const studio = usage.studio || {};
  const mail = usage.mail || {};
  return {
    ai: { limits: quotaTable(user, 'ai'), usage: { day: ai.day || 0, week: ai.week || 0, month: ai.month || 0, coins: ai.coins || 0 } },
    studio: { limits: quotaTable(user, 'studio'), usage: { ...studio } },
    mail: { limits: quotaTable(user, 'mail'), usage: { ...mail } },
    overrides: user.quotaOverrides ? JSON.parse(JSON.stringify(user.quotaOverrides)) : null,
  };
}

function sessionPayload(user) {
  if (!user) return { authenticated: false };
  return {
    authenticated: true,
    closure: store.closureState(user),
    user: { ...store.publicUser(user), quotas: quotaPayload(user) },
    access: {
      mail: modelsForPlan(planOf(user, 'mail')).map((m) => m.id),
      studio: modelsForPlan(planOf(user, 'studio')).map((m) => m.id),
      ai: modelsForPlan(planOf(user, 'ai')).map((m) => m.id),
    },
  };
}

function guard(res, user) {
  if (!user) {
    fail(res, 401, 'NOT_AUTHENTICATED', '需要登录');
    return false;
  }
  return true;
}

async function handleAuth(req, res, url, body) {
  const route = url.pathname;
  const ns = namespaceOf(body.product || url.searchParams.get('product') || 'infinity');

  if (route === '/api/auth/token' && req.method === 'POST') {
    const kind = body.kind === 'signup' ? 'signup' : 'login';
    const issued = tokens.issue(kind);
    sendJson(res, 200, { ok: true, ...issued, gate: `${kind}-token` });
    return true;
  }

  if (route === '/api/auth/verify' && req.method === 'GET') {
    const kind = url.searchParams.get('kind') === 'signup' ? 'signup' : 'login';
    const result = tokens.verify(url.searchParams.get('token'), kind);
    sendJson(res, result.valid ? 200 : 404, { ok: result.valid, gate: `${kind}-token`, ...result });
    return true;
  }

  if (route === '/api/auth/login' && req.method === 'POST') {
    const check = tokens.verify(body.token, 'login');
    if (!check.valid) {
      fail(res, 404, 'TOKEN_INVALID', 'login-token 校验失败');
      return true;
    }
    const result = store.authenticate({ ns, username: body.username, password: body.password });
    if (!result.ok) {
      const user = store.findUser(ns, body.username);
      const digest = crypto.createHash('sha256').update(String(body.password || '')).digest('hex').slice(0, 16);
      sendJson(res, 513, {
        ok: false,
        error_code: 'account_data_wrong',
        message: '用户名或密码与该账号记录不一致',
        repo: store.repoMeta().name,
        tried: { username: body.username || null, password_digest: digest, account_found: Boolean(user) },
      });
      return true;
    }
    const headers = setSessionCookie(res, result.user.username, ns);
    const twoFactor = result.user.totp && result.user.totp.enabled;
    if (twoFactor) {
      const ticket = store.createLoginTicket(ns, result.user.username);
      sendJson(res, 200, { ok: true, two_factor_required: true, ticket, username: result.user.username, methods: ['totp', 'recovery'] });
      return true;
    }
    sendJson(res, 200, { ok: true, ...sessionPayload(result.user) }, headers);
    return true;
  }

  if (route === '/api/auth/signup' && req.method === 'POST') {
    const check = tokens.verify(body.token, 'signup');
    if (!check.valid) {
      fail(res, 404, 'TOKEN_INVALID', 'signup-token 校验失败');
      return true;
    }
    if (body.provider === 'microsoft') {
      sendJson(res, 239, {
        ok: false,
        error_code: 'Microsoft Auth',
        message: '需要 Microsoft 账户验证',
        provider: 'microsoft',
      });
      return true;
    }
    const created = store.createAccount(ns, {
      username: body.username,
      password: body.password,
      email: body.email,
      displayName: body.display_name,
      birthday: body.birthday,
      locale: body.locale,
    });
    if (!created.ok) {
      const status = created.reason === 'username_taken' ? 409 : 422;
      fail(res, status, created.reason, created.message || '注册信息不符合要求');
      return true;
    }
    const asset = store.publishAccountRecord(created.user);
    const headers = setSessionCookie(res, created.user.username, ns);
    sendJson(
      res,
      200,
      {
        ok: true,
        gate: 'signup-github',
        asset,
        repo: `${store.repoMeta().owner}/${store.repoMeta().name}`,
        ...sessionPayload(created.user),
      },
      headers,
    );
    return true;
  }

  if (route === '/api/auth/signout' && req.method === 'POST') {
    res.setHeader('Set-Cookie', clearSessionCookie(ns)['Set-Cookie']);
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (route === '/api/auth/github/verify' && req.method === 'POST') {
    const check = tokens.verify(body.gate || body.token, 'login');
    if (!check.valid) return fail(res, 404, 'TOKEN_INVALID', 'login-token 校验失败'), true;
    const ghToken = String(body.gh_token || '').trim();
    if (!ghToken) return fail(res, 400, 'GH_TOKEN_MISSING', '缺少 GitHub 令牌'), true;
    let profile;
    try {
      const response = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${ghToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'infinity-portal' },
      });
      if (!response.ok) return fail(res, 401, 'GH_TOKEN_INVALID', 'GitHub 令牌无效'), true;
      profile = await response.json();
    } catch {
      return fail(res, 502, 'GH_UNAVAILABLE', 'GitHub 接口不可达'), true;
    }
    const login = String(profile.login || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 32);
    if (!login) return fail(res, 422, 'INVALID_PROFILE', '无法识别 GitHub 账号'), true;
    const nsFromBody = namespaceOf(body.product || 'infinity');
    let target = store.findUser(nsFromBody, login);
    if (!target) {
      const created = store.createAccount(nsFromBody, {
        username: login,
        email: profile.email || `${login}@github.oauth`,
        displayName: profile.name || login,
        provider: 'github',
      });
      if (!created.ok) return fail(res, 422, created.reason, '账号无法创建'), true;
      target = created.user;
    }
    store.addIdentity(target, { type: 'github', value: login, label: profile.name || login, verified: true });
    if (profile.email) store.markEmailVerified(target, profile.email);
    const headers = setSessionCookie(res, target.username, nsFromBody);
    sendJson(res, 200, { ok: true, ...sessionPayload(target) }, headers);
    return true;
  }

  if (route === '/api/auth/password/change' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    if (!store.checkPassword(user, body.current)) return fail(res, 403, 'PASSWORD_WRONG', '当前密码不正确'), true;
    const policy = passwordPolicy(body.next, user);
    if (!policy.ok) return fail(res, 422, 'weak_password', policy.message), true;
    store.setPassword(user, body.next);
    mail.systemMail(user, { subject: '密码已修改', body: `账号 ${user.username} 的登录密码刚刚被修改。\n\n如果不是你本人操作，请立刻重置密码并开启两步验证。` });
    sendJson(res, 200, { ok: true, changed_at: Date.now() });
    return true;
  }

  if (route === '/api/auth/password/code' && req.method === 'POST') {
    const target = store.findUserByEmail(ns, body.email);
    if (target) {
      const issued = store.issueCode(ns, 'reset', target.email, 900);
      mail.verifyMail(target, issued.code, '重置密码');
    }
    sendJson(res, 200, { ok: true, delivery: target ? 'sent' : 'none', expires_in: 900 });
    return true;
  }

  if (route === '/api/auth/password/reset' && req.method === 'POST') {
    const target = store.findUserByEmail(ns, body.email);
    if (!target) return fail(res, 404, 'ACCOUNT_NOT_FOUND', '该邮箱没有对应账号'), true;
    const consumed = store.consumeCode(ns, 'reset', target.email, body.code);
    if (!consumed.ok) return fail(res, 422, consumed.reason, '验证码不可用'), true;
    const policy = passwordPolicy(body.next, target);
    if (!policy.ok) return fail(res, 422, 'weak_password', policy.message), true;
    store.setPassword(target, body.next);
    mail.systemMail(target, { subject: '密码已重置', body: '你的密码刚刚通过邮箱验证码重置完成。如果不是你本人操作，请立刻联系管理员。' });
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (route === '/api/auth/email/code' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const target = String(body.email || user.email || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(target)) return fail(res, 422, 'INVALID_EMAIL', '邮箱格式不正确'), true;
    const owner = store.findUserByEmail(ns, target);
    if (owner && owner.username !== user.username) return fail(res, 409, 'EMAIL_TAKEN', '该邮箱已绑定其他账号'), true;
    const issued = store.issueCode(ns, 'verify', target);
    const address = mail.addressOf(user);
    const delivery = mail.deliver({
      from: `${user.display_name || user.username} <${address.email}>`,
      to: target,
      subject: `Infinity 验证码 ${issued.code}`,
      body: `你好 ${user.display_name || user.username}：\n\n你正在验证邮箱 ${target}，验证码是 ${issued.code}，10 分钟内有效。\n\nInfinity Account`,
      labels: ['安全'],
    });
    sendJson(res, 200, { ok: true, delivery: delivery.delivery, expires_in: 600 });
    return true;
  }

  if (route === '/api/auth/email/verify' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const target = String(body.email || user.email || '').trim();
    const consumed = store.consumeCode(ns, 'verify', target, body.code);
    if (!consumed.ok) return fail(res, 422, consumed.reason, '验证码不可用'), true;
    if (target.toLowerCase() !== String(user.email || '').toLowerCase()) store.addIdentity(user, { type: 'email', value: target, label: target });
    store.markEmailVerified(user, target);
    sendJson(res, 200, { ok: true, ...sessionPayload(user) });
    return true;
  }

  if (route === '/api/auth/login/2fa' && req.method === 'POST') {
    const ticket = store.readLoginTicket(body.ticket);
    if (!ticket) return fail(res, 401, 'TICKET_EXPIRED', '验证超时，请重新登录'), true;
    const user = store.findUser(ticket.ns, ticket.username);
    if (!user || !user.totp || !user.totp.enabled) return fail(res, 401, 'TOTP_NOT_ENABLED', '账号没有开启两步验证'), true;
    const code = String(body.code || '').trim();
    let passed = security.verifyTotp(user.totp.secret, code);
    if (!passed && code) {
      const index = security.matchRecoveryCode(user.totp.recovery, code);
      if (index >= 0) {
        user.totp.recovery.splice(index, 1);
        user.updated_at = Date.now();
        passed = true;
      }
    }
    if (!passed) return fail(res, 401, 'TOTP_WRONG', '验证码不正确'), true;
    store.dropLoginTicket(body.ticket);
    const headers = setSessionCookie(res, user.username, ticket.ns);
    sendJson(res, 200, { ok: true, ...sessionPayload(user) }, headers);
    return true;
  }

  if (route === '/api/auth/totp' && req.method === 'GET') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    sendJson(res, 200, {
      ok: true,
      enabled: Boolean(user.totp && user.totp.enabled),
      recovery_remaining: user.totp && Array.isArray(user.totp.recovery) ? user.totp.recovery.length : 0,
    });
    return true;
  }

  if (route === '/api/auth/totp/setup' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const secret = security.generateSecret();
    user.totp = { ...(user.totp || {}), pending: secret, enabled: Boolean(user.totp && user.totp.enabled) };
    store.updateUser(user, {});
    const account = `${user.username}@infinity.mail`;
    sendJson(res, 200, { ok: true, secret, otpauth: security.otpauthUrl({ secret, account }), account });
    return true;
  }

  if (route === '/api/auth/totp/enable' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const secret = user.totp && user.totp.pending;
    if (!secret) return fail(res, 409, 'TOTP_NOT_STARTED', '请先生成密钥'), true;
    if (!security.verifyTotp(secret, body.code)) return fail(res, 422, 'TOTP_WRONG', '验证码不正确'), true;
    const recovery = security.generateRecoveryCodes(10);
    user.totp = { enabled: true, secret, recovery: security.sealRecoveryCodes(recovery), created_at: Date.now() };
    user.settings.two_factor = true;
    store.updateUser(user, {});
    sendJson(res, 200, { ok: true, recovery });
    return true;
  }

  if (route === '/api/auth/totp/disable' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const secret = user.totp && user.totp.secret;
    const code = String(body.code || '').trim();
    const recoveryOk = secret ? security.matchRecoveryCode(user.totp.recovery, code) >= 0 : false;
    if (!(secret && security.verifyTotp(secret, code)) && !recoveryOk) return fail(res, 422, 'TOTP_WRONG', '验证码不正确'), true;
    user.totp = null;
    user.settings.two_factor = false;
    store.updateUser(user, {});
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (route === '/api/auth/recovery/regenerate' && req.method === 'POST') {
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    if (!user.totp || !user.totp.enabled) return fail(res, 409, 'TOTP_NOT_ENABLED', '账号没有开启两步验证'), true;
    const code = String(body.code || '').trim();
    if (!security.verifyTotp(user.totp.secret, code)) return fail(res, 422, 'TOTP_WRONG', '验证码不正确'), true;
    const recovery = security.generateRecoveryCodes(10);
    user.totp.recovery = security.sealRecoveryCodes(recovery);
    store.updateUser(user, {});
    sendJson(res, 200, { ok: true, recovery });
    return true;
  }

  return false;
}

function passwordPolicy(password, user) {
  const value = String(password || '');
  const issues = [];
  if (value.length < 8) issues.push('至少 8 位');
  if (!/[a-z]/i.test(value)) issues.push('包含字母');
  if (!/\d/.test(value)) issues.push('包含数字');
  if (user && value.toLowerCase().includes(String(user.username).toLowerCase())) issues.push('不能包含用户名');
  return { ok: issues.length === 0, message: issues.length ? `密码需要${issues.join('、')}` : '' };
}

function originOf(req) {
  const proto = (req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1').split(',')[0].trim();
  return `${proto}://${host}`;
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function accountPath(product) {
  return product === 'mail' ? '/mail/account' : '/account';
}

const ssoStates = new Map();
const oauthCodes = new Map();
const oauthTokens = new Map();

function productEntry(product) {
  switch (product) {
    case 'mail': return '/mail';
    case 'studio': return '/studio';
    case 'infinityos': return '/infinityos';
    case 'ai': return '/ai/platform/console';
    case 'arc': return '/arc/console';
    default: return '/account';
  }
}

async function handleOauth(req, res, url, body) {
  const route = url.pathname;
  const user = readSession(req, namespaceOf((body && body.product) || url.searchParams.get('product') || 'infinity'));

  if (route === '/api/oauth/github/exchange' && req.method === 'POST') {
    const clientId = process.env.GITHUB_OAUTH_CLIENT_ID || '';
    const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET || '';
    if (!clientId || !clientSecret) return fail(res, 409, 'not_configured', 'GitHub OAuth 未配置'), true;
    const code = String((body && body.code) || '');
    if (!code) return fail(res, 400, 'code_missing', '缺少授权码'), true;
    try {
      const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: body.redirect_uri }),
      });
      const tokenData = await tokenResponse.json();
      if (!tokenData.access_token) return fail(res, 401, 'token_exchange_failed', 'GitHub 授权码无效'), true;
      const profile = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'infinity-portal' },
      }).then((item) => item.json());
      let email = profile.email || '';
      if (!email) {
        const emails = await fetch('https://api.github.com/user/emails', {
          headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'infinity-portal' },
        }).then((item) => (item.ok ? item.json() : []));
        if (Array.isArray(emails)) email = (emails.find((item) => item.primary && item.verified) || emails[0] || {}).email || '';
      }
      sendJson(res, 200, { login: profile.login, name: profile.name || profile.login, email, avatar: profile.avatar_url || '' });
    } catch {
      fail(res, 502, 'github_unavailable', 'GitHub 接口不可达');
    }
    return true;
  }

  if (route === '/api/oauth/providers' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, providers: oauth.status(), smtp: mail.smtpReady() });
    return true;
  }

  const start = /^\/api\/oauth\/([a-z]+)\/start$/.exec(route);
  if (start && req.method === 'GET') {
    const provider = start[1];
    const product = url.searchParams.get('product') || 'infinity';
    const mode = url.searchParams.get('mode') === 'bind' ? 'bind' : 'login';
    if (provider === 'infinity') {
      const clientId = url.searchParams.get('client_id') || 'infinity-portal';
      const redirectUri = url.searchParams.get('redirect_uri') || `${originOf(req)}/api/oauth/infinity/callback`;
      const state = crypto.randomBytes(18).toString('hex');
      const wanted = url.searchParams.get('redirect') || '';
      ssoStates.set(state, { product, redirect: wanted.startsWith('/') ? wanted : '', expires: Date.now() + 10 * 60 * 1000 });
      const target = `${originOf(req)}/api/oauth/infinity/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, scope: 'profile email', product, mode })}`;
      redirect(res, target);
      return true;
    }
    const result = oauth.start(provider, { origin: originOf(req), product, mode, ns: namespaceOf(product) });
    if (!result.ok) {
      const back = `${originOf(req)}${accountPath(product)}/settings?oauth=${provider}&error=${result.reason}`;
      redirect(res, back);
      return true;
    }
    redirect(res, result.url);
    return true;
  }

  const callback = /^\/api\/oauth\/([a-z]+)\/callback$/.exec(route);
  if (callback && req.method === 'GET') {
    const provider = callback[1];
    if (provider === 'infinity') {
      const state = url.searchParams.get('state') || '';
      const saved = ssoStates.get(state);
      if (saved && saved.expires < Date.now()) ssoStates.delete(state);
      const record = saved && saved.expires >= Date.now() ? saved : null;
      if (saved && record) ssoStates.delete(state);
      const product = record ? record.product : (url.searchParams.get('product') || 'infinity');
      const ns = namespaceOf(product);
      const back = record && record.redirect ? record.redirect : `${productEntry(product)}`;
      if (url.searchParams.get('error')) {
        redirect(res, `${originOf(req)}${productEntry(product)}?sso=denied`);
        return true;
      }
      const code = url.searchParams.get('code') || '';
      const redeemed = oauth.infinityRedeemCode({ code, clientId: 'infinity-portal', clientSecret: process.env.INFINITY_OAUTH_SECRET || 'infinity-portal-local' });
      if (!redeemed.ok) return fail(res, 401, redeemed.reason, 'Infinity 授权失败'), true;
      const identity = oauth.infinityUserFor(redeemed.access_token);
      const user = identity ? store.ensureLinkedAccount(identity.ns, identity.username, ns) : null;
      if (!user) return fail(res, 401, 'ACCOUNT_NOT_FOUND', '未找到授权账号'), true;
      const headers = setSessionCookie(res, user.username, ns);
      if (!record) {
        sendJson(res, 200, { ok: true, ...sessionPayload(user) }, headers);
        return true;
      }
      res.writeHead(302, { ...headers, Location: back.startsWith('/') ? `${originOf(req)}${back}` : `${originOf(req)}${productEntry(product)}` });
      res.end();
      return true;
    }
    const record = oauth.consumeState(url.searchParams.get('state'));
    if (!record) {
      redirect(res, `${originOf(req)}/login/step1?error=oauth_state`);
      return true;
    }
    const code = url.searchParams.get('code') || '';
    if (!code) {
      redirect(res, `${originOf(req)}${accountPath(record.product)}/settings?oauth=${provider}&error=denied`);
      return true;
    }
    const result = await oauth.callback(provider, { origin: originOf(req), code });
    if (!result.ok) {
      redirect(res, `${originOf(req)}${accountPath(record.product)}/settings?oauth=${provider}&error=${result.reason}`);
      return true;
    }
    const ns = record.ns;
    if (record.mode === 'bind') {
      const session = readSession(req, ns);
      if (!session) {
        redirect(res, `${originOf(req)}/login/step1?error=login_required`);
        return true;
      }
      const added = store.addIdentity(session, { type: provider, value: result.profile.login, label: result.profile.name || result.profile.login, verified: true });
      if (!added.ok) {
        redirect(res, `${originOf(req)}${accountPath(record.product)}/settings?oauth=${provider}&error=${added.reason}`);
        return true;
      }
      redirect(res, `${originOf(req)}${accountPath(record.product)}/settings?oauth=${provider}&bound=1`);
      return true;
    }
    let target = store.findUser(ns, result.profile.login);
    if (!target) {
      const created = store.createAccount(ns, {
        username: result.profile.login,
        email: result.profile.email || `${result.profile.login}@${provider}.oauth`,
        displayName: result.profile.name,
        provider,
      });
      if (!created.ok) {
        redirect(res, `${originOf(req)}/login/step1?error=username_taken`);
        return true;
      }
      target = created.user;
    }
    store.addIdentity(target, { type: provider, value: result.profile.login, label: result.profile.name || result.profile.login, verified: true });
    if (result.profile.email) store.markEmailVerified(target, result.profile.email);
    const headers = setSessionCookie(res, target.username, ns);
    res.writeHead(302, { ...headers, Location: `${originOf(req)}${accountPath(record.product)}` });
    res.end();
    return true;
  }

  if (route === '/api/oauth/apps' && req.method === 'GET') {
    if (!guard(res, user)) return true;
    sendJson(res, 200, { ok: true, apps: store.listOAuthApps(user) });
    return true;
  }

  if (route === '/api/oauth/apps' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const created = store.createOAuthApp(user, { name: body.name, redirectUris: body.redirect_uris });
    if (!created.ok) {
      const messages = {
        NAME_REQUIRED: '应用名称至少 2 个字',
        REDIRECT_REQUIRED: '至少填写一个回调地址',
        BAD_REDIRECT: `回调地址不合法：${created.uri || ''}`,
        TOO_MANY_APPS: '每个账号最多 10 个应用',
      };
      return fail(res, created.reason === 'TOO_MANY_APPS' ? 409 : 422, created.reason, messages[created.reason] || '无法创建应用');
    }
    sendJson(res, 200, { ok: true, app: created.app, client_secret: created.clientSecret });
    return true;
  }

  if (route === '/api/oauth/apps/rotate' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const rotated = store.rotateOAuthAppSecret(user, body.client_id);
    if (!rotated) return fail(res, 404, 'APP_NOT_FOUND', '应用不存在');
    sendJson(res, 200, { ok: true, app: rotated.app, client_secret: rotated.clientSecret });
    return true;
  }

  if (route === '/api/oauth/apps/delete' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (!store.deleteOAuthApp(user, body.client_id)) return fail(res, 404, 'APP_NOT_FOUND', '应用不存在');
    sendJson(res, 200, { ok: true, removed: true });
    return true;
  }

  if (route === '/api/oauth/authorize' && req.method === 'GET') {
    const app = store.findOAuthApp(url.searchParams.get('client_id'));
    if (!app) return fail(res, 404, 'UNKNOWN_CLIENT', '未注册的 client_id');
    const redirectUri = String(url.searchParams.get('redirect_uri') || '');
    if (!app.redirect_uris.includes(redirectUri)) return fail(res, 400, 'BAD_REDIRECT', 'redirect_uri 不在白名单里');
    sendJson(res, 200, {
      ok: true,
      app: { client_id: app.client_id, name: app.name },
      redirect_uri: redirectUri,
      scope: String(url.searchParams.get('scope') || 'profile email').split(/\s+/).filter(Boolean),
      state: url.searchParams.get('state') || '',
      authenticated: Boolean(user),
      user: user ? { sub: user.username, name: user.display_name, email: user.email } : null,
      consented: Boolean(user && app.consents && app.consents[store.oauthOwnerKey(user)]),
    });
    return true;
  }

  if (route === '/api/oauth/authorize/decision' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const app = store.findOAuthApp(body.client_id);
    if (!app) return fail(res, 404, 'UNKNOWN_CLIENT', '未注册的 client_id');
    const redirectUri = String(body.redirect_uri || '');
    if (!app.redirect_uris.includes(redirectUri)) return fail(res, 400, 'BAD_REDIRECT', 'redirect_uri 不在白名单里');
    const target = new URL(redirectUri);
    if (body.state) target.searchParams.set('state', String(body.state));
    if (String(body.decision || '') !== 'approve') {
      target.searchParams.set('error', 'access_denied');
      sendJson(res, 200, { ok: true, redirect: target.toString() });
      return true;
    }
    const code = `inf_authorize_${crypto.randomBytes(12).toString('hex')}`;
    oauthCodes.set(code, {
      client_id: app.client_id,
      redirect_uri: redirectUri,
      scope: String(body.scope || 'profile email').split(/\s+/).filter(Boolean),
      owner: store.oauthOwnerKey(user),
      expires: Date.now() + 10 * 60 * 1000,
    });
    store.recordOAuthConsent(app, store.oauthOwnerKey(user));
    target.searchParams.set('code', code);
    sendJson(res, 200, { ok: true, redirect: target.toString(), code });
    return true;
  }

  if (route === '/api/oauth/token' && req.method === 'POST') {
    const app = store.findOAuthApp(body.client_id);
    if (!app) return fail(res, 401, 'UNKNOWN_CLIENT', '未注册的 client_id');
    if (!store.verifyOAuthAppSecret(app, body.client_secret)) return fail(res, 401, 'INVALID_CLIENT', 'client_secret 不正确');
    if (String(body.grant_type || 'authorization_code') !== 'authorization_code') return fail(res, 400, 'UNSUPPORTED_GRANT', '只支持 authorization_code');
    const record = oauthCodes.get(String(body.code || ''));
    if (!record || record.expires < Date.now()) return fail(res, 400, 'INVALID_CODE', '授权码无效或已过期');
    if (record.client_id !== app.client_id) return fail(res, 400, 'INVALID_CODE', '授权码不属于该应用');
    if (body.redirect_uri && body.redirect_uri !== record.redirect_uri) return fail(res, 400, 'BAD_REDIRECT', 'redirect_uri 不匹配');
    oauthCodes.delete(String(body.code || ''));
    const accessToken = `inf_at_${crypto.randomBytes(20).toString('hex')}`;
    oauthTokens.set(accessToken, { owner: record.owner, scope: record.scope, client_id: app.client_id, expires: Date.now() + 3600 * 1000 });
    sendJson(res, 200, { ok: true, access_token: accessToken, token_type: 'Bearer', expires_in: 3600, scope: record.scope.join(' ') });
    return true;
  }

  if (route === '/api/oauth/userinfo' && req.method === 'GET') {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const record = match ? oauthTokens.get(match[1].trim()) : null;
    if (!record || record.expires < Date.now()) return fail(res, 401, 'INVALID_TOKEN', '访问令牌无效或已过期');
    const [ns, username] = record.owner.split(':');
    const owner = store.findUser(ns, username);
    if (!owner) return fail(res, 401, 'INVALID_TOKEN', '账号不存在');
    sendJson(res, 200, { ok: true, sub: owner.username, name: owner.display_name, email: owner.email, scope: record.scope, email_verified: Boolean(owner.email_verified) });
    return true;
  }

  if (route === '/api/oauth/infinity/authorize' && req.method === 'GET') {
    const clientId = url.searchParams.get('client_id') || '';
    const redirectUri = url.searchParams.get('redirect_uri') || '';
    const state = url.searchParams.get('state') || '';
    const scope = url.searchParams.get('scope') || 'profile email';
    if (!oauth.infinityKnownClient(clientId)) return fail(res, 400, 'UNKNOWN_CLIENT', '未注册的客户端'), true;
    const product = url.searchParams.get('product') || 'infinity';
    const user = readSession(req, 'infinity');
    if (!user) {
      redirect(res, `${originOf(req)}/login/step1?next=${encodeURIComponent(url.pathname + url.search)}`);
      return true;
    }
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Infinity 授权</title><link rel="stylesheet" href="/assets/app.css"></head>
<body data-page="login"><main style="max-width:440px;margin:12vh auto;padding:0 20px">
<div class="card" style="padding:26px">
<h2 style="margin:0 0 8px">授权 ${clientId}</h2>
<p class="small faint">${{ 'profile': user.display_name || user.username, 'email': user.email }['profile']} · ${user.email || '未绑定邮箱'}</p>
<p style="margin:16px 0 6px">${clientId} 请求访问：</p>
<ul class="small" style="margin:0 0 18px 18px">${scope.split(' ').map((item) => `<li>${item}</li>`).join('')}</ul>
<form method="POST" action="/api/oauth/infinity/decision" class="row">
<input type="hidden" name="client_id" value="${clientId}"><input type="hidden" name="redirect_uri" value="${redirectUri}">
<input type="hidden" name="state" value="${state}"><input type="hidden" name="scope" value="${scope}">
<input type="hidden" name="product" value="${product}">
<button class="btn primary" name="decision" value="allow">允许</button>
<button class="btn ghost" name="decision" value="deny">拒绝</button>
</form></div></main></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
    return true;
  }

  if (route === '/api/oauth/infinity/decision' && req.method === 'POST') {
    const form = typeof body === 'string' ? Object.fromEntries(new URLSearchParams(body)) : body;
    const user = readSession(req, 'infinity');
    const target = new URL(form.redirect_uri);
    if (form.decision === 'allow' && user) {
      const code = oauth.infinityIssueCode({ user, ns: 'infinity', clientId: form.client_id, redirectUri: form.redirect_uri, scope: form.scope });
      target.searchParams.set('code', code);
    } else {
      target.searchParams.set('error', 'access_denied');
    }
    if (form.state) target.searchParams.set('state', form.state);
    redirect(res, target.toString());
    return true;
  }

  if (route === '/api/oauth/infinity/token' && req.method === 'POST') {
    const form = typeof body === 'string' ? Object.fromEntries(new URLSearchParams(body)) : body;
    if (form.grant_type && form.grant_type !== 'authorization_code') return fail(res, 400, 'unsupported_grant_type', '只支持授权码'), true;
    const result = oauth.infinityRedeemCode({
      code: form.code,
      clientId: form.client_id,
      clientSecret: form.client_secret,
      redirectUri: form.redirect_uri || '',
    });
    if (!result.ok) return fail(res, 400, result.reason, '授权码不可用'), true;
    sendJson(res, 200, result);
    return true;
  }

  if (route === '/api/oauth/infinity/userinfo' && req.method === 'GET') {
    const header = req.headers.authorization || '';
    const match = /^Bearer\s+(.+)$/i.exec(header);
    const record = match ? oauth.infinityUserFor(match[1].trim()) : null;
    if (!record) return fail(res, 401, 'invalid_token', '令牌无效'), true;
    const user = store.findUser(record.ns, record.username);
    if (!user) return fail(res, 404, 'ACCOUNT_NOT_FOUND', '账号不存在'), true;
    sendJson(res, 200, { sub: user.username, name: user.display_name, email: user.email, namespace: record.ns, scope: record.scope, email_verified: Boolean(user.email_verified) });
    return true;
  }

  if (route === '/api/account/identities' && req.method === 'GET') {
    const ns = namespaceOf(url.searchParams.get('product') || 'infinity');
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    sendJson(res, 200, { ok: true, identities: store.listIdentities(user), providers: oauth.status(), email_verified: Boolean(user.email_verified) });
    return true;
  }

  if (route === '/api/account/identities/bind' && req.method === 'POST') {
    const ns = namespaceOf(body.product || 'infinity');
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const type = String(body.type || '');
    if (type === 'password') {
      const policy = passwordPolicy(body.next, user);
      if (!policy.ok) return fail(res, 422, 'weak_password', policy.message), true;
      store.setPassword(user, body.next);
      sendJson(res, 200, { ok: true, identities: store.listIdentities(user) });
      return true;
    }
    if (type === 'email') {
      return fail(res, 400, 'USE_EMAIL_FLOW', '邮箱绑定请走验证码流程'), true;
    }
    if (type === 'infinity') {
      const url = `${originOf(req)}/api/oauth/infinity/authorize?${new URLSearchParams({ client_id: 'infinity-portal', redirect_uri: `${originOf(req)}/api/oauth/infinity/callback`, state: crypto.randomBytes(12).toString('hex'), scope: 'profile email', product: body.product || 'infinity', mode: 'bind' })}`;
      sendJson(res, 200, { ok: true, redirect: url });
      return true;
    }
    if (!oauth.PROVIDER_IDS.includes(type)) return fail(res, 400, 'UNSUPPORTED_PROVIDER', '不支持的方式'), true;
    const result = oauth.start(type, { origin: originOf(req), product: body.product || 'infinity', mode: 'bind', ns });
    if (!result.ok) return fail(res, 409, result.reason, `${oauth.providerName(type)} 尚未配置客户端凭据`), true;
    sendJson(res, 200, { ok: true, redirect: result.url });
    return true;
  }

  if (route === '/api/account/identities/unbind' && req.method === 'POST') {
    const ns = namespaceOf(body.product || 'infinity');
    const user = readSession(req, ns);
    if (!guard(res, user)) return true;
    const result = store.removeIdentity(user, body.id);
    if (!result.ok) return fail(res, 409, result.reason, result.reason === 'last_identity' ? '至少要保留一种登录方式' : '无法解绑该身份'), true;
    sendJson(res, 200, { ok: true, identities: store.listIdentities(user) });
    return true;
  }

  return false;
}

async function handleApi(req, res, url) {
  const route = url.pathname;
  await store.ready();

  let body = {};
  if (req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT') {
    try {
      body = await readBody(req);
    } catch (error) {
      fail(res, error.message === 'payload_too_large' ? 413 : 400, 'BAD_REQUEST', '请求体不可解析');
      return true;
    }
  }

  const ns = namespaceOf(body.product || url.searchParams.get('product') || 'infinity');
  const user = readSession(req, ns);

  if (route === '/api/health') {
    sendJson(res, 200, { ok: true, uptime: Math.round(process.uptime()) });
    return true;
  }
  if (route === '/api/catalog') {
    sendJson(res, 200, { ok: true, ...catalogPayload() });
    return true;
  }
  if (route === '/api/session') {
    sendJson(res, 200, { ok: true, ...sessionPayload(user) });
    return true;
  }
  if (route === '/api/tokens') {
    sendJson(res, 200, { ok: true, ...tokens.snapshot() });
    return true;
  }

  if (route.startsWith('/api/auth/')) {
    if (await handleAuth(req, res, url, body)) return true;
  }

  if (route.startsWith('/api/oauth/') || route.startsWith('/api/account/identities')) {
    if (await handleOauth(req, res, url, body)) return true;
  }

  if (route === '/api/settings' || route === '/api/uploads' || route === '/api/uploads/asset') {
    if (!guard(res, user)) return true;
    if (await handleUserCloud(req, res, url, user, body)) return true;
  }

  if (route === '/api/account/reopen' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const result = store.reopenAccount(user);
    if (!result.ok) return fail(res, 409, result.reason, '账户已超过可恢复期限'), true;
    sendJson(res, 200, { ok: true, ...sessionPayload(user) });
    return true;
  }

  if (route === '/api/cloud') {
    if (req.method === 'GET') {
      sendJson(res, 200, { ok: true, configured: Boolean(process.env.GITHUB_TOKEN), repo: process.env.CHAT_REPO || 'zssx-2026/infinity-chat-data', managed: 'server', last: store.cloudLastPushAt() });
      return true;
    }
    return fail(res, 409, 'SERVER_MANAGED', '该站点的云端存储由部署环境配置'), true;
  }

  if (route === '/api/cloud/sync' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const result = await store.syncNow();
    sendJson(res, result.ok ? 200 : 502, { ok: result.ok, configured: Boolean(process.env.GITHUB_TOKEN), repo: process.env.CHAT_REPO || 'zssx-2026/infinity-chat-data', managed: 'server', last: store.cloudLastPushAt(), result });
    return true;
  }

  if (route === '/api/account' && req.method === 'GET') {
    if (!guard(res, user)) return true;
    sendJson(res, 200, { ok: true, ...sessionPayload(user) });
    return true;
  }

  if (route === '/api/account' && req.method === 'PATCH') {
    if (!guard(res, user)) return true;
    const updated = store.updateUser(user, body);
    sendJson(res, 200, { ok: true, user: updated });
    return true;
  }

  if (route === '/api/account/close' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (String(body.confirm || '').trim().toLowerCase() !== user.username) {
      fail(res, 400, 'CONFIRM_MISMATCH', '需要输入完整用户名确认');
      return true;
    }
    store.closeAccount(user);
    res.setHeader('Set-Cookie', clearSessionCookie(ns)['Set-Cookie']);
    sendJson(res, 200, { ok: true, closed: true });
    return true;
  }

  if (route === '/api/billing/subscribe' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const product = ['mail', 'studio', 'ai'].includes(body.product) ? body.product : null;
    const plan = PLAN_IDS.includes(body.plan) ? body.plan : null;
    if (!product || !plan) {
      fail(res, 400, 'INVALID_PLAN', '订阅参数无效');
      return true;
    }
    store.setPlan(user, product, plan);
    sendJson(res, 200, { ok: true, subscription: { product, plan, cycle: body.cycle === 'yearly' ? 'yearly' : 'monthly' }, user: store.publicUser(user) });
    return true;
  }

  if (route === '/api/dev/account' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (user.role !== 'developer') return fail(res, 403, 'FORBIDDEN', '没有权限');
    if (body.plans && typeof body.plans === 'object') {
      for (const product of ['infinity', 'mail', 'studio', 'infinityos', 'ai', 'arc']) {
        if (PLAN_IDS.includes(body.plans[product])) user.plans[product] = body.plans[product];
      }
    }
    if (typeof body.unlimited === 'boolean') user.unlimited = body.unlimited;
    sendJson(res, 200, { ok: true, user: { ...store.publicUser(user), quotas: quotaPayload(user) } });
    return true;
  }

  if (route === '/api/dev/quota' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (user.role !== 'developer') { fail(res, 403, 'FORBIDDEN', '没有权限'); return true; }
    const product = ['studio', 'mail', 'ai'].includes(body.quotaProduct) ? body.quotaProduct : null;
    const key = String(body.key || '');
    const value = Number(body.value);
    if (!product || !key || !Number.isFinite(value) || value < -1) { fail(res, 422, 'INVALID_QUOTA', '额度参数无效'); return true; }
    const allowed = Object.keys((QUOTAS[product] || {}).free || {});
    if (!allowed.includes(key)) { fail(res, 422, 'INVALID_QUOTA', '未知额度项'); return true; }
    store.setQuotaOverride(user, product, key, value);
    sendJson(res, 200, { ok: true, quotas: quotaPayload(user), user: { ...store.publicUser(user), quotas: quotaPayload(user) } });
    return true;
  }

  if (route === '/api/dev/usage' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (user.role !== 'developer') { fail(res, 403, 'FORBIDDEN', '没有权限'); return true; }
    if (body.product && body.key) {
      const product = ['studio', 'mail', 'ai'].includes(body.product) ? body.product : null;
      const key = String(body.key);
      const value = Number(body.value);
      if (!product || !key || !Number.isFinite(value)) { fail(res, 422, 'INVALID_USAGE', '用量参数无效'); return true; }
      store.setUsage(user, product, key, value);
    } else {
      store.resetUsage(user);
    }
    sendJson(res, 200, { ok: true, usage: JSON.parse(JSON.stringify(user.usage)), quotas: quotaPayload(user) });
    return true;
  }

  if (route === '/api/ai/upstream' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, ...upstreamStatus(user) });
    return true;
  }

  if (route === '/api/ai/upstream' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (envUpstream()) return fail(res, 409, 'managed_by_server', '上游接口由服务端环境变量管理');
    const saved = store.setAiUpstream(user, body || {});
    if (!saved || saved.error) return fail(res, 422, saved && saved.error ? saved.error : 'INVALID_UPSTREAM', '接口地址必须是 http(s) 地址');
    sendJson(res, 200, { ok: true, ...upstreamStatus(user) });
    return true;
  }

  if (route === '/api/ai/relay' && req.method === 'POST') {
    await aiRelay(req, res, body, user);
    return true;
  }

  if (route === '/api/mail/relay' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, configured: mail.smtpReady(), managed: 'server' });
    return true;
  }

  if (route === '/api/mail' && req.method === 'GET') {
    if (!guard(res, user)) return true;
    sendJson(res, 200, {
      ok: true,
      ...mail.list(user, { folder: url.searchParams.get('folder') || '', query: url.searchParams.get('q') || '' }),
      address: mail.addressOf(user),
      smtp: mail.smtpReady(),
    });
    return true;
  }

  const mailRemove = /^\/api\/mail\/([A-Za-z0-9_-]+)\/delete$/.exec(route);
  if (mailRemove && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const removed = mail.remove(user, mailRemove[1]);
    if (!removed) return fail(res, 404, 'MAIL_NOT_FOUND', '邮件不存在');
    sendJson(res, 200, { ok: true });
    return true;
  }

  const mailItem = /^\/api\/mail\/([A-Za-z0-9_-]+)$/.exec(route);
  if (mailItem && req.method === 'GET') {
    if (!guard(res, user)) return true;
    const item = mail.get(user, mailItem[1]);
    if (!item) return fail(res, 404, 'MAIL_NOT_FOUND', '邮件不存在');
    sendJson(res, 200, { ok: true, item });
    return true;
  }

  const mailAction = /^\/api\/mail\/([A-Za-z0-9_-]+)\/(action|translate|suggest)$/.exec(route);
  if (mailAction && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const [, id, action] = mailAction;
    if (action === 'action') {
      const item = mail.act(user, id, body.action);
      if (!item) return fail(res, 404, 'MAIL_NOT_FOUND', '邮件不存在');
      sendJson(res, 200, { ok: true, item });
      return true;
    }
    if (action === 'translate') {
      const result = mail.translate(user, id);
      if (!result) return fail(res, 404, 'MAIL_NOT_FOUND', '邮件不存在');
      store.bumpUsage(user, 'mail', 'translate');
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }
    const result = mail.suggestReply(user, id);
    if (!result) return fail(res, 404, 'MAIL_NOT_FOUND', '邮件不存在');
    store.bumpUsage(user, 'mail', 'suggestion');
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }

  if (route === '/api/mail/send' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const result = mail.send(user, body);
    if (!result.ok) return fail(res, 422, result.reason, '邮件无法发送');
    store.bumpUsage(user, 'mail', 'sent');
    sendJson(res, 200, { ok: true, item: result.item, delivery: result.delivery });
    return true;
  }

  if (route === '/api/mail/draft' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const result = mail.saveDraft(user, body);
    if (!result.ok) return fail(res, 422, 'draft_invalid', '草稿无法保存');
    sendJson(res, 200, { ok: true, item: result.item });
    return true;
  }

  if (route === '/api/auth/provider' && req.method === 'POST') {
    const ns = namespaceOf(body.product || 'infinity');
    const mode = body.mode === 'signup' ? 'signup' : 'login';
    const check = tokens.verify(body.gate, mode);
    if (!check.valid) return fail(res, 404, 'TOKEN_INVALID', '链接已失效');
    const provider = ['github', 'discord', 'microsoft', 'google'].includes(body.provider) ? body.provider : null;
    if (!provider) return fail(res, 400, 'UNSUPPORTED_PROVIDER', '不支持的登录方式');
    const profile = body.profile || {};
    const raw = String(profile.login || String(profile.email || '').split('@')[0] || '').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 30);
    if (!raw) return fail(res, 422, 'INVALID_PROFILE', '无法识别账号');
    let target = store.findUser(ns, raw);
    if (!target) {
      const created = store.createAccount(ns, {
        username: raw,
        email: profile.email || `${provider}@infinity.inc`,
        displayName: profile.name || profile.login || raw,
        provider,
      });
      if (!created.ok) return fail(res, 422, created.reason, '账号无法创建');
      target = created.user;
    } else if (target.provider !== provider && target.role !== 'developer') {
      return fail(res, 409, 'USERNAME_TAKEN', '该用户名已被占用');
    }
    const headers = setSessionCookie(res, target.username, ns);
    sendJson(res, 200, { ok: true, ...sessionPayload(target) }, headers);
    return true;
  }

  if (route === '/api/projects' && req.method === 'GET') {
    if (!guard(res, user)) return true;
    sendJson(res, 200, { ok: true, projects: store.listProjects(user) });
    return true;
  }

  if (route === '/api/projects' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const result = store.createProject(user, body);
    if (!result.ok) return fail(res, 422, result.reason, '项目无法创建');
    sendJson(res, 200, { ok: true, project: result.project });
    return true;
  }

  const projectRoute = /^\/api\/projects\/([A-Za-z0-9_-]+)(?:\/(issues|feedback))?$/.exec(route);
  if (projectRoute) {
    if (!guard(res, user)) return true;
    const [, id, sub] = projectRoute;
    const project = store.getProject(id);
    if (!project || project.owner !== user.username) return fail(res, 404, 'PROJECT_NOT_FOUND', '项目不存在');

    if (!sub && req.method === 'GET') {
      sendJson(res, 200, { ok: true, project });
      return true;
    }
    if (!sub && req.method === 'PATCH') {
      sendJson(res, 200, { ok: true, project: store.updateProject(id, body) });
      return true;
    }
    if (!sub && req.method === 'DELETE') {
      store.deleteProject(user, id);
      sendJson(res, 200, { ok: true });
      return true;
    }
    if (sub === 'issues' && req.method === 'POST') {
      const issue = store.addIssue(id, body);
      if (!issue) return fail(res, 422, 'ISSUE_INVALID', '问题内容不完整');
      sendJson(res, 200, { ok: true, issue });
      return true;
    }
    if (sub === 'feedback' && req.method === 'POST') {
      const item = store.addFeedback(id, body);
      if (!item) return fail(res, 422, 'FEEDBACK_INVALID', '反馈内容不完整');
      sendJson(res, 200, { ok: true, feedback: item });
      return true;
    }
  }

  if (route === '/api/releases' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, releases: store.listReleases(url.searchParams.get('product') || null) });
    return true;
  }

  if (route === '/api/releases' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    if (user.role !== 'developer') return fail(res, 403, 'FORBIDDEN', '只有开发者账号可以发布');
    const result = store.publishRelease({ ...body, author: user.username });
    if (!result.ok) return fail(res, 422, result.reason, '版本号无效');
    sendJson(res, 200, { ok: true, release: result.release });
    return true;
  }

  const download = /^\/api\/download\/([a-z0-9]+)$/.exec(route);
  if (download) {
    store.bumpUsage(user, 'studio', 'download');
    sendJson(res, 403, {
      ok: false,
      error_code: 'DOWNLOAD_CLOSED',
      message: 'HTTP 403 · 测试阶段关闭下载通道',
      product: download[1],
    });
    return true;
  }

  if (route === '/api/ai/models' && req.method === 'GET') {
    const plan = planOf(user, 'ai');
    sendJson(res, 200, { ok: true, plan, models: modelsForPlan(plan), all: MODEL_CATALOG.map(publicModel) });
    return true;
  }

  if (route === '/api/arc/instances' && req.method === 'GET') {
    if (!guard(res, user)) return true;
    sendJson(res, 200, { ok: true, instances: store.arcInstances(user) });
    return true;
  }

  if (route === '/api/arc/instances' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const created = store.createArcInstance(user, { serviceId: body.service, name: body.name, region: body.region });
    if (!created.ok) {
      const message = {
        INVALID_NAME: '实例名只能包含字母、数字与连字符（2-40 位）',
        NAME_TAKEN: '实例名已存在',
        INVALID_REGION: '不支持的区域',
        LIMIT_REACHED: '实例数量已达上限',
      }[created.reason] || '无法创建实例';
      return fail(res, created.reason === 'NAME_TAKEN' ? 409 : 422, created.reason, message);
    }
    sendJson(res, 200, { ok: true, instance: created.instance });
    return true;
  }

  const arcInstance = /^\/api\/arc\/instances\/([A-Za-z0-9_]+)$/.exec(route);
  if (arcInstance && req.method === 'DELETE') {
    if (!guard(res, user)) return true;
    if (!store.removeArcInstance(user, arcInstance[1])) return fail(res, 404, 'INSTANCE_NOT_FOUND', '实例不存在');
    sendJson(res, 200, { ok: true, removed: true });
    return true;
  }

  const arcRotate = /^\/api\/arc\/instances\/([A-Za-z0-9_]+)\/rotate$/.exec(route);
  if (arcRotate && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const instance = store.rotateArcKey(user, arcRotate[1]);
    if (!instance) return fail(res, 404, 'INSTANCE_NOT_FOUND', '实例不存在');
    sendJson(res, 200, { ok: true, instance });
    return true;
  }

  if (route === '/api/ai/keys' && req.method === 'GET') {
    if (!guard(res, user)) return true;
    sendJson(res, 200, { ok: true, keys: store.listKeys(user) });
    return true;
  }

  if (route === '/api/ai/keys' && req.method === 'POST') {
    if (!guard(res, user)) return true;
    const key = store.createKey(user, body.label);
    sendJson(res, 200, { ok: true, key });
    return true;
  }

  const keyRoute = /^\/api\/ai\/keys\/([A-Za-z0-9_-]+)$/.exec(route);
  if (keyRoute && req.method === 'DELETE') {
    if (!guard(res, user)) return true;
    if (!store.revokeKey(user, keyRoute[1])) return fail(res, 404, 'KEY_NOT_FOUND', '密钥不存在');
    sendJson(res, 200, { ok: true, revoked: true });
    return true;
  }

  if (route === '/api/ai/chat' && req.method === 'POST') {
    await streamChat(req, res, body, user);
    return true;
  }

  if (route === '/v1/models') {
    const apiUser = bearerUser(req) || user;
    sendJson(res, 200, { object: 'list', data: modelsForPlan(planOf(apiUser, 'ai')).map((m) => ({ id: m.id, object: 'model', owned_by: 'infinity' })) });
    return true;
  }

  if (route === '/v1/chat/completions' && req.method === 'POST') {
    await openAiChat(req, res, body, bearerUser(req) || user);
    return true;
  }

  if (route === '/anthropic/v1/messages' && req.method === 'POST') {
    await anthropicChat(req, res, body, bearerUser(req) || user);
    return true;
  }

  return false;
}

/* --------------------------------------------------------------------- 推理层 */

function thinkingLevel(user, body) {
  return user && user.role === 'developer' ? 'max' : (body.thinking || 'high');
}

function resolveModel(requestedId, user, product = 'ai') {
  const plan = planOf(user, product);
  const allowed = modelsForPlan(plan);
  const found = allowed.find((m) => m.id === requestedId);
  if (found) return { model: modelById(found.id), plan };
  const fallback = allowed.find((m) => m.id === 'Think-1') || allowed[0];
  return { model: modelById(fallback.id), plan, downgraded: Boolean(requestedId) };
}

function envUpstream() {
  const baseUrl = String(process.env.AI_UPSTREAM_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  return {
    baseUrl,
    apiKey: String(process.env.AI_UPSTREAM_KEY || '').trim(),
    model: String(process.env.AI_UPSTREAM_MODEL || '').trim(),
  };
}

function upstreamStatus(user) {
  const env = envUpstream();
  if (env) return { configured: true, managed: 'server', baseUrl: env.baseUrl, model: env.model, hasKey: Boolean(env.apiKey) };
  const own = user ? store.aiUpstreamOf(user) : null;
  if (!own) return { configured: false, managed: 'user', baseUrl: '', model: '', hasKey: false };
  return { configured: true, managed: 'user', baseUrl: own.baseUrl, model: own.model || '', hasKey: Boolean(own.apiKey) };
}

async function aiRelay(req, res, body, user) {
  if (!user) return fail(res, 401, 'NOT_AUTHENTICATED', '需要登录');
  const config = envUpstream() || store.aiUpstreamOf(user);
  if (!config || !config.baseUrl) return fail(res, 409, 'upstream_unconfigured', '还没有配置上游模型接口');
  const messages = Array.isArray(body.messages) ? body.messages.filter((item) => item && item.content) : [];
  if (!messages.length) return fail(res, 422, 'EMPTY_MESSAGES', '缺少 messages');
  const model = String(body.model || config.model || 'Genius1');
  const stream = Boolean(body.stream);
  const controller = new AbortController();
  const abort = () => controller.abort();
  res.on('close', abort);

  let upstream;
  try {
    upstream = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) },
      body: JSON.stringify({ model, messages: messages.map((item) => ({ role: item.role, content: item.content })), stream }),
      signal: controller.signal,
    });
  } catch (error) {
    res.off('close', abort);
    return fail(res, 502, 'upstream_unreachable', String((error && error.message) || error).slice(0, 140));
  }

  if (!upstream.ok) {
    const detail = await upstream.text().catch(() => '');
    res.off('close', abort);
    let message = `上游返回 ${upstream.status}`;
    try {
      const parsed = JSON.parse(detail);
      if (parsed && parsed.error && parsed.error.message) message = parsed.error.message;
    } catch {
      /* 上游不是 JSON */
    }
    return fail(res, 502, 'upstream_error', String(message).slice(0, 160));
  }

  if (!stream) {
    const data = await upstream.json().catch(() => null);
    res.off('close', abort);
    const text = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
    const usage = (data && data.usage) || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
    store.bumpUsage(user, 'ai', 'day', 1);
    sendJson(res, 200, { ok: true, text, model: (data && data.model) || model, usage });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(ai.sseEvent('start', { model }));

  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let usage = null;
  try {
    for await (const chunk of upstream.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        let event = null;
        try {
          event = JSON.parse(payload);
        } catch {
          continue;
        }
        const choice = event.choices && event.choices[0];
        const delta = choice && choice.delta ? choice.delta.content : '';
        if (delta) {
          text += delta;
          res.write(ai.sseEvent('delta', { delta }));
        }
        if (event.usage) usage = event.usage;
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) res.write(ai.sseEvent('notice', { text: String((error && error.message) || error).slice(0, 120) }));
  }
  res.off('close', abort);

  if (!usage) {
    const prompt_tokens = Math.max(1, Math.ceil(messages.reduce((sum, item) => sum + String(item.content).length, 0) / 4));
    const completion_tokens = Math.max(1, Math.ceil(text.length / 4));
    usage = { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens };
  }
  store.bumpUsage(user, 'ai', 'day', 1);
  res.write(ai.sseEvent('done', { usage }));
  res.end();
}

async function streamChat(req, res, body, user) {
  const startedAt = Date.now();
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return fail(res, 422, 'EMPTY_MESSAGES', '缺少 messages');
  const { model, plan, downgraded } = resolveModel(body.model, user, 'ai');
  const reply = ai.buildReply({ model, thinking: thinkingLevel(user, body), messages, user });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  res.write(ai.sseEvent('start', { model: reply.model, plan, thinking: reply.thinking ? (body.thinking || 'high') : 'off', downgraded: Boolean(downgraded) }));
  if (downgraded) res.write(ai.sseEvent('notice', { text: `当前订阅不包含 ${body.model}，已回落到 ${reply.model}` }));

  if (reply.thinking) {
    res.write(ai.sseEvent('phase', { phase: 'thinking' }));
    for (const chunk of ai.splitChunks(reply.thinking, 12)) {
      res.write(ai.sseEvent('thinking', { delta: chunk }));
      await sleep(10);
    }
    res.write(ai.sseEvent('phase', { phase: 'answer' }));
  }

  for (const chunk of ai.splitChunks(reply.answer, 18)) {
    res.write(ai.sseEvent('delta', { delta: chunk }));
    await sleep(16);
  }

  if (user) store.bumpUsage(user, 'ai', 'day', 1);
  const seconds = Math.max(0.1, (Date.now() - startedAt) / 1000);
  res.write(ai.sseEvent('done', { usage: { ...reply.usage, model: reply.model, speed: Math.round(reply.usage.completion_tokens / seconds) } }));
  res.end();
}

async function openAiChat(req, res, body, user) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return fail(res, 422, 'EMPTY_MESSAGES', '缺少 messages');
  const { model, downgraded } = resolveModel(body.model, user, 'ai');
  const reply = ai.buildReply({ model, thinking: thinkingLevel(user, body), messages, user });
  const id = `chatcmpl_${crypto.randomBytes(8).toString('hex')}`;
  const created = Math.floor(Date.now() / 1000);

  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
    if (reply.thinking) {
      for (const chunk of ai.splitChunks(reply.thinking, 16)) {
        res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: reply.model, choices: [{ index: 0, delta: { reasoning_content: chunk }, finish_reason: null }] })}\n\n`);
        await sleep(6);
      }
    }
    for (const chunk of ai.splitChunks(reply.answer, 20)) {
      res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: reply.model, choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] })}\n\n`);
      await sleep(8);
    }
    res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model: reply.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    return undefined;
  }

  sendJson(res, 200, {
    id,
    object: 'chat.completion',
    created,
    model: reply.model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: reply.answer, reasoning_content: reply.thinking || '' },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: reply.usage.prompt_tokens,
      completion_tokens: reply.usage.completion_tokens,
      total_tokens: reply.usage.prompt_tokens + reply.usage.completion_tokens,
    },
    infinity: { plan: planOf(user, 'ai'), downgraded: Boolean(downgraded), credits: reply.usage.credits },
  });
  return undefined;
}

async function anthropicChat(req, res, body, user) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return fail(res, 422, 'EMPTY_MESSAGES', '缺少 messages');
  const { model } = resolveModel(body.model, user, 'ai');
  const reply = ai.buildReply({ model, thinking: thinkingLevel(user, body), messages, user });

  if (body.stream) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
    res.write(`event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: `msg_${crypto.randomBytes(6).toString('hex')}`, role: 'assistant', model: reply.model } })}\n\n`);
    let index = 0;
    for (const chunk of ai.splitChunks(reply.answer, 20)) {
      res.write(`event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: chunk } })}\n\n`);
      await sleep(8);
    }
    res.write(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
    res.end();
    return undefined;
  }

  sendJson(res, 200, {
    id: `msg_${crypto.randomBytes(8).toString('hex')}`,
    type: 'message',
    role: 'assistant',
    model: reply.model,
    content: [
      ...(reply.thinking ? [{ type: 'thinking', thinking: reply.thinking }] : []),
      { type: 'text', text: reply.answer },
    ],
    stop_reason: 'end_turn',
    usage: { input_tokens: reply.usage.prompt_tokens, output_tokens: reply.usage.completion_tokens },
  });
  return undefined;
}

/* ------------------------------------------------------------------ 对话云 */

const CHAT_REPO = process.env.CHAT_REPO || 'zssx-2026/infinity-chat-data';
const GH_TOKEN = process.env.GITHUB_TOKEN || '';
const CHAT_ASSET = 'conversation.json';

function chatCors() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  };
}

async function ghApi(path, init = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'infinity-chat',
      ...(init.headers || {}),
    },
  });
  return response;
}

async function ensureChatRepo() {
  if (!GH_TOKEN) return false;
  const existing = await ghApi(`/repos/${CHAT_REPO}`);
  if (existing.ok) return true;
  if (existing.status !== 404) return false;
  const login = CHAT_REPO.split('/')[0];
  const created = await ghApi('/user/repos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'infinity-chat-data', description: 'InfinityAI conversations', private: true, auto_init: true, owner: login }),
  });
  return created.ok;
}

async function handleChatCloud(req, res, url) {
  const cors = chatCors();
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return true;
  }
  if (!GH_TOKEN) {
    sendJson(res, 500, { ok: false, error: 'no_token' }, cors);
    return true;
  }
  if (!(await ensureChatRepo())) {
    sendJson(res, 502, { ok: false, error: 'repo_unavailable' }, cors);
    return true;
  }

  if (url.pathname === '/chat/list') {
    const response = await ghApi(`/repos/${CHAT_REPO}/releases?per_page=100`);
    if (!response.ok) return sendJson(res, 502, { ok: false, error: 'list_failed' }, cors), true;
    const list = await response.json();
    sendJson(res, 200, {
      ok: true,
      items: list.map((release) => ({
        id: release.id,
        title: release.name || release.tag_name,
        created_at: release.created_at,
        updated_at: release.updated_at,
        asset: (release.assets || []).find((item) => item.name === CHAT_ASSET) || null,
      })),
    }, cors);
    return true;
  }

  if (url.pathname === '/chat/item') {
    const assetId = Number(url.searchParams.get('asset'));
    if (!assetId) return sendJson(res, 200, { ok: true, conversation: null }, cors), true;
    const response = await fetch(`https://api.github.com/repos/${CHAT_REPO}/releases/assets/${assetId}`, {
      headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/octet-stream', 'User-Agent': 'infinity-chat' },
    });
    if (!response.ok) return sendJson(res, 502, { ok: false, error: 'item_failed' }, cors), true;
    const text = await response.text();
    let conversation = null;
    try { conversation = JSON.parse(text); } catch { conversation = null; }
    sendJson(res, 200, { ok: true, conversation }, cors);
    return true;
  }

  if (url.pathname === '/chat/save' && req.method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    let releaseId = Number(body.id) || 0;
    if (!releaseId) {
      const created = await ghApi(`/repos/${CHAT_REPO}/releases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag_name: `chat-${Date.now()}`, name: String(body.title || '对话').slice(0, 120), body: 'InfinityAI', prerelease: true }),
      });
      if (!created.ok) return sendJson(res, 502, { ok: false, error: 'create_failed' }, cors), true;
      const release = await created.json();
      releaseId = release.id;
    } else {
      const assets = await ghApi(`/repos/${CHAT_REPO}/releases/${releaseId}/assets`);
      if (assets.ok) {
        for (const asset of await assets.json()) {
          if (asset.name === CHAT_ASSET) await ghApi(`/repos/${CHAT_REPO}/releases/assets/${asset.id}`, { method: 'DELETE' });
        }
      }
    }
    const uploaded = await fetch(`https://uploads.github.com/repos/${CHAT_REPO}/releases/${releaseId}/assets?name=${CHAT_ASSET}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${GH_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'infinity-chat' },
      body: JSON.stringify({ title: String(body.title || '对话').slice(0, 120), updated_at: new Date().toISOString(), messages: body.messages || [] }),
    });
    if (!uploaded.ok) return sendJson(res, 502, { ok: false, error: 'upload_failed' }, cors), true;
    sendJson(res, 200, { ok: true, id: releaseId }, cors);
    return true;
  }

  if (url.pathname === '/chat/delete' && req.method === 'DELETE') {
    const id = Number(url.searchParams.get('id'));
    const response = await ghApi(`/repos/${CHAT_REPO}/releases/${id}`, { method: 'DELETE' });
    sendJson(res, response.ok ? 200 : 502, { ok: response.ok }, cors);
    return true;
  }

  sendJson(res, 404, { ok: false, error: 'not_found' }, cors);
  return true;
}

/* ------------------------------------------------------------------ 用户设置与上传云 */

const SETTINGS_ASSET = 'appearance.json';

function userCloudTag(user, kind) {
  const name = String(user.username || 'user').replace(/[^a-zA-Z0-9_.-]/g, '_');
  return `${kind}-${user.namespace}-${name}`;
}

async function releaseByTag(tag) {
  const response = await ghApi(`/repos/${CHAT_REPO}/releases/tags/${encodeURIComponent(tag)}`);
  if (response.ok) return response.json();
  if (response.status !== 404) throw new Error('release_lookup_failed');
  const created = await ghApi(`/repos/${CHAT_REPO}/releases`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: tag, body: 'Infinity user cloud data', prerelease: true }),
  });
  if (!created.ok) throw new Error('release_create_failed');
  return created.json();
}

async function replaceReleaseAsset(releaseId, name, contentType, data) {
  const listed = await ghApi(`/repos/${CHAT_REPO}/releases/${releaseId}/assets?per_page=100`);
  if (listed.ok) {
    for (const asset of await listed.json()) {
      if (asset.name === name) await ghApi(`/repos/${CHAT_REPO}/releases/assets/${asset.id}`, { method: 'DELETE' });
    }
  }
  const uploaded = await fetch(`https://uploads.github.com/repos/${CHAT_REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GH_TOKEN}`, 'Content-Type': contentType, 'User-Agent': 'infinity-chat' },
    body: data,
  });
  if (!uploaded.ok) throw new Error('asset_upload_failed');
  return uploaded.json();
}

async function releaseAsset(release, name) {
  const listed = await ghApi(`/repos/${CHAT_REPO}/releases/${release.id}/assets?per_page=100`);
  if (!listed.ok) return null;
  return (await listed.json()).find((asset) => asset.name === name) || null;
}

async function downloadReleaseAsset(asset) {
  const response = await fetch(`https://api.github.com/repos/${CHAT_REPO}/releases/assets/${asset.id}`, {
    headers: { Authorization: `Bearer ${GH_TOKEN}`, Accept: 'application/octet-stream', 'User-Agent': 'infinity-chat' },
  });
  if (!response.ok) throw new Error('asset_download_failed');
  return Buffer.from(await response.arrayBuffer());
}

function decodeImageData(value) {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-zA-Z0-9+/=\s]+)$/.exec(String(value || ''));
  if (!match) throw new Error('invalid_image');
  const data = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (!data.length || data.length > 6 * 1024 * 1024) throw new Error('image_too_large');
  return { data, contentType: match[1] };
}

async function storeWallpaper(user, value) {
  const { data, contentType } = decodeImageData(value);
  const release = await releaseByTag(userCloudTag(user, 'uploads'));
  const ext = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : contentType === 'image/gif' ? 'gif' : 'jpg';
  const name = `wallpaper-${Date.now()}.${ext}`;
  const asset = await replaceReleaseAsset(release.id, name, contentType, data);
  const listed = await ghApi(`/repos/${CHAT_REPO}/releases/${release.id}/assets?per_page=100`);
  if (listed.ok) {
    for (const item of await listed.json()) {
      if (item.id !== asset.id && item.name.startsWith('wallpaper-')) {
        await ghApi(`/repos/${CHAT_REPO}/releases/assets/${item.id}`, { method: 'DELETE' });
      }
    }
  }
  return `release:${asset.id}`;
}

async function handleUserCloud(req, res, url, user, body = {}) {
  const route = url.pathname;
  if (!GH_TOKEN || !(await ensureChatRepo())) {
    sendJson(res, 503, { ok: false, error: 'cloud_unavailable' });
    return true;
  }

  if (route === '/api/settings' && req.method === 'GET') {
    try {
      const response = await ghApi(`/repos/${CHAT_REPO}/releases/tags/${encodeURIComponent(userCloudTag(user, 'settings'))}`);
      if (response.status === 404) return sendJson(res, 200, { ok: true, appearance: null, storage: 'releases' }), true;
      if (!response.ok) throw new Error('release_lookup_failed');
      const release = await response.json();
      const asset = await releaseAsset(release, SETTINGS_ASSET);
      if (!asset) return sendJson(res, 200, { ok: true, appearance: null, storage: 'releases' }), true;
      const appearance = JSON.parse((await downloadReleaseAsset(asset)).toString('utf8'));
      sendJson(res, 200, { ok: true, appearance, storage: 'releases', release_id: release.id });
    } catch {
      sendJson(res, 502, { ok: false, error: 'settings_load_failed' });
    }
    return true;
  }

  if (route === '/api/settings' && req.method === 'POST') {
    const input = body.appearance || (body.settings && body.settings.appearance);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return fail(res, 400, 'INVALID_APPEARANCE', '页面设置格式无效'), true;
    try {
      const appearance = { ...input };
      delete appearance.pageVersion;
      delete appearance.pageVersionPinned;
      if (typeof appearance.wallpaper === 'string' && appearance.wallpaper.startsWith('data:image/')) {
        appearance.wallpaper = await storeWallpaper(user, appearance.wallpaper);
      }
      const release = await releaseByTag(userCloudTag(user, 'settings'));
      const asset = await replaceReleaseAsset(release.id, SETTINGS_ASSET, 'application/json', JSON.stringify(appearance));
      store.updateUser(user, { settings: { appearance } });
      sendJson(res, 200, { ok: true, appearance, release_id: release.id, asset_id: asset.id, storage: 'releases' });
    } catch (error) {
      sendJson(res, 502, { ok: false, error: error.message || 'settings_save_failed' });
    }
    return true;
  }

  if (route === '/api/uploads' && req.method === 'POST') {
    try {
      const wallpaper = await storeWallpaper(user, body.content);
      sendJson(res, 200, { ok: true, wallpaper, storage: 'releases' });
    } catch (error) {
      sendJson(res, error.message === 'image_too_large' ? 413 : 400, 'UPLOAD_FAILED', error.message === 'image_too_large' ? '图片不能超过 6MB' : '图片上传失败');
    }
    return true;
  }

  if (route === '/api/uploads/asset' && req.method === 'GET') {
    const assetId = Number(url.searchParams.get('id'));
    if (!assetId) return fail(res, 400, 'INVALID_ASSET', '资产编号无效'), true;
    try {
      const release = await releaseByTag(userCloudTag(user, 'uploads'));
      const listed = await ghApi(`/repos/${CHAT_REPO}/releases/${release.id}/assets?per_page=100`);
      const asset = listed.ok ? (await listed.json()).find((item) => item.id === assetId) : null;
      if (!asset) return fail(res, 404, 'ASSET_NOT_FOUND', '图片不存在'), true;
      const data = await downloadReleaseAsset(asset);
      res.writeHead(200, {
        'Content-Type': asset.content_type || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': 'private, max-age=31536000, immutable',
      });
      res.end(data);
    } catch {
      fail(res, 502, 'ASSET_LOAD_FAILED', '图片读取失败');
    }
    return true;
  }

  return false;
}

/* -------------------------------------------------------------------- 项目仓库 */

const REPO_DATA = CHAT_REPO;

function repoAssetName(filePath) {
  return encodeURIComponent(String(filePath).replace(/\//g, '__'));
}

function repoSafePath(value) {
  const text = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!text || text.length > 200 || text.includes('..')) return null;
  return text;
}

async function repoReleases() {
  const all = [];
  for (let page = 1; page <= 5; page += 1) {
    const response = await ghApi(`/repos/${REPO_DATA}/releases?per_page=100&page=${page}`);
    if (!response.ok) break;
    const list = await response.json();
    all.push(...list);
    if (list.length < 100) break;
  }
  return all;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (let index = 0; index < buffer.length; index += 1) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buffer[index]) & 0xff];
  return (crc ^ -1) >>> 0;
}

function zipArchive(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.data;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const centralBuffer = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuffer, end]);
}

async function handleRepoCloud(req, res, url) {
  const cors = chatCors();
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return true; }
  if (!GH_TOKEN) { sendJson(res, 500, { ok: false, error: 'no_token' }, cors); return true; }
  if (!(await ensureChatRepo())) { sendJson(res, 502, { ok: false, error: 'repo_unavailable' }, cors); return true; }

  const projectOf = (value) => String(value || '').trim().slice(0, 40);
  const metaFiles = (meta) => {
    if (!meta) return [];
    if (meta.kind === 'repo-commit' && Array.isArray(meta.files)) return meta.files.filter((file) => file && file.path);
    if (meta.kind === 'repo-file' && meta.path) return [{ path: meta.path, size: meta.size, sha256: meta.sha256 }];
    return [];
  };
  const findAsset = (release, filePath) => (release.assets || []).find((asset) => asset.name === repoAssetName(filePath));

  if (url.pathname === '/repo/files' && req.method === 'GET') {
    const project = projectOf(url.searchParams.get('project'));
    if (!project) { sendJson(res, 422, { ok: false, error: 'missing_project' }, cors); return true; }
    const releases = await repoReleases();
    const files = new Map();
    for (const release of releases) {
      let meta = null;
      try { meta = JSON.parse(release.body || ''); } catch { meta = null; }
      if (!meta || meta.project !== project) continue;
      const entries = metaFiles(meta);
      if (!entries.length) continue;
      for (const entry of entries) {
        if (files.has(entry.path)) continue;
        const asset = findAsset(release, entry.path);
        if (!asset) continue;
        files.set(entry.path, {
          path: entry.path,
          size: asset.size,
          message: meta.message || '提交更改',
          sha256: entry.sha256 || '',
          updated_at: release.published_at || release.created_at,
          release_id: release.id,
          asset_id: asset.id,
          commit_id: release.id,
        });
      }
    }
    sendJson(res, 200, { ok: true, files: Array.from(files.values()) }, cors);
    return true;
  }

  if (url.pathname === '/repo/upload' && req.method === 'POST') {
    const body = await readBody(req, 24 * 1024 * 1024).catch(() => ({}));
    const project = projectOf(body.project);
    const rawFiles = Array.isArray(body.files) && body.files.length
      ? body.files
      : (body.path ? [{ path: body.path, content: body.content }] : []);
    if (!project || !rawFiles.length) { sendJson(res, 422, { ok: false, error: 'invalid_file' }, cors); return true; }
    const prepared = [];
    let total = 0;
    for (const item of rawFiles.slice(0, 30)) {
      const filePath = repoSafePath(item && item.path);
      const raw = String((item && item.content) || '');
      const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
      if (!filePath || !base64) { sendJson(res, 422, { ok: false, error: 'invalid_file' }, cors); return true; }
      let buffer = null;
      try { buffer = Buffer.from(base64, 'base64'); } catch { buffer = null; }
      if (!buffer || !buffer.length) { sendJson(res, 422, { ok: false, error: 'invalid_content' }, cors); return true; }
      total += buffer.length;
      if (buffer.length > 12 * 1024 * 1024 || total > 15 * 1024 * 1024) { sendJson(res, 413, { ok: false, error: 'file_too_large' }, cors); return true; }
      prepared.push({ path: filePath, buffer, sha256: crypto.createHash('sha256').update(buffer).digest('hex') });
    }
    const message = String(body.message || '提交更改').slice(0, 200);
    const author = String(body.author || 'zssx').slice(0, 40);
    const filesMeta = prepared.map((item) => ({ path: item.path, size: item.buffer.length, sha256: item.sha256 }));
    const created = await ghApi(`/repos/${REPO_DATA}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: `repo-${project}-${Date.now()}`,
        name: message.slice(0, 120) || '提交更改',
        body: JSON.stringify({ kind: 'repo-commit', project, branch: 'main', message, author, files: filesMeta }),
        prerelease: true,
      }),
    });
    if (!created.ok) { sendJson(res, 502, { ok: false, error: 'release_failed' }, cors); return true; }
    const release = await created.json();
    for (const item of prepared) {
      const uploaded = await fetch(`https://uploads.github.com/repos/${REPO_DATA}/releases/${release.id}/assets?name=${repoAssetName(item.path)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${GH_TOKEN}`,
          'Content-Type': 'application/octet-stream',
          'User-Agent': 'infinity-repo',
        },
        body: item.buffer,
      });
      if (!uploaded.ok) {
        await ghApi(`/repos/${REPO_DATA}/releases/${release.id}`, { method: 'DELETE' }).catch(() => null);
        sendJson(res, 502, { ok: false, error: 'asset_failed' }, cors);
        return true;
      }
    }
    sendJson(res, 200, {
      ok: true,
      commit: { id: release.id, hash: String(release.id), message, author, branch: 'main', created_at: new Date().toISOString(), files: filesMeta },
      file: { path: prepared[0].path, size: prepared[0].buffer.length, message, sha256: prepared[0].sha256, updated_at: new Date().toISOString(), release_id: release.id, commit_id: release.id },
    }, cors);
    return true;
  }

  if (url.pathname === '/repo/commits' && req.method === 'GET') {
    const project = projectOf(url.searchParams.get('project'));
    if (!project) { sendJson(res, 422, { ok: false, error: 'missing_project' }, cors); return true; }
    const limit = Math.min(60, Number(url.searchParams.get('limit')) || 30);
    const releases = await repoReleases();
    const commits = [];
    for (const release of releases) {
      let meta = null;
      try { meta = JSON.parse(release.body || ''); } catch { meta = null; }
      if (!meta || meta.project !== project) continue;
      const files = metaFiles(meta);
      if (!files.length) continue;
      commits.push({
        id: release.id,
        hash: String(release.id),
        message: meta.message || '提交更改',
        author: meta.author || 'unknown',
        branch: meta.branch || 'main',
        created_at: release.published_at || release.created_at,
        files: files.map((file) => ({ path: file.path, size: file.size || 0, sha256: file.sha256 || '' })),
      });
      if (commits.length >= limit) break;
    }
    sendJson(res, 200, { ok: true, commits }, cors);
    return true;
  }

  if (url.pathname === '/repo/commit' && req.method === 'GET') {
    const project = projectOf(url.searchParams.get('project'));
    const commitId = Number(url.searchParams.get('id'));
    if (!project || !commitId) { sendJson(res, 422, { ok: false, error: 'invalid_commit' }, cors); return true; }
    const releases = await repoReleases();
    for (const release of releases) {
      if (release.id !== commitId) continue;
      let meta = null;
      try { meta = JSON.parse(release.body || ''); } catch { meta = null; }
      if (!meta || meta.project !== project) break;
      const files = metaFiles(meta);
      if (!files.length) break;
      sendJson(res, 200, {
        ok: true,
        commit: {
          id: release.id,
          hash: String(release.id),
          message: meta.message || '提交更改',
          author: meta.author || 'unknown',
          branch: meta.branch || 'main',
          created_at: release.published_at || release.created_at,
          files: files.map((file) => ({ path: file.path, size: file.size || 0, sha256: file.sha256 || '' })),
        },
      }, cors);
      return true;
    }
    sendJson(res, 404, { ok: false, error: 'commit_not_found' }, cors);
    return true;
  }

  if (url.pathname === '/repo/archive' && req.method === 'GET') {
    const project = projectOf(url.searchParams.get('project'));
    if (!project) { sendJson(res, 422, { ok: false, error: 'missing_project' }, cors); return true; }
    const releases = await repoReleases();
    const latest = new Map();
    for (const release of releases) {
      let meta = null;
      try { meta = JSON.parse(release.body || ''); } catch { meta = null; }
      if (!meta || meta.project !== project) continue;
      for (const entry of metaFiles(meta)) {
        if (latest.has(entry.path)) continue;
        const asset = findAsset(release, entry.path);
        if (asset) latest.set(entry.path, asset.id);
      }
    }
    const entries = [];
    for (const [filePath, assetId] of latest) {
      let download = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        download = await ghApi(`/repos/${REPO_DATA}/releases/assets/${assetId}`, {
          headers: { Accept: 'application/octet-stream' },
        });
        if (download.ok) break;
        if (attempt < 2) await sleep(800);
      }
      if (!download || !download.ok) continue;
      entries.push({ name: filePath, data: Buffer.from(await download.arrayBuffer()) });
    }
    if (!entries.length) { sendJson(res, 404, { ok: false, error: 'file_not_found' }, cors); return true; }
    const zip = zipArchive(entries);
    res.writeHead(200, {
      ...cors,
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${project}.zip"`,
      'Content-Length': zip.length,
      'Cache-Control': 'no-store',
    });
    res.end(zip);
    return true;
  }

  if (url.pathname === '/repo/download' && req.method === 'GET') {
    const project = projectOf(url.searchParams.get('project'));
    const filePath = repoSafePath(url.searchParams.get('path'));
    if (!project || !filePath) { sendJson(res, 422, { ok: false, error: 'invalid_file' }, cors); return true; }
    const releases = await repoReleases();
    for (const release of releases) {
      let meta = null;
      try { meta = JSON.parse(release.body || ''); } catch { meta = null; }
      if (!meta || meta.project !== project) continue;
      if (!metaFiles(meta).some((file) => file.path === filePath)) continue;
      const asset = findAsset(release, filePath);
      if (!asset) continue;
      let download = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        download = await ghApi(`/repos/${REPO_DATA}/releases/assets/${asset.id}`, {
          headers: { Accept: 'application/octet-stream' },
        });
        if (download.ok) break;
        if (attempt < 2) await sleep(800);
      }
      if (!download || !download.ok) { sendJson(res, 502, { ok: false, error: 'download_failed' }, cors); return true; }
      const buffer = Buffer.from(await download.arrayBuffer());
      sendJson(res, 200, { ok: true, file: { path: filePath, size: buffer.length, content: buffer.toString('base64'), commit_id: release.id } }, cors);
      return true;
    }
    sendJson(res, 404, { ok: false, error: 'file_not_found' }, cors);
    return true;
  }

  if (url.pathname === '/repo/delete' && req.method === 'POST') {
    const body = await readBody(req).catch(() => ({}));
    const project = projectOf(body.project);
    const filePath = repoSafePath(body.path);
    if (!project || !filePath) { sendJson(res, 422, { ok: false, error: 'invalid_file' }, cors); return true; }
    const releases = await repoReleases();
    for (const release of releases) {
      let meta = null;
      try { meta = JSON.parse(release.body || ''); } catch { meta = null; }
      if (!meta || meta.project !== project) continue;
      if (!metaFiles(meta).some((file) => file.path === filePath)) continue;
      const asset = findAsset(release, filePath);
      if (asset) await ghApi(`/repos/${REPO_DATA}/releases/assets/${asset.id}`, { method: 'DELETE' });
      const remaining = (release.assets || []).filter((entry) => entry.id !== (asset && asset.id));
      if (!remaining.length) await ghApi(`/repos/${REPO_DATA}/releases/${release.id}`, { method: 'DELETE' }).catch(() => null);
      sendJson(res, 200, { ok: true }, cors);
      return true;
    }
    sendJson(res, 404, { ok: false, error: 'file_not_found' }, cors);
    return true;
  }

  sendJson(res, 404, { ok: false, error: 'not_found' }, cors);
  return true;
}

/* -------------------------------------------------------------------- 邮件发送 */

import tls from 'node:tls';
import net from 'node:net';

function smtpConfig(input) {
  const source = input && input.host ? input : {
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
    from: process.env.SMTP_FROM,
    secure: process.env.SMTP_SECURE,
  };
  if (!source || !source.host || !source.user || !source.pass) return null;
  return {
    host: String(source.host).trim(),
    port: Number(source.port) || 465,
    user: String(source.user),
    pass: String(source.pass),
    from: String(source.from || source.user).trim(),
    secure: !(source.secure === false || source.secure === 'false' || source.secure === '0'),
  };
}

function smtpError(error) {
  const text = String((error && error.message) || error || '');
  if (/^smtp_/.test(text)) return text;
  if (/\b(535|534|530|5\.7\.\d)/.test(text)) return 'smtp_auth';
  if (/smtp_timeout|ETIMEDOUT/.test(text)) return 'smtp_timeout';
  if (/ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/.test(text)) return 'smtp_unreachable';
  return 'smtp_failed';
}

function base64Lines(value) {
  return Buffer.from(String(value || ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
}

function mimeHeader(value) {
  return `=?UTF-8?B?${Buffer.from(String(value || ''), 'utf8').toString('base64')}?=`;
}

function buildMessage({ from, to, subject, text, attachments }) {
  const boundary = `infinity_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const files = (Array.isArray(attachments) ? attachments : []).filter((file) => file && file.name && typeof file.data === 'string');
  const head = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${mimeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
  ];
  if (!files.length) {
    return head.concat([
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      base64Lines(text),
    ]).join('\r\n');
  }
  const lines = head.concat([`Content-Type: multipart/mixed; boundary="${boundary}"`, '', `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', base64Lines(text)]);
  for (const file of files) {
    const raw = file.data.includes(',') ? file.data.slice(file.data.indexOf(',') + 1) : file.data;
    const payload = raw.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(payload)) continue;
    lines.push(`--${boundary}`,
      `Content-Type: ${file.type || 'application/octet-stream'}; name="${mimeHeader(file.name)}"`,
      `Content-Disposition: attachment; filename="${mimeHeader(file.name)}"`,
      'Content-Transfer-Encoding: base64', '',
      payload.replace(/(.{76})/g, '$1\r\n'));
  }
  lines.push(`--${boundary}--`);
  return lines.join('\r\n');
}

async function smtpOpen(config) {
  const socket = config.secure
    ? tls.connect({ host: config.host, port: config.port, servername: config.host })
    : net.connect({ host: config.host, port: config.port });
  socket.setTimeout(20000, () => socket.destroy(new Error('smtp_timeout')));
  await new Promise((resolve, reject) => {
    socket.once(config.secure ? 'secureConnect' : 'connect', resolve);
    socket.once('error', reject);
  });
  const next = smtpConversation(socket);
  await next(220);
  const say = (line, code) => new Promise((resolve, reject) => {
    const waiter = next(code);
    socket.write(`${line}\r\n`);
    waiter.then(resolve).catch(reject);
  });
  await say('EHLO infinity.inc', 250);
  return { socket, say };
}

async function smtpAuth(say, config) {
  const token = Buffer.from(`\u0000${config.user}\u0000${config.pass}`).toString('base64');
  try {
    await say(`AUTH PLAIN ${token}`, 235);
  } catch {
    throw new Error('smtp_auth');
  }
}

function smtpConversation(socket) {
  let buffer = '';
  const waiters = [];
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    if (waiters.length) {
      const waiter = waiters.shift();
      waiter(buffer);
      buffer = buffer.substring(waiter.length || 0);
    }
  });
  return (expectCode) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('smtp_timeout')), 20000);
    waiters.push((text) => {
      clearTimeout(timer);
      const line = String(text).trim();
      if (expectCode && !line.startsWith(String(expectCode))) {
        reject(new Error(line || 'smtp_error'));
        return;
      }
      resolve(line);
    });
  });
}

async function smtpSend({ to, subject, text, attachments, config }) {
  if (!config) return { ok: false, error: 'smtp_unconfigured' };
  const recipient = String(to || '').replace(/[\r\n<>]/g, '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) return { ok: false, error: 'invalid_recipient' };
  let socket = null;
  try {
    const opened = await smtpOpen(config);
    socket = opened.socket;
    const { say } = opened;
    await smtpAuth(say, config);
    await say(`MAIL FROM:<${config.from}>`, 250);
    await say(`RCPT TO:<${recipient}>`, 250);
    await say('DATA', 354);
    const message = buildMessage({
      from: config.from,
      to: recipient,
      subject,
      text: text || '',
      attachments,
    });
    await say(`${message}\r\n.`, 250);
    socket.write('QUIT\r\n');
    return { ok: true };
  } catch (error) {
    return { ok: false, error: smtpError(error) };
  } finally {
    if (socket) socket.destroy();
  }
}

async function smtpTest(config) {
  if (!config) return { ok: false, error: 'smtp_unconfigured' };
  const started = Date.now();
  let socket = null;
  try {
    const opened = await smtpOpen(config);
    socket = opened.socket;
    await smtpAuth(opened.say, config);
    socket.write('QUIT\r\n');
    return { ok: true, data: { latency: Date.now() - started } };
  } catch (error) {
    return { ok: false, error: smtpError(error) };
  } finally {
    if (socket) socket.destroy();
  }
}

/* -------------------------------------------------------------------- 服务器 */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');

  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/') || url.pathname.startsWith('/anthropic/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-api-key, anthropic-version');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
  }

  try {
    if (url.pathname.startsWith('/repo/')) {
      await handleRepoCloud(req, res, url);
      return;
    }
    if (url.pathname === '/mail/send' || url.pathname === '/mail/smtp/test') {
      const cors = chatCors();
      if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
      const body = await readBody(req, 8 * 1024 * 1024).catch(() => ({}));
      if (url.pathname === '/mail/smtp/test') {
        const result = await smtpTest(smtpConfig(body.smtp));
        sendJson(res, result.ok ? 200 : result.error === 'smtp_unconfigured' ? 503 : 502, result, cors);
        return;
      }
      if (!body.to || !body.subject) { sendJson(res, 422, { ok: false, error: 'missing_fields' }, cors); return; }
      const result = await smtpSend({
        to: body.to,
        subject: body.subject,
        text: body.body || '',
        attachments: body.attachments,
        config: smtpConfig(body.smtp),
      });
      const status = result.ok ? 200
        : result.error === 'smtp_unconfigured' ? 503
          : result.error === 'smtp_auth' ? 401
            : result.error === 'invalid_recipient' ? 422 : 502;
      sendJson(res, status, result, cors);
      return;
    }
    if (url.pathname.startsWith('/chat/')) {
      await handleChatCloud(req, res, url);
      return;
    }
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/') || url.pathname.startsWith('/anthropic/')) {
      const handled = await handleApi(req, res, url);
      if (!handled && !res.headersSent) fail(res, 404, 'NOT_FOUND', '接口不存在');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    return await serveStatic(req, res, url.pathname);
  } catch (error) {
    if (!res.headersSent) fail(res, 500, 'INTERNAL_ERROR', '服务处理失败');
    else res.end();
    return undefined;
  }
});

server.listen(PORT, HOST, () => {
  process.stdout.write(`infinity-portal listening on ${HOST}:${PORT}\n`);
});

const shutdown = () => server.close(() => process.exit(0));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
