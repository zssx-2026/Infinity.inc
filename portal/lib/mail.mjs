// Infinity Mail：运行期邮箱。首次访问时按账号生成演示信件。

import crypto from 'node:crypto';

const boxes = new Map();

const SEED = [
  {
    folder: 'inbox',
    from: { name: 'Infinity Studio', email: 'studio@infinity.mail' },
    subject: 'Infinity Studio 1.0.0-pre8 已发布',
    body:
      '你好：\n\nInfinity Studio 1.0.0-pre8 已推送到发布页。这一版把外壳随安装包落盘，安装后不再依赖系统浏览器内核；对话侧的缓存命中率提升，长上下文的重跑成本明显下降。\n\n如果你的项目上启用了自动更新，今晚就会拿到新版本。需要固定版本的机器可以在设置的更新通道里锁到 stable。\n\nInfinity Studio 团队',
    unread: true,
    labels: ['产品'],
  },
  {
    folder: 'inbox',
    from: { name: 'Genius Router', email: 'router@infinity.mail' },
    subject: '本周用量与额度提醒',
    body:
      '这是你本周的用量摘要：\n\n对话集中在 Genius1.2 与 Think-1，补全请求主要走 Genius1-Flash。用量峰值出现在周三下午，没有触发限流。\n\n如果你准备把默认模型换成 Arc 系列，建议先在订阅设置里确认当前规格是否包含该模型。\n\nGenius Router',
    unread: true,
    labels: ['用量'],
  },
  {
    folder: 'inbox',
    from: { name: 'Infinity Account', email: 'account@infinity.mail' },
    subject: '新设备登录确认',
    body:
      '我们检测到一次新的登录：设备为 Windows 桌面端，位置为上海。\n\n如果这是你本人，无需处理；如果不是，请立刻在账户设置里修改密码并开启两步验证。\n\nInfinity Account',
    unread: false,
    labels: ['安全'],
  },
  {
    folder: 'inbox',
    from: { name: 'Infinity Server', email: 'server@infinity.mail' },
    subject: '私有部署的许可证续期',
    body:
      '你的 Infinity Server 私有部署许可证将在 30 天后到期。\n\n续期不会中断现有服务，新许可证会在到期前自动生效。若你计划扩容到多台机器，请先在控制台登记节点数量。\n\nInfinity Server 团队',
    unread: false,
    labels: ['账单'],
  },
  {
    folder: 'sent',
    from: { name: '我', email: 'me@infinity.mail' },
    to: [{ name: 'Infinity Studio', email: 'studio@infinity.mail' }],
    subject: 'Re: Infinity Studio 1.0.0-pre8 已发布',
    body: '收到。自动更新已经开启，我这边会在明天上午做一次回归。',
    unread: false,
    labels: [],
  },
];

function seedFor(username) {
  return SEED.map((item, index) => {
    const id = `msg_${crypto.createHash('sha1').update(`${username}:${index}`).digest('hex').slice(0, 10)}`;
    return {
      id,
      folder: item.folder,
      from: item.from,
      to: item.to || [{ name: username, email: `${username}@infinity.mail` }],
      subject: item.subject,
      body: item.body,
      preview: item.body.replace(/\s+/g, ' ').slice(0, 96),
      date: Date.now() - (index + 1) * 5_400_000,
      unread: Boolean(item.unread),
      labels: item.labels || [],
      attachments: index === 0 ? [{ name: 'release-notes-1.0.0-pre8.md', size: 18432 }] : [],
    };
  });
}

function boxOf(user) {
  const key = `${user.namespace || 'infinity'}:${user.username}`;
  if (!boxes.has(key)) boxes.set(key, []);
  return boxes.get(key);
}

export function list(user) {
  const items = boxOf(user).filter((m) => m.folder !== 'trash');
  const counts = {
    inbox: items.filter((m) => m.folder === 'inbox').length,
    unread: items.filter((m) => m.folder === 'inbox' && m.unread).length,
    sent: items.filter((m) => m.folder === 'sent').length,
    archive: items.filter((m) => m.folder === 'archive').length,
    trash: boxOf(user).filter((m) => m.folder === 'trash').length,
    drafts: items.filter((m) => m.folder === 'drafts').length,
  };
  return { items: items.sort((a, b) => b.date - a.date), counts };
}

