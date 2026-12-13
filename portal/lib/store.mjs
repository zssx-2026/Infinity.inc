// 账号数据：四个产品各自独立的账号命名空间。运行时写入 TMPDIR。

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { passwordCheck } from '../public/assets/password.js';

const DATA_ROOT = path.join(process.env.TMPDIR || os.tmpdir(), 'infinity-portal');
const STATE_FILE = path.join(DATA_ROOT, 'state.json');
const REPO = { owner: 'Infinity', name: 'Infinity-Account-Data', branch: 'main', visibility: 'private' };

export const NAMESPACES = ['infinity', 'mail', 'studio', 'ai'];
const DEV_PASSWORDS = {
  infinity: '%key-infinity-dev%',
  mail: '%key-infinity-dev%',
  studio: '%key-infinity-dev%',
  ai: '%key-infinity-dev%',
};
const DEV_PASSWORD_ALIASES = ['%key-infinity-dev%'];

export const CLOSE_COOLDOWN_DAYS = 30;

const state = load();

function load() {
  let base = { users: {}, projects: {}, releases: {}, keys: {}, seq: 1 };
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') base = { ...base, ...parsed };
  } catch {
    /* 首次运行 */
  }
  return base;
}

/* ------------------------------------------------------------------ 云端持久化 */
// 运行态同时写入本地文件与 GitHub Releases，部署重建后账号、邮箱、设置都不会丢。

const CLOUD_REPO = process.env.CHAT_REPO || 'zssx-2026/infinity-chat-data';
const CLOUD_TOKEN = process.env.GITHUB_TOKEN || '';
const CLOUD_TAG = 'portal-state';
const CLOUD_ASSET = 'state.json';

let cloudTimer = null;
let cloudBusy = false;
let cloudPending = false;

const cloudReady = (async () => {
  if (!CLOUD_TOKEN) return false;
  try {
    const response = await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases/tags/${CLOUD_TAG}`, {
      headers: { Authorization: `Bearer ${CLOUD_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'infinity-portal' },
    });
    if (!response.ok) return false;
    const release = await response.json();
    const assets = await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases/${release.id}/assets?per_page=100`, {
      headers: { Authorization: `Bearer ${CLOUD_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'infinity-portal' },
    }).then((item) => (item.ok ? item.json() : []));
    const asset = (assets || []).find((item) => item.name === CLOUD_ASSET);
    if (!asset) return false;
    const raw = await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases/assets/${asset.id}`, {
      headers: { Authorization: `Bearer ${CLOUD_TOKEN}`, Accept: 'application/octet-stream', 'User-Agent': 'infinity-portal' },
    }).then((item) => (item.ok ? item.arrayBuffer() : null));
    if (!raw) return false;
    const remote = JSON.parse(Buffer.from(raw).toString('utf8'));
    if (!remote || typeof remote !== 'object') return false;
    const localUsers = Object.keys(state.users || {});
    const remoteUsers = Object.keys(remote.users || {});
    if (remoteUsers.length >= localUsers.length) {
      for (const key of ['users', 'projects', 'releases', 'keys', 'mailboxes', 'codes', 'tickets', 'seq']) {
        if (remote[key] !== undefined) state[key] = remote[key];
      }
      writeLocal();
      ensureDevAccounts();
    }
    return true;
  } catch {
    return false;
  }
})();

export function ready() {
  return cloudReady;
}

let lastPushAt = 0;

export function cloudLastPushAt() {
  return lastPushAt;
}

export async function syncNow() {
  await cloudReady;
  if (!CLOUD_TOKEN) return { ok: false, error: 'not_configured' };
  try {
    await pushCloud(true);
    lastPushAt = Date.now();
    return { ok: true, at: lastPushAt };
  } catch (error) {
    return { ok: false, error: String(error && error.message) };
  }
}

function writeLocal() {
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    const tmp = `${STATE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    /* 运行期状态，写失败不影响请求 */
  }
}

let lastPushedHash = '';
let lastPushAtMs = 0;

