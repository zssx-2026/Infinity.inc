// Infinity Mail：真实信箱。站内地址直接投递到对方信箱，外部地址走 SMTP（配置后可用）。

import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import * as store from './store.mjs';

const LOCAL_DOMAINS = ['infinity.mail', 'infinity.inc'];
const SMTP = {
  host: process.env.SMTP_HOST || '',
  port: Number(process.env.SMTP_PORT || 465),
  user: process.env.SMTP_USER || '',
  pass: process.env.SMTP_PASS || '',
  from: process.env.SMTP_FROM || '',
  secure: String(process.env.SMTP_SECURE || '1') !== '0',
};

export const smtpReady = () => Boolean(SMTP.host && SMTP.user && SMTP.pass);

function id(prefix = 'msg') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function preview(body) {
  return String(body || '').replace(/\s+/g, ' ').slice(0, 120);
}

function parseAddress(value) {
  const text = String(value || '').trim();
  const match = /^(.*?)\s*<([^>]+)>$/.exec(text);
  const email = (match ? match[2] : text).trim().toLowerCase();
  const name = match && match[1].trim() ? match[1].trim() : email.split('@')[0];
  return { name, email };
}

export function addressOf(user) {
  const domain = 'infinity.mail';
  return { name: user.display_name || user.username, email: `${user.username}@${domain}` };
}

export function resolveLocal(email) {
  const target = String(email || '').trim().toLowerCase();
  const [local, domain] = target.split('@');
  if (!local || !LOCAL_DOMAINS.includes(domain)) return null;
  for (const ns of ['infinity', 'mail', 'studio', 'ai']) {
    const user = store.findUser(ns, local);
    if (user && !user.closed) return user;
  }
  const byEmail = store.findUserByEmail('infinity', target) || store.findUserByEmail('mail', target);
  return byEmail && !byEmail.closed ? byEmail : null;
}

function welcome(user) {
  const box = store.mailboxOf(user);
  if (box.length) return;
  const address = addressOf(user);
  box.unshift({
    id: id(),
    folder: 'inbox',
    from: { name: 'Infinity Mail', email: 'mail@infinity.mail' },
    to: [address],
    subject: '你的 Infinity Mail 已就绪',
    body:
      `你好 ${user.display_name || user.username}：\n\n` +
      `这个信箱属于 ${address.email}，可以直接和站内账号通信，也能收安全验证码与产品通知。\n\n` +
      '发给外部地址时，服务端会用配置好的发送通道投递；没有配置通道时信件会留在「外发队列」里，不会丢失。\n\nInfinity Mail',
    preview: '这个信箱属于你的账号，可以直接和站内账号通信。',
    date: Date.now(),
    unread: true,
    labels: ['通知'],
    attachments: [],
  });
  store.saveMailbox(user);
}

function ensureBox(user) {
  welcome(user);
  return store.mailboxOf(user);
}

export function list(user, { folder = '', query = '' } = {}) {
  const box = ensureBox(user);
  const keyword = String(query || '').trim().toLowerCase();
  let items = box.filter((mail) => mail.folder !== 'trash');
  if (folder && folder !== 'all') items = items.filter((mail) => mail.folder === folder);
  if (keyword) {
    items = items.filter((mail) =>
      [mail.subject, mail.body, mail.from?.email, mail.from?.name, ...(mail.to || []).map((item) => item.email)]
        .join(' ')
        .toLowerCase()
        .includes(keyword),
    );
  }
  const counts = {
    inbox: box.filter((mail) => mail.folder === 'inbox').length,
    unread: box.filter((mail) => mail.folder === 'inbox' && mail.unread).length,
    sent: box.filter((mail) => mail.folder === 'sent').length,
    archive: box.filter((mail) => mail.folder === 'archive').length,
    drafts: box.filter((mail) => mail.folder === 'drafts').length,
    trash: box.filter((mail) => mail.folder === 'trash').length,
    outbox: box.filter((mail) => mail.folder === 'sent' && mail.delivery === 'queued').length,
  };
  return { items: [...items].sort((a, b) => b.date - a.date), counts };
}

