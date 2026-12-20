/* /dl/<asset> - the download door.
 *
 * Two ways in:
 *   ?token=<turnstile token>  - Cloudflare Turnstile (managed, non-interactive)
 *                               said a human is here
 *   ?dev=1 + x-dev-token      - the deployment's own automation key. Never
 *                               linked from any page, only honored when the
 *                               Pages secret DEV_TOKEN matches the header.
 * The retired local pixel-captcha ticket is gone: a puzzle a script can read
 * is not a puzzle, and its page produced misleading error text (m16449).
 * When Turnstile itself fails, the gate falls back to the direct /cdn mirror
 * link instead of telling the user the network is broken while it works
 * (m16462). */

import { ASSETS, mirrorUrl } from '../_lib/assets.js';

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*' }
  });
}

function escapeHtml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function gatePage(sitekey, asset, message) {
  const action = '/dl/' + encodeURIComponent(asset);
  const direct = '/cdn/' + encodeURIComponent(asset);
  const html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>下载验证 · ' + escapeHtml(asset) + '</title>' +
    '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>' +
    '<style>html,body{margin:0;height:100%;background:#0b0d10;color:#e8edf2;font:16px/1.6 "Segoe UI","Microsoft YaHei",system-ui,sans-serif}' +
    '.box{min-height:100%;display:flex;align-items:center;justify-content:center;padding:24px}' +
    '.card{background:#14181d;border:1px solid #242b33;border-radius:16px;padding:28px;max-width:420px;width:100%;text-align:center}' +
    'h1{font-size:18px;margin:0 0 8px}p{color:#9aa7b4;font-size:14px;margin:0 0 18px}' +
    '#w{min-height:65px;display:flex;justify-content:center}#m{color:#ff9a9a;font-size:13px;min-height:20px;margin-top:10px}' +
    'a.alt{color:#5b9bff;font-size:13px;text-decoration:none;display:inline-block;margin-top:10px}</style>' +
    '</head><body><div class="box"><div class="card"><h1>下载前验证一次</h1>' +
    '<p>' + (message ? escapeHtml(message) : '这一步由 Cloudflare Turnstile 确认，通过后自动开始下载。') + '</p>' +
    '<div id="w"></div><div id="m"></div>' +
    '<a class="alt" href="' + escapeHtml(direct) + '">验证组件加载失败？直接从镜像下载</a>' +
    '</div></div>' +
    '<script>function go(t){location.replace(' + JSON.stringify(action) + ' + "?token=" + encodeURIComponent(t));}' +
    'function boot(){if(!window.turnstile){setTimeout(boot,150);return;}' +
    'turnstile.render("#w",{sitekey:' + JSON.stringify(sitekey) + ',theme:"dark",language:"zh-cn",callback:go,' +
    '"error-callback":function(){document.getElementById("m").textContent="验证组件加载失败，可直接从镜像下载。";},' +
    '"expired-callback":function(){document.getElementById("m").textContent="票据已过期，请再验证一次。";turnstile.reset("#w");}});}' +
    'boot();</script></body></html>';
  return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

async function verifyTurnstile(secret, token, ip) {
  if (!secret || !token) return false;
  const body = new URLSearchParams();
  body.set('secret', secret);
  body.set('response', token);
  if (ip) body.set('remoteip', ip);
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: body });
  if (!res.ok) return false;
  const data = await res.json();
  return data && data.success === true;
}

/* Automation key: header x-dev-token must equal the DEV_TOKEN secret. The
 * request must also ask with ?dev=1 so a stray header alone never opens the
 * door, and a leaked ?dev=1 link alone is still worthless without the key. */
function devTokenOk(env, request, url) {
  if (url.searchParams.get('dev') !== '1') return false;
  const expected = env.DEV_TOKEN || '';
  const got = request.headers.get('x-dev-token') || '';
  if (!expected || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export async function onRequestGet(context) {
  const asset = context.params.asset;
  if (!ASSETS[asset]) return json({ error: 'unknown_asset', asset: asset }, 404);

  const url = new URL(context.request.url);
  /* The redirect points at this deployment's mirror rather than at GitHub: the
   * browser still gets a 302 from Cloudflare, but the bytes come from an edge
   * cache instead of a 60 KB/s origin. */
  const target = mirrorUrl(url.origin, asset);
  const accept = context.request.headers.get('accept') || '';
  const wantsHtml = accept.indexOf('text/html') >= 0;

  if (devTokenOk(context.env, context.request, url)) {
    return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'no-store' } });
  }
  if (url.searchParams.has('dev') || context.request.headers.has('x-dev-token')) {
    /* Asked for the automation door but failed it: say 403 without echoing why. */
    return json({ error: 'forbidden' }, 403);
  }

  const sitekey = context.env.TURNSTILE_SITEKEY || '';
  const token = url.searchParams.get('token') || '';
  if (!sitekey) {
    if (wantsHtml) return gatePage('', asset, '下载验证未配置（缺少 TURNSTILE_SITEKEY）。');
    return json({ error: 'turnstile_not_configured' }, 503);
  }
  if (!token) {
    if (wantsHtml) return gatePage(sitekey, asset, '');
    return json({ error: 'turnstile_required' }, 403);
  }
  const ip = context.request.headers.get('cf-connecting-ip') || '';
  if (!(await verifyTurnstile(context.env.TURNSTILE_SECRET || '', token, ip))) {
    if (wantsHtml) return gatePage(sitekey, asset, '验证未通过，请再验证一次。');
    return json({ error: 'turnstile_failed' }, 403);
  }
  return new Response(null, { status: 302, headers: { location: target, 'cache-control': 'no-store' } });
}