async function pushCloud(force = false) {
  if (!CLOUD_TOKEN || cloudBusy) return;
  const body = JSON.stringify(state);
  const digest = crypto.createHash('sha1').update(body).digest('hex');
  if (!force && digest === lastPushedHash) return;
  if (!force && Date.now() - lastPushAtMs < 20000) {
    scheduleCloud();
    return;
  }
  cloudBusy = true;
  try {
    const headers = { Authorization: `Bearer ${CLOUD_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'infinity-portal', 'Content-Type': 'application/json' };
    let release = await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases/tags/${CLOUD_TAG}`, { headers }).then((item) => (item.ok ? item.json() : null));
    if (!release) {
      release = await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases`, {
        method: 'POST', headers, body: JSON.stringify({ tag_name: CLOUD_TAG, name: 'Portal runtime state', body: 'Infinity 门户运行态数据', prerelease: true }),
      }).then((item) => (item.ok ? item.json() : null));
    }
    if (!release || !release.id) return;
    const assets = await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases/${release.id}/assets?per_page=100`, { headers }).then((item) => (item.ok ? item.json() : []));
    for (const asset of assets || []) {
      if (asset.name === CLOUD_ASSET) {
        await fetch(`https://api.github.com/repos/${CLOUD_REPO}/releases/assets/${asset.id}`, { method: 'DELETE', headers });
      }
    }
    const uploaded = await fetch(`https://uploads.github.com/repos/${CLOUD_REPO}/releases/${release.id}/assets?name=${CLOUD_ASSET}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${CLOUD_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'infinity-portal' },
      body,
    });
    if (uploaded.ok) lastPushedHash = digest;
  } catch {
    /* 网络不可用时保留本地副本 */
  } finally {
    lastPushAt = Date.now();
    lastPushAtMs = lastPushAt;
    cloudBusy = false;
    if (cloudPending) {
      cloudPending = false;
      scheduleCloud();
    }
  }
}

function scheduleCloud() {
  if (!CLOUD_TOKEN) return;
  if (cloudBusy) { cloudPending = true; return; }
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(() => { cloudTimer = null; pushCloud(); }, 9000);
}

function persist() {
  writeLocal();
  scheduleCloud();
}

function nextId(prefix) {
  state.seq = (state.seq || 1) + 1;
  return `${prefix}_${state.seq.toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

function scrypt(password, salt) {
  return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

function makeSeal(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { algo: 'scrypt', salt, hash: scrypt(password, salt) };
}

function checkSeal(password, seal) {
  if (!seal || !seal.salt || !seal.hash) return false;
  const candidate = Buffer.from(scrypt(password, seal.salt), 'hex');
  const expected = Buffer.from(seal.hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

const nowMs = () => Date.now();

function blankPlans(value = 'free') {
  return { infinity: value, mail: value, studio: value, infinityos: value, ai: value, arc: value };
}

function blankUsage() {
  return {
    ai: { dayKey: '', day: 0, coins: 0 },
    mail: { translate: 0, suggestion: 0, sent: 0 },
    studio: { completion: 0, credits: 0, suggestion: 0, video: 0, image: 0, search: 0 },
  };
}

function userKey(ns, username) {
  return `${ns}:${String(username || '').trim().toLowerCase()}`;
}

function makeUser(ns, { username, displayName, email, role, unlimited, password }) {
  return {
    namespace: ns,
    username,
    display_name: displayName || username,
    email,
    bio: '',
    role,
    unlimited,
    created_at: nowMs(),
    updated_at: nowMs(),
    password,
    plans: blankPlans(ns === 'infinity' ? 'free' : 'free'),
    usage: blankUsage(),
    settings: { theme: 'dark', notifications: true, two_factor: false, language: 'zh' },
    projects: [],
    closed: false,
  };
}

function ensureDevAccounts() {
  for (const ns of NAMESPACES) {
    const key = userKey(ns, 'zssx');
    if (!state.users[key]) {
      const dev = makeUser(ns, {
        username: 'zssx',
        displayName: 'zssx',
        email: 'zssx@infinity.inc',
        role: 'developer',
        unlimited: true,
        password: null,
      });
      dev.bio = 'Infinity 开发者账号';
      dev.created_at = nowMs() - 400 * 86400000;
      dev.settings.two_factor = true;
      state.users[key] = dev;
    }
    const dev = state.users[key];
    dev.namespace = ns;
    dev.role = 'developer';
    if (dev.unlimited === undefined) dev.unlimited = true;
    const products = ['infinity', 'mail', 'studio', 'infinityos', 'ai', 'arc'];
    if (!dev.plans) dev.plans = {};
    const values = Object.values(dev.plans);
    if (!values.length || values.every((value) => value === 'free')) {
      for (const product of products) dev.plans[product] = 'max';
    }
    for (const product of products) {
      if (!dev.plans[product]) dev.plans[product] = 'max';
    }
  }
}

function seedReleases() {
  if (Object.keys(state.releases).length) return;
  const seeds = [
    ['studio', '1.0.0-pre8', 'stable', '标签页外壳、项目侧栏与游玩区配色；补全缓存命中率提升。', -6],
    ['studio', '1.0.0-pre7', 'stable', '随包外壳落盘，安装后无需系统浏览器内核。', -34],
    ['infinityos', '0.9.4', 'beta', '镜像裁剪到 2.1 GiB，首次启动自动探测显卡。', -3],
    ['infinityos', '0.9.0', 'stable', '基础镜像与本地模型运行时。', -60],
    ['ai', '2026.12', 'stable', 'Genius1.2 系列与 Arc 系列接入，思考档位可选。', -1],
  ];
  for (const [product, version, channel, body, days] of seeds) {
    const id = nextId('rel');
    state.releases[id] = { id, product, version, channel, body, author: 'zssx', published_at: nowMs() + days * 86400000 };
  }
}

function seedProjects() {
  const dev = state.users[userKey('infinity', 'zssx')];
  if (!dev || dev.projects.length) return;
  const samples = [
    ['Infinity Portal', '门户与账号系统的前端实现。', 'public'],
    ['Genius Router', '模型路由与配额结算。', 'private'],
  ];
  for (const [name, description, visibility] of samples) {
    const id = nextId('prj');
    state.projects[id] = { id, owner: 'zssx', name, description, visibility, created_at: nowMs(), issues: [], feedback: [] };
    dev.projects.push(id);
  }
}

ensureDevAccounts();
persist();

export function repoMeta() {
  return { ...REPO, path: 'accounts', endpoint: `repos/${REPO.owner}/${REPO.name}/contents` };
}

export function findUser(ns, username) {
  if (!username) return null;
  const user = state.users[userKey(ns, username)];
  if (!user) return null;
  user.namespace = ns;
  return user;
}

export function publicUser(user) {
  if (!user) return null;
  return {
    username: user.username,
    display_name: user.display_name,
    email: user.email,
    email_verified: Boolean(user.email_verified),
    bio: user.bio,
    role: user.role,
    unlimited: Boolean(user.unlimited),
    namespace: user.namespace,
    created_at: user.created_at,
    plans: { ...user.plans },
    usage: JSON.parse(JSON.stringify(user.usage)),
    settings: { ...user.settings },
    identities: listIdentities(user),
    project_count: (user.projects || []).length,
  };
}

function passwordMatches(user, ns, password) {
  if (!user) return false;
  if (user.role === 'developer') return DEV_PASSWORDS[ns] === password || DEV_PASSWORD_ALIASES.includes(password);
  return checkSeal(password, user.password);
}

function cloneInto(targetNs, source) {
  const key = userKey(targetNs, source.username);
  if (state.users[key]) return state.users[key];
  const copy = JSON.parse(JSON.stringify(source));
  copy.namespace = targetNs;
  copy.identities = [];
  copy.updated_at = nowMs();
  state.users[key] = copy;
  persist();
  return copy;
}

export function authenticate({ ns, username, password }) {
  const clean = String(username || '').trim();
  let user = findUser(ns, clean);

  if (user && user.closed && closeExpired(user)) return { ok: false, reason: 'account_data_wrong', detail: 'account_closed' };

  if (!user || !passwordMatches(user, ns, password)) {
    // 同一账号在其它产品下存在且密码正确时，同步到当前产品，避免「换个入口就说密码错误」。
    for (const other of NAMESPACES) {
      if (other === ns) continue;
      const candidate = findUser(other, clean);
      if (!candidate || (candidate.closed && closeExpired(candidate))) continue;
      if (!passwordMatches(candidate, other, password)) continue;
      user = cloneInto(ns, candidate);
      break;
    }
  }

  if (!user) return { ok: false, reason: 'account_data_wrong', detail: 'unknown_account' };
  if (!passwordMatches(user, ns, password)) return { ok: false, reason: 'account_data_wrong', detail: 'password_mismatch' };

  user.updated_at = nowMs();
  persist();
  return { ok: true, user };
}

export function createAccount(ns, { username, password, email, displayName, provider, birthday, locale, region }) {
  const key = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(key)) return { ok: false, reason: 'invalid_username' };
  if (findUser(ns, key)) return { ok: false, reason: 'username_taken' };
  if (!provider) {
    const policy = passwordCheck(String(password || ''), {
      username: key,
      displayName,
      birthday,
      locale,
      region,
    });
    if (!policy.ok) {
      return {
        ok: false,
        reason: 'weak_password',
        message: policy.issues.map((issue) => issue.message).join('；'),
        issues: policy.issues,
      };
    }
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || ''))) return { ok: false, reason: 'invalid_email' };

  const user = makeUser(ns, {
    username: key,
    displayName: displayName || key,
    email: String(email).trim(),
    role: 'member',
    unlimited: false,
    password: provider ? null : makeSeal(password),
  });
  user.provider = provider || null;
  state.users[userKey(ns, key)] = user;
  persist();
  return { ok: true, user };
}

export function publishAccountRecord(user) {
  const record = {
    schema: 'infinity.account/v1',
    namespace: user.namespace,
    username: user.username,
    display_name: user.display_name,
    email: user.email,
    created_at: user.created_at,
    password: user.password ? { algo: user.password.algo, salt: user.password.salt, hash: user.password.hash } : { algo: 'developer', salt: null, hash: null },
    plans: user.plans,
    visibility: REPO.visibility,
  };
  const body = JSON.stringify(record, null, 2);
  return {
    asset: `${user.namespace}/accounts/${user.username}.json`,
    release: `signup-${user.username}-${user.created_at}`,
    size: Buffer.byteLength(body),
    sha256: crypto.createHash('sha256').update(body).digest('hex'),
    repo: `${REPO.owner}/${REPO.name}`,
  };
}

export function setAiUpstream(user, config) {
  if (!user) return null;
  const baseUrl = String((config && config.baseUrl) || '').trim().replace(/\/+$/, '');
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) return { error: 'BASE_URL_INVALID' };
  if (!baseUrl) {
    delete user.aiUpstream;
    user.updated_at = nowMs();
    persist();
    return { baseUrl: '', model: '', hasKey: false };
  }
  const previous = user.aiUpstream || {};
  const apiKey = typeof (config && config.apiKey) === 'string' ? String(config.apiKey).trim() : null;
  user.aiUpstream = {
    baseUrl,
    apiKey: apiKey === null || (apiKey === '' && config && config.keepKey) ? (previous.apiKey || '') : apiKey,
    model: String((config && config.model) || '').trim(),
    updated_at: nowMs(),
  };
  user.updated_at = nowMs();
  persist();
  return { baseUrl: user.aiUpstream.baseUrl, model: user.aiUpstream.model, hasKey: Boolean(user.aiUpstream.apiKey) };
}

export function aiUpstreamOf(user) {
  if (!user || !user.aiUpstream || !user.aiUpstream.baseUrl) return null;
  return { ...user.aiUpstream };
}

export function ensureLinkedAccount(sourceNs, sourceUsername, targetNs) {
  const source = findUser(sourceNs, sourceUsername);
  if (!source) return null;
  if (targetNs === sourceNs) return source;
  const existing = findUser(targetNs, source.username);
  if (existing) return existing;
  let base = String(source.username).toLowerCase().replace(/[^a-z0-9_.-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 32);
  if (base.length < 3) base = `id-${base}`.slice(0, 32);
  let candidate = base;
  let suffix = 1;
  while (findUser(targetNs, candidate)) {
    candidate = `${base.slice(0, 27)}-${suffix++}`;
  }
  const created = createAccount(targetNs, {
    username: candidate,
    password: null,
    provider: 'infinity',
    email: source.email || `${candidate}@infinity.local`,
    displayName: source.display_name || source.username,
  });
  if (!created.ok) return null;
  created.user.display_name = source.display_name || source.username;
  created.user.sso = { from: sourceNs, username: source.username, linked_at: nowMs() };
  persist();
  return created.user;
}

export function updateUser(user, patch) {
  if (!user) return null;
  if (typeof patch.display_name === 'string' && patch.display_name.trim()) user.display_name = patch.display_name.trim().slice(0, 40);
  if (typeof patch.bio === 'string') user.bio = patch.bio.slice(0, 280);
  if (typeof patch.email === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(patch.email)) user.email = patch.email.trim();
  if (patch.settings && typeof patch.settings === 'object') {
    for (const field of ['theme', 'notifications', 'two_factor', 'language', 'motion', 'thinking', 'show_thinking', 'signature', 'appearance']) {
      if (field in patch.settings) user.settings[field] = patch.settings[field];
    }
  }
  user.updated_at = nowMs();
  persist();
  return publicUser(user);
}

export function setPlan(user, product, plan) {
  if (!user) return null;
  if (!user.plans) user.plans = blankPlans('free');
  user.plans[product] = plan;
  user.updated_at = nowMs();
  persist();
  return publicUser(user);
}

export function setQuotaOverride(user, product, key, value) {
  if (!user) return null;
  if (!user.quotaOverrides) user.quotaOverrides = {};
  user.quotaOverrides[product] = { ...(user.quotaOverrides[product] || {}), [key]: value };
  user.updated_at = nowMs();
  persist();
  return user.quotaOverrides;
}

export function setUsage(user, product, key, value) {
  if (!user) return null;
  if (!user.usage) user.usage = blankUsage();
  if (!user.usage[product]) user.usage[product] = {};
  user.usage[product][key] = Math.max(0, Number(value) || 0);
  user.updated_at = nowMs();
  persist();
  return user.usage;
}

export function resetUsage(user) {
  if (!user) return null;
  user.usage = blankUsage();
  user.updated_at = nowMs();
  persist();
  return user.usage;
}

function closeExpired(user) {
  return Boolean(user.closed_at) && nowMs() > Number(user.closed_at) + CLOSE_COOLDOWN_DAYS * 86400000;
}

export function closeAccount(user) {
  if (!user) return false;
  user.closed = true;
  user.closed_at = nowMs();
  user.reopen_deadline = user.closed_at + CLOSE_COOLDOWN_DAYS * 86400000;
  user.updated_at = user.closed_at;
  persist();
  return { closed_at: user.closed_at, reopen_deadline: user.reopen_deadline, days: CLOSE_COOLDOWN_DAYS };
}

export function reopenAccount(user) {
  if (!user) return { ok: false, reason: 'not_authenticated' };
  if (!user.closed) return { ok: true, already_open: true };
  if (closeExpired(user)) return { ok: false, reason: 'cooldown_expired' };
  user.closed = false;
  user.closed_at = null;
  user.reopen_deadline = null;
  user.reopened_at = nowMs();
  user.updated_at = user.reopened_at;
  persist();
  return { ok: true };
}

export function closureState(user) {
  if (!user || !user.closed) return null;
  return {
    closed_at: user.closed_at,
    reopen_deadline: user.reopen_deadline || (Number(user.closed_at) + CLOSE_COOLDOWN_DAYS * 86400000),
    days: CLOSE_COOLDOWN_DAYS,
    expired: closeExpired(user),
  };
}

export function usageOf(user, product) {
  if (!user) return null;
  if (!user.usage) user.usage = blankUsage();
  return user.usage[product] || (user.usage[product] = {});
}

export function bumpUsage(user, product, field, amount = 1) {
  if (!user || user.unlimited) return;
  const bucket = usageOf(user, product);
  bucket[field] = (bucket[field] || 0) + amount;
  if (product === 'ai') {
    const dayKey = new Date().toISOString().slice(0, 10);
    if (bucket.dayKey !== dayKey) {
      bucket.dayKey = dayKey;
      bucket.day = 0;
    }
    bucket.day += amount;
  }
  persist();
}

export function listProjects(user) {
  if (!user) return [];
  return (user.projects || []).map((id) => state.projects[id]).filter(Boolean);
}

export function getProject(id) {
  return state.projects[id] || null;
}

export function createProject(user, { name, description, visibility }) {
  if (!user) return { ok: false, reason: 'not_authenticated' };
  const cleanName = String(name || '').trim().slice(0, 60);
  if (cleanName.length < 2) return { ok: false, reason: 'invalid_name' };
  const id = nextId('prj');
  const project = {
    id,
    owner: user.username,
    name: cleanName,
    description: String(description || '').trim().slice(0, 280),
    visibility: visibility === 'public' ? 'public' : 'private',
    created_at: nowMs(),
    issues: [],
    feedback: [],
  };
  state.projects[id] = project;
  user.projects.push(id);
  persist();
  return { ok: true, project };
}

export function updateProject(id, patch) {
  const project = getProject(id);
  if (!project) return null;
  if (typeof patch.name === 'string' && patch.name.trim()) project.name = patch.name.trim().slice(0, 60);
  if (typeof patch.description === 'string') project.description = patch.description.slice(0, 280);
  if (patch.visibility === 'public' || patch.visibility === 'private') project.visibility = patch.visibility;
  persist();
  return project;
}

export function deleteProject(user, id) {
  const project = getProject(id);
  if (!user || !project || project.owner !== user.username) return false;
  user.projects = user.projects.filter((pid) => pid !== id);
  delete state.projects[id];
  persist();
  return true;
}

export function addIssue(id, { title, body, kind }) {
  const project = getProject(id);
  if (!project) return null;
  const issue = {
    id: nextId('iss'),
    title: String(title || '').trim().slice(0, 120),
    body: String(body || '').trim().slice(0, 2000),
    kind: kind === 'bug' || kind === 'idea' ? kind : 'question',
    status: 'open',
    created_at: nowMs(),
  };
  if (!issue.title) return null;
  project.issues.unshift(issue);
  persist();
  return issue;
}

export function addFeedback(id, { body, rating }) {
  const project = getProject(id);
  if (!project) return null;
  const text = String(body || '').trim().slice(0, 1000);
  if (!text) return null;
  const item = { id: nextId('fb'), body: text, rating: Number(rating) || 0, created_at: nowMs() };
  project.feedback.unshift(item);
  persist();
  return item;
}

export function listReleases(product) {
  return Object.values(state.releases)
    .filter((r) => !product || r.product === product)
    .sort((a, b) => b.published_at - a.published_at);
}

export function publishRelease({ product, version, channel, body, author }) {
  const clean = String(version || '').trim().slice(0, 32);
  if (!clean) return { ok: false, reason: 'invalid_version' };
  const id = nextId('rel');
  const release = {
    id,
    product,
    version: clean,
    channel: channel === 'beta' ? 'beta' : 'stable',
    body: String(body || '').trim().slice(0, 4000),
    author,
    published_at: nowMs(),
  };
  state.releases[id] = release;
  persist();
  return { ok: true, release };
}

const OAUTH_MAX_APPS = 10;

function oauthAppIndex() {
  if (!state.oauthApps) state.oauthApps = {};
  return state.oauthApps;
}

function oauthAppView(app) {
  return {
    client_id: app.client_id,
    name: app.name,
    redirect_uris: [...app.redirect_uris],
    secret_hint: app.secret_hint,
    created_at: app.created_at,
    rotated_at: app.rotated_at || null,
  };
}

function oauthOwnerOf(user) {
  return `${user.namespace}:${user.username}`;
}

export function listOAuthApps(user) {
  if (!user) return [];
  const owner = oauthOwnerOf(user);
  return Object.values(oauthAppIndex())
    .filter((app) => app.owner === owner)
    .map(oauthAppView)
    .sort((a, b) => b.created_at - a.created_at);
}

export function createOAuthApp(user, { name, redirectUris }) {
  if (!user) return { ok: false, reason: 'NOT_AUTHENTICATED' };
  const clean = String(name || '').trim();
  if (clean.length < 2) return { ok: false, reason: 'NAME_REQUIRED' };
  const uris = (Array.isArray(redirectUris) ? redirectUris : String(redirectUris || '').split(/[\s,]+/)).map((item) => item.trim()).filter(Boolean);
  if (!uris.length) return { ok: false, reason: 'REDIRECT_REQUIRED' };
  for (const uri of uris) {
    let parsed = null;
    try {
      parsed = new URL(uri);
    } catch {
      parsed = null;
    }
    if (!parsed || !/^https?:$/.test(parsed.protocol)) return { ok: false, reason: 'BAD_REDIRECT', uri };
  }
  const owner = oauthOwnerOf(user);
  const mine = Object.values(oauthAppIndex()).filter((app) => app.owner === owner);
  if (mine.length >= OAUTH_MAX_APPS) return { ok: false, reason: 'TOO_MANY_APPS' };
  const secret = `inf_sk_${crypto.randomBytes(24).toString('hex')}`;
  const salt = crypto.randomBytes(8).toString('hex');
  const app = {
    client_id: `inf_${crypto.randomBytes(10).toString('hex')}`,
    name: clean.slice(0, 60),
    redirect_uris: uris,
    owner,
    secret: { salt, hash: crypto.createHash('sha256').update(`${salt}:${secret}`).digest('hex') },
    secret_hint: secret.slice(-6),
    created_at: nowMs(),
    consents: {},
  };
  oauthAppIndex()[app.client_id] = app;
  persist();
  return { ok: true, app: oauthAppView(app), clientSecret: secret };
}

export function rotateOAuthAppSecret(user, clientId) {
  const app = oauthAppIndex()[clientId];
  if (!app || app.owner !== oauthOwnerOf(user)) return null;
  const secret = `inf_sk_${crypto.randomBytes(24).toString('hex')}`;
  const salt = crypto.randomBytes(8).toString('hex');
  app.secret = { salt, hash: crypto.createHash('sha256').update(`${salt}:${secret}`).digest('hex') };
  app.secret_hint = secret.slice(-6);
  app.rotated_at = nowMs();
  persist();
  return { app: oauthAppView(app), clientSecret: secret };
}

export function deleteOAuthApp(user, clientId) {
  const app = oauthAppIndex()[clientId];
  if (!app || app.owner !== oauthOwnerOf(user)) return false;
  delete oauthAppIndex()[clientId];
  persist();
  return true;
}

export function findOAuthApp(clientId) {
  return oauthAppIndex()[String(clientId || '')] || null;
}

export function verifyOAuthAppSecret(app, secret) {
  if (!app || !app.secret) return false;
  const provided = crypto.createHash('sha256').update(`${app.secret.salt}:${String(secret || '')}`).digest('hex');
  return provided === app.secret.hash;
}

export function recordOAuthConsent(app, owner) {
  if (!app) return;
  app.consents = app.consents || {};
  app.consents[owner] = { at: nowMs() };
  persist();
}

export function oauthOwnerKey(user) {
  return oauthOwnerOf(user);
}

export function listKeys(user) {
  if (!user) return [];
  if (!state.keys) state.keys = {};
  return Object.entries(state.keys)
    .filter(([, record]) => record.namespace === user.namespace && record.username === user.username)
    .map(([key, record]) => ({
      key,
      masked: `${key.slice(0, 10)}…${key.slice(-4)}`,
      label: record.label,
      created_at: record.created_at,
      last_used: record.last_used,
    }))
    .sort((a, b) => b.created_at - a.created_at);
}

const ARC_REGIONS = ['cn-hk', 'sg', 'jp', 'de', 'ca', 'sa', 'af'];
const ARC_MAX_INSTANCES = 20;

export function arcInstances(user) {
  if (!user) return [];
  if (!user.arc) user.arc = { instances: [] };
  if (!Array.isArray(user.arc.instances)) user.arc.instances = [];
  return user.arc.instances;
}

export function createArcInstance(user, { serviceId, name, region }) {
  if (!user) return { ok: false, reason: 'NOT_AUTHENTICATED' };
  const instances = arcInstances(user);
  if (serviceId !== 'credit' && instances.length >= ARC_MAX_INSTANCES) return { ok: false, reason: 'LIMIT_REACHED' };
  const clean = String(name || '').trim().slice(0, 40);
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/i.test(clean)) return { ok: false, reason: 'INVALID_NAME' };
  if (instances.some((item) => item.name.toLowerCase() === clean.toLowerCase())) return { ok: false, reason: 'NAME_TAKEN' };
  if (!ARC_REGIONS.includes(region)) return { ok: false, reason: 'INVALID_REGION' };
  const instance = {
    id: `arc_${crypto.randomBytes(8).toString('hex')}`,
    service: String(serviceId || '').slice(0, 24),
    name: clean,
    region,
    key: `arcsk_${crypto.randomBytes(24).toString('hex')}`,
    created_at: nowMs(),
  };
  instances.push(instance);
  persist();
  return { ok: true, instance };
}

export function removeArcInstance(user, id) {
  const instances = arcInstances(user);
  const index = instances.findIndex((item) => item.id === id);
  if (index < 0) return false;
  instances.splice(index, 1);
  persist();
  return true;
}

export function rotateArcKey(user, id) {
  const instance = arcInstances(user).find((item) => item.id === id);
  if (!instance) return null;
  instance.key = `arcsk_${crypto.randomBytes(24).toString('hex')}`;
  instance.rotated_at = nowMs();
  persist();
  return instance;
}

export function createKey(user, label) {
  if (!user) return null;
  if (!state.keys) state.keys = {};
  const key = `inf-sk-${crypto.randomBytes(16).toString('hex')}`;
  state.keys[key] = {
    namespace: user.namespace,
    username: user.username,
    label: String(label || '默认密钥').slice(0, 32),
    created_at: nowMs(),
    last_used: 0,
  };
  persist();
  return key;
}

export function revokeKey(user, key) {
  if (!user || !state.keys) return false;
  const record = state.keys[key];
  if (!record || record.username !== user.username || record.namespace !== user.namespace) return false;
  delete state.keys[key];
  persist();
  return true;
}

export function userByKey(key) {
  if (!state.keys || !key) return null;
  const record = state.keys[key];
  if (!record) return null;
  record.last_used = nowMs();
  persist();
  return findUser(record.namespace, record.username);
}

/* ------------------------------------------------------------------ 身份、验证码与登录票据 */

export const IDENTITY_TYPES = ['password', 'email', 'github', 'discord', 'microsoft', 'infinity'];

function identityId() {
  return nextId('idn');
}

export function ensureIdentities(user) {
  if (!user) return [];
  if (!Array.isArray(user.identities)) user.identities = [];
  const has = (type, value) => user.identities.some((item) => item.type === type && String(item.value).toLowerCase() === String(value || '').toLowerCase());
  if (user.email && !has('email', user.email)) {
    user.identities.push({
      id: identityId(),
      type: 'email',
      value: user.email,
      label: user.email,
      verified: Boolean(user.email_verified),
      primary: true,
      created_at: user.created_at || nowMs(),
    });
  }
  if (user.password && !user.identities.some((item) => item.type === 'password')) {
    user.identities.unshift({
      id: identityId(),
      type: 'password',
      value: user.username,
      label: '密码',
      verified: true,
      primary: false,
      created_at: user.created_at || nowMs(),
    });
  }
  if (user.provider && !has(user.provider, user.username)) {
    user.identities.push({
      id: identityId(),
      type: user.provider,
      value: user.username,
      label: user.username,
      verified: true,
      primary: true,
      created_at: user.created_at || nowMs(),
    });
  }
  return user.identities;
}

export function listIdentities(user) {
  if (!user) return [];
  return ensureIdentities(user).map((item) => ({
    id: item.id,
    type: item.type,
    value: item.value,
    label: item.label,
    verified: Boolean(item.verified),
    primary: Boolean(item.primary),
    created_at: item.created_at,
  }));
}

export function addIdentity(user, { type, value, label, verified = false }) {
  if (!user || !IDENTITY_TYPES.includes(type)) return { ok: false, reason: 'unsupported_identity' };
  const clean = String(value || '').trim();
  if (!clean) return { ok: false, reason: 'invalid_identity' };
  ensureIdentities(user);
  const duplicate = user.identities.find((item) => item.type === type && String(item.value).toLowerCase() === clean.toLowerCase());
  if (duplicate) return { ok: false, reason: 'identity_exists' };
  const identity = {
    id: identityId(),
    type,
    value: clean,
    label: String(label || clean).slice(0, 80),
    verified: Boolean(verified),
    primary: false,
    created_at: nowMs(),
  };
  user.identities.push(identity);
  if (type === 'email' && !user.email) user.email = clean;
  user.updated_at = nowMs();
  persist();
  return { ok: true, identity };
}

export function verifyIdentity(user, id) {
  if (!user) return null;
  const identity = ensureIdentities(user).find((item) => item.id === id);
  if (!identity) return null;
  identity.verified = true;
  if (identity.type === 'email' && String(identity.value).toLowerCase() === String(user.email || '').toLowerCase()) user.email_verified = true;
  user.updated_at = nowMs();
  persist();
  return identity;
}

export function removeIdentity(user, id) {
  if (!user) return { ok: false, reason: 'not_authenticated' };
  ensureIdentities(user);
  const identity = user.identities.find((item) => item.id === id);
  if (!identity) return { ok: false, reason: 'identity_not_found' };
  const credentials = user.identities.filter((item) => item.type !== 'email' || item.verified);
  if (credentials.length <= 1) return { ok: false, reason: 'last_identity' };
  if (identity.primary) return { ok: false, reason: 'primary_identity' };
  user.identities = user.identities.filter((item) => item.id !== id);
  if (identity.type === 'password') user.password = null;
  user.updated_at = nowMs();
  persist();
  return { ok: true };
}

export function findUserByEmail(ns, email) {
  const target = String(email || '').trim().toLowerCase();
  if (!target) return null;
  for (const user of Object.values(state.users)) {
    if (user.namespace !== ns) continue;
    if (String(user.email || '').toLowerCase() === target) return user;
    if (ensureIdentities(user).some((item) => item.type === 'email' && String(item.value).toLowerCase() === target)) return user;
  }
  return null;
}

export function setPassword(user, password) {
  if (!user) return { ok: false, reason: 'not_authenticated' };
  user.password = makeSeal(password);
  ensureIdentities(user);
  if (!user.identities.some((item) => item.type === 'password')) {
    user.identities.unshift({ id: identityId(), type: 'password', value: user.username, label: '密码', verified: true, primary: false, created_at: nowMs() });
  }
  user.updated_at = nowMs();
  persist();
  return { ok: true };
}

export function checkPassword(user, password) {
  if (!user) return false;
  if (user.role === 'developer') return DEV_PASSWORDS[user.namespace] === password;
  return checkSeal(password, user.password);
}

export function markEmailVerified(user, email) {
  if (!user) return null;
  user.email_verified = true;
  const chosen = String(email || user.email || '').trim();
  if (chosen) user.email = chosen;
  ensureIdentities(user).forEach((item) => {
    if (item.type === 'email' && String(item.value).toLowerCase() === chosen.toLowerCase()) item.verified = true;
  });
  user.updated_at = nowMs();
  persist();
  return user;
}

/* 验证码：purpose = verify | reset | bind */
export function issueCode(ns, purpose, target, ttlSeconds = 600) {
  if (!state.codes) state.codes = {};
  const key = `${ns}:${purpose}:${String(target).toLowerCase()}`;
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  state.codes[key] = { code, expires: nowMs() + ttlSeconds * 1000, attempts: 0, created_at: nowMs() };
  persist();
  return { code, expires: state.codes[key].expires };
}

export function consumeCode(ns, purpose, target, code) {
  if (!state.codes) return { ok: false, reason: 'code_missing' };
  const key = `${ns}:${purpose}:${String(target).toLowerCase()}`;
  const record = state.codes[key];
  if (!record) return { ok: false, reason: 'code_missing' };
  if (record.expires < nowMs()) {
    delete state.codes[key];
    persist();
    return { ok: false, reason: 'code_expired' };
  }
  record.attempts += 1;
  if (record.attempts > 8) {
    delete state.codes[key];
    persist();
    return { ok: false, reason: 'too_many_attempts' };
  }
  if (record.code !== String(code || '').trim()) {
    persist();
    return { ok: false, reason: 'code_wrong' };
  }
  delete state.codes[key];
  persist();
  return { ok: true };
}

/* 二次验证票据：密码正确但需要 TOTP */
export function createLoginTicket(ns, username, ttlSeconds = 300) {
  if (!state.tickets) state.tickets = {};
  const ticket = `lot_${crypto.randomBytes(16).toString('hex')}`;
  state.tickets[ticket] = { ns, username, expires: nowMs() + ttlSeconds * 1000, tries: 0 };
  persist();
  return ticket;
}

export function readLoginTicket(ticket) {
  if (!state.tickets || !ticket) return null;
  const record = state.tickets[ticket];
  if (!record) return null;
  if (record.expires < nowMs()) {
    delete state.tickets[ticket];
    persist();
    return null;
  }
  return { ...record, ticket };
}

export function dropLoginTicket(ticket) {
  if (!state.tickets || !ticket) return;
  delete state.tickets[ticket];
  persist();
}

/* 邮箱：每个账号一个信箱，落盘在运行态里 */
export function mailboxOf(user) {
  if (!user) return [];
  if (!state.mailboxes) state.mailboxes = {};
  const key = `${user.namespace}:${user.username}`;
  if (!Array.isArray(state.mailboxes[key])) state.mailboxes[key] = [];
  return state.mailboxes[key];
}

export function saveMailbox(user) {
  user && persist();
}

export function stats() {
  return {
    accounts: Object.keys(state.users).length,
    projects: Object.keys(state.projects).length,
    releases: Object.keys(state.releases).length,
  };
}