export function get(user, mailId) {
  const item = ensureBox(user).find((mail) => mail.id === mailId);
  if (!item) return null;
  if (item.unread) {
    item.unread = false;
    store.saveMailbox(user);
  }
  return item;
}

function writeTo(recipient, item) {
  const box = ensureBox(recipient);
  box.unshift({ ...item, folder: 'inbox', unread: true });
  store.saveMailbox(recipient);
}

function systemSender(name) {
  return { name, email: `${name.toLowerCase().replace(/\s+/g, '-')}@infinity.mail` };
}

/**
 * 投递一封信。返回 delivery: local | smtp | queued
 */
export function deliver({ from, to, subject, body, labels = [], attachments = [] }) {
  const recipient = parseAddress(to);
  const message = {
    id: id(),
    folder: 'inbox',
    from: parseAddress(from),
    to: [recipient],
    subject: String(subject || '(无主题)').slice(0, 160),
    body: String(body || ''),
    preview: preview(body),
    date: Date.now(),
    unread: true,
    labels,
    attachments,
  };
  const local = resolveLocal(recipient.email);
  if (local) {
    writeTo(local, { ...message, delivery: 'local' });
    return { ok: true, delivery: 'local', recipient: recipient.email };
  }
  if (smtpReady()) {
    sendSmtp({ from: parseAddress(from), to: recipient, subject: message.subject, body: message.body }).catch(() => {});
    return { ok: true, delivery: 'smtp', recipient: recipient.email };
  }
  return { ok: true, delivery: 'queued', recipient: recipient.email };
}

export function send(user, { to, subject, body, attachments }) {
  const recipient = parseAddress(to);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient.email)) return { ok: false, reason: 'invalid_recipient' };
  if (!String(subject || '').trim()) return { ok: false, reason: 'missing_subject' };
  const box = ensureBox(user);
  const result = deliver({
    from: `${user.display_name || user.username} <${addressOf(user).email}>`,
    to: `${recipient.name} <${recipient.email}>`,
    subject,
    body,
    attachments: Array.isArray(attachments) ? attachments.slice(0, 50) : [],
  });
  const item = {
    id: id(),
    folder: 'sent',
    from: addressOf(user),
    to: [recipient],
    subject: String(subject).trim().slice(0, 160),
    body: String(body || ''),
    preview: preview(body),
    date: Date.now(),
    unread: false,
    labels: [],
    attachments: Array.isArray(attachments) ? attachments.slice(0, 50) : [],
    delivery: result.delivery,
  };
  box.unshift(item);
  store.saveMailbox(user);
  return { ok: true, item, delivery: result.delivery };
}

export function saveDraft(user, { to, subject, body, attachments }) {
  const box = ensureBox(user);
  const recipient = parseAddress(to);
  const item = {
    id: id(),
    folder: 'drafts',
    from: addressOf(user),
    to: recipient.email ? [recipient] : [],
    subject: String(subject || '(无主题)').trim().slice(0, 160),
    body: String(body || ''),
    preview: preview(body),
    date: Date.now(),
    unread: false,
    labels: ['草稿'],
    attachments: Array.isArray(attachments) ? attachments.slice(0, 50) : [],
  };
  box.unshift(item);
  store.saveMailbox(user);
  return { ok: true, item };
}

export function act(user, mailId, action) {
  const box = ensureBox(user);
  const item = box.find((mail) => mail.id === mailId);
  if (!item) return null;
  if (action === 'archive') item.folder = 'archive';
  else if (action === 'trash') item.folder = 'trash';
  else if (action === 'restore') item.folder = 'inbox';
  else if (action === 'unread') item.unread = true;
  else if (action === 'read') item.unread = false;
  else if (action === 'send-draft') return null;
  store.saveMailbox(user);
  return item;
}

