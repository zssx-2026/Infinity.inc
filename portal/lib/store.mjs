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

function persist() {
  try {
    fs.mkdirSync(DATA_ROOT, { recursive: true });
    const tmp = `${STATE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    /* 运行期状态，写失败不影响请求 */
  }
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
    bio: user.bio,
    role: user.role,
    unlimited: Boolean(user.unlimited),
    namespace: user.namespace,
    created_at: user.created_at,
    plans: { ...user.plans },
    usage: JSON.parse(JSON.stringify(user.usage)),
    settings: { ...user.settings },
    project_count: (user.projects || []).length,
  };
}

export function authenticate({ ns, username, password }) {
  const user = findUser(ns, username);
  if (!user) return { ok: false, reason: 'account_data_wrong', detail: 'unknown_account' };
  if (user.closed) return { ok: false, reason: 'account_data_wrong', detail: 'account_closed' };

  if (user.role === 'developer') {
    if (DEV_PASSWORDS[ns] !== password) return { ok: false, reason: 'account_data_wrong', detail: 'password_mismatch' };
  } else if (!checkSeal(password, user.password)) {
    return { ok: false, reason: 'account_data_wrong', detail: 'password_mismatch' };
  }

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

export function closeAccount(user) {
  if (!user) return false;
  user.closed = true;
  user.closed_at = nowMs();
  persist();
  return true;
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

export function stats() {
  return {
    accounts: Object.keys(state.users).length,
    projects: Object.keys(state.projects).length,
    releases: Object.keys(state.releases).length,
  };
}