export function get(user, id) {
  const item = boxOf(user).find((m) => m.id === id);
  if (!item) return null;
  if (item.unread) item.unread = false;
  return item;
}

export function send(user, { to, subject, body, attachments }) {
  const recipient = String(to || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) return { ok: false, reason: 'invalid_recipient' };
  if (!String(subject || '').trim()) return { ok: false, reason: 'missing_subject' };
  const item = {
    id: `msg_${crypto.randomBytes(5).toString('hex')}`,
    folder: 'sent',
    from: { name: user.display_name || user.username, email: user.email },
    to: [{ name: recipient.split('@')[0], email: recipient }],
    subject: String(subject).trim().slice(0, 160),
    body: String(body || ''),
    preview: String(body || '').replace(/\s+/g, ' ').slice(0, 96),
    date: Date.now(),
    unread: false,
    labels: [],
    attachments: Array.isArray(attachments) ? attachments.slice(0, 50) : [],
  };
  boxOf(user).unshift(item);
  return { ok: true, item };
}

export function saveDraft(user, { to, subject, body, attachments }) {
  const item = {
    id: `msg_${crypto.randomBytes(5).toString('hex')}`,
    folder: 'drafts',
    from: { name: user.display_name || user.username, email: user.email },
    to: String(to || '').trim() ? [{ name: String(to).split('@')[0], email: String(to) }] : [],
    subject: String(subject || '(无主题)').trim().slice(0, 160),
    body: String(body || ''),
    preview: String(body || '').replace(/\s+/g, ' ').slice(0, 96),
    date: Date.now(),
    unread: false,
    labels: ['草稿'],
    attachments: Array.isArray(attachments) ? attachments.slice(0, 50) : [],
  };
  boxOf(user).unshift(item);
  return { ok: true, item };
}

export function act(user, id, action) {
  const item = boxOf(user).find((m) => m.id === id);
  if (!item) return null;
  if (action === 'archive') item.folder = 'archive';
  else if (action === 'trash') item.folder = 'trash';
  else if (action === 'unread') item.unread = true;
  else if (action === 'restore') item.folder = 'inbox';  return item;
}

const GLOSSARY = [
  [/\brelease\b/gi, '发布'],
  [/\bupdate\b/gi, '更新'],
  [/\bsettings?\b/gi, '设置'],
  [/\baccount\b/gi, '账户'],
  [/\bsecurity\b/gi, '安全'],
  [/\bpassword\b/gi, '密码'],
  [/\bmodel\b/gi, '模型'],
  [/\bproject\b/gi, '项目'],
  [/\bversion\b/gi, '版本'],
  [/\bdeploy(?:ment)?\b/gi, '部署'],
  [/\bteam\b/gi, '团队'],
  [/\bhello\b/gi, '你好'],
  [/\bthank you\b/gi, '谢谢'],
  [/\bplease\b/gi, '请'],
  [/\bthe\b/gi, ''],
  [/\band\b/gi, '并且'],
  [/\bwith\b/gi, '带有'],
];

export function translate(user, id) {
  const item = get(user, id);
  if (!item) return null;
  let text = item.body;
  for (const [pattern, word] of GLOSSARY) text = text.replace(pattern, word);
  return {
    source_language: /[\u4e00-\u9fa5]/.test(item.body) ? 'zh' : 'en',
    target_language: /[\u4e00-\u9fa5]/.test(item.body) ? 'en' : 'zh',
    text: text.trim(),
    model: 'Genius1-Flash',
  };
}

export function suggestReply(user, id) {
  const item = get(user, id);
  if (!item) return null;
  const subject = item.subject.replace(/^Re:\s*/i, '');
  return {
    model: 'Genius1-Flash',
    options: [
      `收到，关于「${subject}」我这周内给你答复。`,
      `谢谢同步。我确认一下细节，稍后回复「${subject}」的结论。`,
      `这部分由我处理，已经把「${subject}」记进待办。`,
    ],
  };
}

export function usageSummary(user) {
  const items = boxOf(user);
  return {
    total: items.length,
    unread: items.filter((m) => m.unread).length,
    withAttachments: items.filter((m) => m.attachments.length).length,
  };
}