export function remove(user, mailId) {
  const box = ensureBox(user);
  const index = box.findIndex((mail) => mail.id === mailId);
  if (index < 0) return false;
  box.splice(index, 1);
  store.saveMailbox(user);
  return true;
}

/** 系统信：验证码、安全提醒。 */
export function systemMail(user, { subject, body, labels = ['安全'] }) {
  const address = addressOf(user);
  deliver({
    from: 'Infinity Account <account@infinity.mail>',
    to: `${address.name} <${user.email || address.email}>`,
    subject,
    body,
    labels,
  });
  if (user.email && !LOCAL_DOMAINS.includes(String(user.email).split('@')[1])) return deliver;
  return deliver;
}

export function verifyMail(user, code, purpose = '验证邮箱') {
  const address = addressOf(user);
  const body =
    `你好 ${user.display_name || user.username}：\n\n` +
    `你正在进行「${purpose}」操作，验证码是 ${code}，10 分钟内有效。\n\n` +
    '如果不是你本人操作，忽略这封信即可，你的账号不会发生变化。\n\nInfinity Account';
  systemMail(user, { subject: `Infinity 验证码 ${code}`, body });
  return { ok: true, delivery: resolveLocal(user.email) ? 'local' : smtpReady() ? 'smtp' : 'queued' };
}

/* ------------------------------------------------------------------ SMTP */

function smtpCommand(socket, command, expect = [250, 235, 220, 354, 221]) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      if (!/\r\n$/.test(buffer)) return;
      socket.removeListener('data', onData);
      const code = Number(buffer.slice(0, 3));
      if (expect.includes(code)) resolve(buffer);
      else reject(new Error(`smtp_${code}`));
    };
    socket.on('data', onData);
    socket.once('error', reject);
    socket.write(`${command}\r\n`);
  });
}

function sendSmtp({ from, to, subject, body }) {
  return new Promise((resolve, reject) => {
    const socket = SMTP.secure
      ? tls.connect({ host: SMTP.host, port: SMTP.port, servername: SMTP.host })
      : net.connect({ host: SMTP.host, port: SMTP.port });
    const finish = (error) => {
      try { socket.end(); } catch { /* ignore */ }
      if (error) reject(error);
      else resolve();
    };
    socket.once('error', finish);
    socket.once('connect', async () => {
      try {
        if (!SMTP.secure) await smtpCommand(socket, 'EHLO infinity.inc', [250]);
        else await new Promise((resolve) => socket.once('secureConnect', resolve)).catch(() => {});
        await smtpCommand(socket, 'EHLO infinity.inc');
        await smtpCommand(socket, 'AUTH LOGIN', [334]);
        await smtpCommand(socket, Buffer.from(SMTP.user).toString('base64'), [334]);
        await smtpCommand(socket, Buffer.from(SMTP.pass).toString('base64'), [235]);
        await smtpCommand(socket, `MAIL FROM:<${SMTP.from || from.email}>`, [250]);
        await smtpCommand(socket, `RCPT TO:<${to.email}>`, [250, 251]);
        await smtpCommand(socket, 'DATA', [354]);
        const headers = [
          `From: ${from.name} <${SMTP.from || from.email}>`,
          `To: ${to.name} <${to.email}>`,
          `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
          'MIME-Version: 1.0',
          'Content-Type: text/plain; charset=UTF-8',
          `Date: ${new Date().toUTCString()}`,
          `Message-ID: <${crypto.randomUUID()}@infinity.inc>`,
        ].join('\r\n');
        socket.write(`${headers}\r\n\r\n${body}\r\n.\r\n`);
        await smtpCommand(socket, 'QUIT', [221]);
        finish();
      } catch (error) {
        finish(error);
      }
    });
  });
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

export function translate(user, mailId) {
  const item = get(user, mailId);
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

export function suggestReply(user, mailId) {
  const item = get(user, mailId);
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
  const items = ensureBox(user);
  return {
    total: items.length,
    unread: items.filter((mail) => mail.unread).length,
    withAttachments: items.filter((mail) => mail.attachments.length).length,
    smtp: smtpReady(),
  };
}
