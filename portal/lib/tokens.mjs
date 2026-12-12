// login-token / signup-token：令牌由随时间变化的种子派生，种子取当前 UTC+8 时间戳的哈希。
// 令牌格式：ioat-<有效期秒数>-<base64url 31 位>

import crypto from 'node:crypto';

const WINDOW_MS = 60000;
const UTC8_OFFSET_MS = 8 * 3600 * 1000;
const TTL = { login: 600, signup: 900 };
const KIND_BYTE = { login: 1, signup: 2 };
const BYTE_KIND = { 1: 'login', 2: 'signup' };

const stats = {
  login: { issued: 0, accepted: 0, rejected: 0, lastIssuedAt: 0 },
  signup: { issued: 0, accepted: 0, rejected: 0, lastIssuedAt: 0 },
};

export function tokenWindow(ms = Date.now()) {
  return Math.floor((ms + UTC8_OFFSET_MS) / WINDOW_MS);
}

function seedFor(window) {
  return crypto.createHash('sha256').update(`infinity.ioat|${window}`).digest();
}

function offsetInWindow(ms) {
  return Math.floor(((ms + UTC8_OFFSET_MS) % WINDOW_MS) / 1000) & 0xff;
}

export function issue(kind) {
  const ttl = TTL[kind];
  if (!ttl) throw new Error(`unknown token kind: ${kind}`);
  const now = Date.now();
  const window = tokenWindow(now);

  const raw = Buffer.alloc(23);
  crypto.randomBytes(8).copy(raw, 0);
  raw.writeUInt32BE(window >>> 0, 8);
  raw.writeUInt8(offsetInWindow(now), 12);
  raw.writeUInt8(KIND_BYTE[kind], 13);
  const mac = crypto.createHmac('sha256', seedFor(window)).update(raw.subarray(0, 14)).digest().subarray(0, 9);
  mac.copy(raw, 14);

  stats[kind].issued += 1;
  stats[kind].lastIssuedAt = now;

  return {
    token: `ioat-${ttl}-${raw.toString('base64url')}`,
    kind,
    ttl,
    issued_at: now,
    expires_at: now + ttl * 1000,
    window,
  };
}

export function verify(token, kind) {
  const text = String(token || '');
  const match = /^ioat-(\d{1,5})-([A-Za-z0-9_-]{10,50})$/.exec(text);
  if (!match) return reject(kind, 'malformed');

  const ttl = Number(match[1]);
  let raw;
  try {
    raw = Buffer.from(match[2], 'base64url');
  } catch {
    return reject(kind, 'malformed');
  }
  if (raw.length !== 23) return reject(kind, 'malformed');

  const window = raw.readUInt32BE(8);
  const offset = raw.readUInt8(12);
  const kindByte = raw.readUInt8(13);

  if (BYTE_KIND[kindByte] !== kind) return reject(kind, 'wrong_kind');
  if (ttl !== TTL[kind]) return reject(kind, 'ttl_mismatch');

  const mac = crypto.createHmac('sha256', seedFor(window)).update(raw.subarray(0, 14)).digest().subarray(0, 9);
  if (!crypto.timingSafeEqual(mac, raw.subarray(14, 23))) return reject(kind, 'bad_signature');

  const issuedAt = window * WINDOW_MS - UTC8_OFFSET_MS + offset * 1000;
  const expiresAt = issuedAt + ttl * 1000;
  if (Date.now() > expiresAt) return reject(kind, 'expired', { expires_at: expiresAt });

  stats[kind].accepted += 1;
  return {
    valid: true,
    kind,
    ttl,
    issued_at: issuedAt,
    expires_at: expiresAt,
    remaining: Math.max(0, Math.round((expiresAt - Date.now()) / 1000)),
    window,
  };
}

function reject(kind, reason, extra = {}) {
  if (stats[kind]) stats[kind].rejected += 1;
  return { valid: false, kind, reason, ...extra };
}

export function snapshot() {
  const now = Date.now();
  const window = tokenWindow(now);
  const nextWindowIn = Math.ceil(((window + 1) * WINDOW_MS - (now + UTC8_OFFSET_MS)) / 1000);
  return {
    window,
    rotates_in: nextWindowIn,
    ttl: { ...TTL },
    stats: JSON.parse(JSON.stringify(stats)),
  };
}
